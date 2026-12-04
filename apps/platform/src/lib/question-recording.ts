import { calls, operatorQuestionCalls } from "@agentcaller/database";
import {
  EgressClient,
  EgressStatus,
  EncodedFileType,
  FileOutput,
  Output,
  S3Upload,
  StartEgressRequest,
  StorageConfig,
  TemplateSource,
  WebhookConfig,
  type EgressInfo,
} from "livekit-server-sdk";
import { and, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { questionCallRecordingRequestSchema } from "@agentcaller/contracts";
import { setTimeout as delay } from "node:timers/promises";
import { getAppOrigin } from "./auth-redirect";
import { database } from "./database";
import { getR2Env } from "./env";
import { liveKitCredentials, roomNameForCall, stopCall } from "./livekit";
import { deleteRecording, r2Endpoint, recordingPrefix } from "./r2";

const retentionMs = 7 * 24 * 60 * 60 * 1000;

export function questionRecordingKey(callId: string) {
  return `${recordingPrefix(callId)}operator-question.mp3`;
}

export function questionEgressClient() {
  // A retry after an unknown start could create a second recorder.
  return new EgressClient(...liveKitCredentials(), {
    requestTimeout: 4,
    failover: false,
  });
}

async function withdrawQuestionRecording(
  callId: string,
  workerId: string,
  start?: { egressId?: string },
) {
  const [withdrawn] = await database()
    .update(operatorQuestionCalls)
    .set({
      consent: "withdrawn",
      consentAt: sql`case when ${operatorQuestionCalls.consent} = 'withdrawn'
        then ${operatorQuestionCalls.consentAt} else now() end`,
    })
    .where(
      and(
        eq(operatorQuestionCalls.callId, callId),
        eq(operatorQuestionCalls.workerId, workerId),
        or(
          isNull(operatorQuestionCalls.consent),
          eq(operatorQuestionCalls.consent, "granted"),
          and(
            eq(operatorQuestionCalls.consent, "withdrawn"),
            isNotNull(operatorQuestionCalls.recordingExpiresAt),
            isNull(operatorQuestionCalls.recordingDeletedAt),
          ),
        ),
      ),
    )
    .returning();
  if (withdrawn?.recordingReadyAt) {
    await removeQuestionRecording(callId);
    return;
  }

  const egressId = withdrawn?.egressId || start?.egressId;
  if (!egressId && !start && !withdrawn?.recordingExpiresAt) return;
  const roomName = roomNameForCall(callId);
  try {
    const client = questionEgressClient();
    if (egressId) {
      try {
        await client.stopEgress(egressId);
      } catch (error) {
        const [current] = await client.listEgress({ egressId });
        if (!current || current.status < EgressStatus.EGRESS_ENDING)
          throw error;
      }
      return;
    }
    const active = await client.listEgress({ roomName, active: true });
    if (active.length) {
      await Promise.all(active.map((job) => client.stopEgress(job.egressId)));
      return;
    }
    if (!start) return;
  } catch {
    console.warn("Question recorder stop unconfirmed", { callId });
  }
  // An unconfirmed start can still attach to the room after the lookup.
  await stopCall(roomName);
}

export async function recordQuestionConsent(
  callId: string,
  request: z.infer<typeof questionCallRecordingRequestSchema>,
) {
  const { decision, workerId } = request;
  if (decision === "withdrawn") {
    await withdrawQuestionRecording(callId, workerId);
    return false;
  }

  if (process.env.OPERATOR_QUESTION_RECORDING_ENABLED !== "true") return false;
  const now = new Date();
  const [claimed] = await database()
    .update(operatorQuestionCalls)
    .set({
      consent: decision,
      consentAt: now,
      recordingExpiresAt:
        decision === "granted" ? new Date(now.getTime() + retentionMs) : null,
    })
    .from(calls)
    .where(
      and(
        eq(calls.id, operatorQuestionCalls.callId),
        eq(calls.fundingSource, "operator"),
        eq(calls.state, "in_progress"),
        isNull(calls.deletedAt),
        eq(operatorQuestionCalls.callId, callId),
        eq(operatorQuestionCalls.workerId, workerId),
        isNull(operatorQuestionCalls.consent),
      ),
    )
    .returning({ id: operatorQuestionCalls.callId });
  if (!claimed || decision !== "granted") return false;

  let start: { egressId?: string } | undefined;
  try {
    const r2 = getR2Env();
    const [, signingKey] = liveKitCredentials();
    const client = questionEgressClient();
    const request = new StartEgressRequest({
      roomName: roomNameForCall(callId),
      source: {
        case: "template",
        value: new TemplateSource({ audioOnly: true }),
      },
      outputs: [
        new Output({
          config: {
            case: "file",
            value: new FileOutput({
              filepath: questionRecordingKey(callId),
              fileType: EncodedFileType.MP3,
              disableManifest: true,
            }),
          },
        }),
      ],
      storage: new StorageConfig({
        provider: {
          case: "s3",
          value: new S3Upload({
            accessKey: r2.R2_ACCESS_KEY_ID,
            secret: r2.R2_SECRET_ACCESS_KEY,
            endpoint: r2Endpoint(r2),
            bucket: r2.R2_BUCKET,
            region: "auto",
            forcePathStyle: true,
          }),
        },
      }),
      webhooks: [
        new WebhookConfig({
          url: new URL("/api/internal/questions/egress", getAppOrigin()).href,
          signingKey,
        }),
      ],
    });
    start = {};
    const started = await client.startEgress(request);
    start.egressId = started.egressId;
    const [saved] = await database()
      .update(operatorQuestionCalls)
      .set({ egressId: started.egressId })
      .where(
        and(
          eq(operatorQuestionCalls.callId, callId),
          eq(operatorQuestionCalls.consent, "granted"),
          or(
            isNull(operatorQuestionCalls.egressId),
            eq(operatorQuestionCalls.egressId, started.egressId),
          ),
        ),
      )
      .returning({ id: operatorQuestionCalls.callId });
    if (saved && started.status === EgressStatus.EGRESS_ACTIVE) return true;
    if (saved) {
      // Wait briefly so the recording can capture the question from its first word.
      for (let attempt = 0; attempt < 4; attempt++) {
        await delay(350);
        const [current] = await client.listEgress({
          egressId: started.egressId,
        });
        if (current?.status === EgressStatus.EGRESS_ACTIVE) return true;
        if (current?.status !== EgressStatus.EGRESS_STARTING) break;
      }
    }
  } catch {
    console.warn("Question recording start unconfirmed", { callId });
  }
  await withdrawQuestionRecording(callId, workerId, start);
  return false;
}

export async function finishQuestionRecording(
  callId: string,
  event: EgressInfo,
) {
  const key = questionRecordingKey(callId);
  if (
    event.roomName !== roomNameForCall(callId) ||
    !event.fileResults.some(
      (file) => file.filename === key && file.size > 0n,
    ) ||
    event.status !== EgressStatus.EGRESS_COMPLETE ||
    event.backupStorageUsed
  )
    return false;

  const [ready] = await database()
    .update(operatorQuestionCalls)
    .set({ recordingReadyAt: new Date(), egressId: event.egressId })
    .where(
      and(
        eq(operatorQuestionCalls.callId, callId),
        eq(operatorQuestionCalls.consent, "granted"),
        gt(operatorQuestionCalls.recordingExpiresAt, new Date()),
        isNull(operatorQuestionCalls.recordingDeletedAt),
        or(
          isNull(operatorQuestionCalls.egressId),
          eq(operatorQuestionCalls.egressId, event.egressId),
        ),
      ),
    )
    .returning({ id: operatorQuestionCalls.callId });
  if (!ready) {
    const [job] = await database()
      .select()
      .from(operatorQuestionCalls)
      .where(eq(operatorQuestionCalls.callId, callId));
    if (
      !job ||
      job.consent !== "granted" ||
      job.recordingDeletedAt ||
      (job.recordingExpiresAt && job.recordingExpiresAt <= new Date())
    )
      await removeQuestionRecording(callId);
  }
  return Boolean(ready);
}

export async function removeQuestionRecording(callId: string) {
  await deleteRecording(questionRecordingKey(callId));
  await database()
    .update(operatorQuestionCalls)
    .set({ recordingDeletedAt: new Date() })
    .where(eq(operatorQuestionCalls.callId, callId));
}

export async function discardQuestionRecording(callId: string) {
  const [job] = await database()
    .update(operatorQuestionCalls)
    .set({
      consent: "withdrawn",
      consentAt: new Date(),
      recordingApproved: false,
    })
    .where(
      and(
        eq(operatorQuestionCalls.callId, callId),
        isNull(operatorQuestionCalls.recordingDeletedAt),
      ),
    )
    .returning();
  if (job?.recordingExpiresAt) await removeQuestionRecording(callId);
}
