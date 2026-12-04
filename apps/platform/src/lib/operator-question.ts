import {
  createCallSchema,
  questionCallDialReplySchema,
  type questionCallDialRequestSchema,
} from "@agentcaller/contracts";
import {
  calls,
  clientProfiles,
  operatorQuestionCalls,
} from "@agentcaller/database";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { getAppOrigin } from "./auth-redirect";
import { database } from "./database";
import { roomNameForCall } from "./livekit";
import { authorizeOperatorInput } from "./operator-funding";

export async function grantQuestionDial(
  callId: string,
  request: z.infer<typeof questionCallDialRequestSchema>,
) {
  return database().transaction(async (tx) => {
    const [row] = await tx
      .select({
        call: calls,
        job: operatorQuestionCalls,
        client: clientProfiles,
      })
      .from(calls)
      .innerJoin(
        operatorQuestionCalls,
        eq(calls.id, operatorQuestionCalls.callId),
      )
      .innerJoin(clientProfiles, eq(calls.clientId, clientProfiles.id))
      .where(eq(calls.id, callId))
      .for("update", { of: [calls, operatorQuestionCalls, clientProfiles] });

    if (
      !row ||
      row.call.state !== "queued" ||
      row.call.deletedAt ||
      row.call.fundingSource !== "operator" ||
      row.call.operatorAuthorizedBy !== row.client.id ||
      row.call.paymentState !== "not_required" ||
      row.job.workerId ||
      row.job.dialPermitId !== request.dialPermitId ||
      row.job.dialExpiresAt.getTime() <= Date.now()
    )
      return { granted: false };

    const input = createCallSchema.parse({
      ...row.call,
      voiceId: row.call.voiceId ?? undefined,
      clientReference: row.call.clientReference ?? undefined,
      maxAmountUsd: row.call.maxAmountMicros / 1e6,
    });
    const question = authorizeOperatorInput(row.client, input);
    if (!question) return { granted: false };
    await tx
      .update(operatorQuestionCalls)
      .set({ workerId: request.workerId })
      .where(eq(operatorQuestionCalls.callId, callId));
    await tx
      .update(calls)
      .set({
        state: "dialing",
        livekitRoom: roomNameForCall(callId),
        updatedAt: new Date(),
      })
      .where(eq(calls.id, callId));

    return questionCallDialReplySchema.parse({
      granted: true,
      input: question,
      region: "eu",
      expiresAt: row.job.dialExpiresAt.toISOString(),
      clientId: row.client.id,
      recordingPage:
        process.env.OPERATOR_QUESTION_RECORDING_ENABLED === "true"
          ? new URL(`/app/calls/${callId}#recording`, getAppOrigin()).href
          : undefined,
    });
  });
}
