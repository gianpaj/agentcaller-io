import { questionCallReportSchema } from "@agentcaller/contracts";
import {
  callEvents,
  calls,
  operatorQuestionCalls,
} from "@agentcaller/database";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { ApiError, timingSafeCompare } from "@/lib/auth";
import { database } from "@/lib/database";
import { getAgentCallbackEnv } from "@/lib/env";
import { errorResponse } from "@/lib/http";
import { isRecordingKeyForCall } from "@/lib/r2";
import { settleCallOnce, usageFromReport } from "@/lib/settlement";
import { queueWebhook } from "@/lib/webhooks";

const TERMINAL_STATES = ["completed", "failed", "cancelled"] as const;

const eventSchema = z.object({
  type: z.enum([
    "call.dialing",
    "call.in_progress",
    "call.completed",
    "call.failed",
    "call.cancelled",
  ]),
  durationSeconds: z.number().int().min(0).max(1800).optional(),
  // The worker's SIP answer signal. Absent from older workers, which only reach in_progress once answered.
  answered: z.boolean().optional(),
  outcome: z.record(z.string(), z.unknown()).optional(),
  recordingKey: z.string().min(1).max(300).optional(),
  recordingConsent: z.boolean().optional(),
  question: questionCallReportSchema.optional(),
});

type CallRow = typeof calls.$inferSelect;

function isTerminal(state: string): boolean {
  return (TERMINAL_STATES as readonly string[]).includes(state);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    if (
      !timingSafeCompare(
        request.headers.get("x-agentcaller-agent-secret"),
        getAgentCallbackEnv().AGENT_CALLBACK_SECRET,
      )
    ) {
      throw new ApiError(401, "Unauthorized agent event");
    }
    const { id } = await context.params;
    const event = eventSchema.parse(await request.json());
    const [call] = await database()
      .select()
      .from(calls)
      .where(eq(calls.id, id))
      .limit(1);
    if (!call) throw new ApiError(404, "Call not found");

    if ((call.task as { type?: string }).type === "connect_me")
      throw new ApiError(409, "Use the connect lifecycle endpoint");

    // A terminal call is final. Late or replayed events must never reopen it, because an active
    // call is billable, counts against the concurrency limit, and can be settled again.
    if (isTerminal(call.state))
      return Response.json({ data: call, ignored: "call is already terminal" });

    const operatorQuestion =
      call.fundingSource === "operator" &&
      (call.task as { type?: string }).type === "information";
    if (operatorQuestion) {
      const [job] = await database()
        .select({ workerId: operatorQuestionCalls.workerId })
        .from(operatorQuestionCalls)
        .where(eq(operatorQuestionCalls.callId, id));
      if (
        !job?.workerId ||
        event.question?.workerId !== job.workerId ||
        event.recordingKey ||
        event.recordingConsent !== undefined ||
        event.type === "call.dialing" ||
        (event.type === "call.in_progress" &&
          call.state !== "dialing" &&
          call.state !== "in_progress")
      )
        throw new ApiError(
          409,
          "Question event does not match the authorized worker",
        );
      if (event.type === "call.in_progress" && call.state === "in_progress")
        return Response.json({ data: call });
      if (event.type === "call.completed" && !event.question.answer)
        throw new ApiError(
          422,
          "Question completion requires a structured answer",
        );
    } else if (event.question) {
      throw new ApiError(
        409,
        "Question events require an operator question call",
      );
    }

    const state = event.type.replace("call.", "") as CallRow["state"];
    const terminal = isTerminal(state);

    if (
      event.recordingKey &&
      !isRecordingKeyForCall(event.recordingKey, call.id)
    ) {
      throw new ApiError(422, "Recording key is outside this call's prefix");
    }

    const updateCall = (db: Pick<ReturnType<typeof database>, "update">) =>
      db
        .update(calls)
        .set({
          state,
          outcome: event.question?.answer
            ? { ...event.outcome, answer: event.question.answer }
            : (event.outcome ?? call.outcome),
          recordingKey: event.recordingKey ?? call.recordingKey,
          recordingConsent: event.recordingConsent ?? call.recordingConsent,
          ...(terminal ? { endedAt: new Date() } : {}),
          updatedAt: new Date(),
        })
        // Re-check the state we read: a concurrent event may have made the call terminal since.
        .where(and(eq(calls.id, id), eq(calls.state, call.state)))
        .returning();
    const [updated] =
      event.type === "call.completed" && event.question?.approveRecording
        ? await database().transaction(async (tx) => {
            const rows = await updateCall(tx);
            if (rows.length) {
              await tx
                .update(operatorQuestionCalls)
                .set({ recordingApproved: true })
                .where(
                  and(
                    eq(operatorQuestionCalls.callId, id),
                    eq(operatorQuestionCalls.consent, "granted"),
                  ),
                );
            }
            return rows;
          })
        : await updateCall(database());
    if (!updated)
      return Response.json({
        data: call,
        ignored: "call changed state concurrently",
      });

    // Keep the recording key on the call row only.
    const {
      recordingKey: _recordingKey,
      question: _question,
      ...eventPayload
    } = event;
    await database()
      .insert(callEvents)
      .values({ callId: id, type: event.type, payload: eventPayload });
    await queueWebhook(id, event.type, {
      callId: id,
      state,
      outcome: event.outcome,
    });

    if (terminal)
      await settleCallOnce(
        updated,
        usageFromReport({
          answered: event.answered ?? call.state === "in_progress",
          durationSeconds: event.durationSeconds,
          reason: event.outcome?.reason,
        }),
      );
    return Response.json({ data: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
