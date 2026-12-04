import { calls, operatorQuestionCalls } from "@agentcaller/database";
import { and, eq, isNull } from "drizzle-orm";
import { database } from "./database";
import { signedRecordingUrl } from "./r2";
import { questionRecordingKey } from "./question-recording";

export async function ownedQuestionRecording(callId: string, clientId: string) {
  const [recording] = await database()
    .select({
      consent: operatorQuestionCalls.consent,
      approved: operatorQuestionCalls.recordingApproved,
      readyAt: operatorQuestionCalls.recordingReadyAt,
      expiresAt: operatorQuestionCalls.recordingExpiresAt,
      deletedAt: operatorQuestionCalls.recordingDeletedAt,
      endedAt: calls.endedAt,
    })
    .from(operatorQuestionCalls)
    .innerJoin(calls, eq(calls.id, operatorQuestionCalls.callId))
    .where(
      and(
        eq(calls.id, callId),
        eq(calls.clientId, clientId),
        eq(calls.fundingSource, "operator"),
        isNull(calls.deletedAt),
      ),
    );
  return recording;
}

type Recording = Awaited<ReturnType<typeof ownedQuestionRecording>> | undefined;

export function playbackState(recording: Recording, now = Date.now()) {
  if (recording?.consent !== "granted" || !recording.expiresAt)
    return "unavailable";
  if (recording.expiresAt.getTime() <= now) return "expired";
  if (recording.deletedAt || (recording.endedAt && !recording.approved))
    return "unavailable";
  return recording.approved && recording.readyAt ? "ready" : "processing";
}

export async function signQuestionPlayback(
  callId: string,
  recording: Recording,
) {
  if (!recording?.expiresAt || playbackState(recording) !== "ready") return;
  const secondsRemaining = Math.floor(
    (recording.expiresAt.getTime() - Date.now()) / 1000,
  );
  if (secondsRemaining < 1) return;
  const expiresInSeconds = Math.min(300, secondsRemaining);
  return {
    url: await signedRecordingUrl(
      questionRecordingKey(callId),
      expiresInSeconds,
    ),
    expiresInSeconds,
  };
}
