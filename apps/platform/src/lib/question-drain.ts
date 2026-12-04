import {
  callEvents,
  calls,
  operatorQuestionCalls,
  webhookDeliveries,
} from "@agentcaller/database";
import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { database } from "./database";
import { roomNameForCall, stopCall } from "./livekit";
import {
  finishQuestionRecording,
  questionEgressClient,
  removeQuestionRecording,
} from "./question-recording";

export async function drainQuestionCalls() {
  const now = new Date();
  const expiredCalls = await database()
    .select({
      id: calls.id,
      state: calls.state,
      workerId: operatorQuestionCalls.workerId,
    })
    .from(operatorQuestionCalls)
    .innerJoin(calls, eq(calls.id, operatorQuestionCalls.callId))
    .where(
      and(
        isNull(calls.endedAt),
        or(
          and(
            isNull(operatorQuestionCalls.workerId),
            lt(operatorQuestionCalls.dialExpiresAt, now),
          ),
          lt(
            sql`${operatorQuestionCalls.dialExpiresAt} + (${calls.maxDurationSeconds} + 60) * interval '1 second'`,
            now,
          ),
        ),
      ),
    )
    .limit(10);

  for (const call of expiredCalls) {
    try {
      if (call.workerId) await stopCall(roomNameForCall(call.id));
      await database().transaction(async (tx) => {
        const reason = call.workerId ? "worker_lost" : "dial_permit_expired";
        const [failed] = await tx
          .update(calls)
          .set({
            state: "failed",
            endedAt: now,
            updatedAt: now,
            outcome: { reason },
          })
          .where(
            and(
              eq(calls.id, call.id),
              eq(calls.state, call.state),
              isNull(calls.endedAt),
            ),
          )
          .returning({ id: calls.id });
        if (!failed) return;
        const payload = { reason, state: "failed", callId: call.id };
        await tx
          .insert(callEvents)
          .values({ callId: call.id, type: "call.failed", payload });
        await tx
          .insert(webhookDeliveries)
          .values({ callId: call.id, eventType: "call.failed", payload });
      });
    } catch {
      console.warn("Question call cleanup failed", { callId: call.id });
    }
  }

  const recordings = await database()
    .select({
      id: calls.id,
      job: operatorQuestionCalls,
    })
    .from(operatorQuestionCalls)
    .innerJoin(calls, eq(calls.id, operatorQuestionCalls.callId))
    .where(
      and(
        isNotNull(operatorQuestionCalls.recordingExpiresAt),
        isNull(operatorQuestionCalls.recordingDeletedAt),
        or(
          lt(operatorQuestionCalls.recordingExpiresAt, now),
          and(
            isNotNull(calls.endedAt),
            lt(calls.endedAt, new Date(now.getTime() - 300_000)),
            or(
              eq(operatorQuestionCalls.recordingApproved, false),
              eq(operatorQuestionCalls.consent, "withdrawn"),
              isNull(operatorQuestionCalls.recordingReadyAt),
            ),
          ),
        ),
      ),
    )
    .limit(10);

  for (const { id, job } of recordings) {
    try {
      if (
        !job.recordingApproved ||
        job.consent === "withdrawn" ||
        job.recordingExpiresAt! <= now
      ) {
        await removeQuestionRecording(id);
      } else {
        const egress = questionEgressClient();
        const results = await egress.listEgress(
          job.egressId
            ? { egressId: job.egressId }
            : { roomName: roomNameForCall(id) },
        );
        for (const result of results) await finishQuestionRecording(id, result);
      }
    } catch {
      console.warn("Question recording cleanup failed", { callId: id });
    }
  }
}
