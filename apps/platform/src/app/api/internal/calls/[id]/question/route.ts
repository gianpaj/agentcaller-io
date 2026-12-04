import {
  questionCallDialRequestSchema,
  questionCallRecordingRequestSchema,
} from "@agentcaller/contracts";
import { z } from "zod";
import { ApiError, timingSafeCompare } from "@/lib/auth";
import { getAgentCallbackEnv } from "@/lib/env";
import { errorResponse } from "@/lib/http";
import { grantQuestionDial } from "@/lib/operator-question";
import { recordQuestionConsent } from "@/lib/question-recording";

const command = z.discriminatedUnion("action", [
  questionCallDialRequestSchema.extend({ action: z.literal("dial") }),
  questionCallRecordingRequestSchema.extend({ action: z.literal("consent") }),
]);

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
    )
      throw new ApiError(401, "Unauthorized agent event");
    const id = z.uuid().parse((await context.params).id);
    const body = command.parse(await request.json());
    if (body.action === "dial")
      return Response.json(await grantQuestionDial(id, body));
    return Response.json({ recording: await recordQuestionConsent(id, body) });
  } catch (error) {
    return errorResponse(error);
  }
}
