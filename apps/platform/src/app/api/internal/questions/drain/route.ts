import { timingSafeCompare } from "@/lib/auth";
import { getCronEnv } from "@/lib/env";
import { drainQuestionCalls } from "@/lib/question-drain";

export async function GET(request: Request) {
  if (
    !timingSafeCompare(
      request.headers.get("authorization"),
      `Bearer ${getCronEnv().CRON_SECRET}`,
    )
  )
    return new Response(null, { status: 401 });
  await drainQuestionCalls();
  return new Response(null, { status: 204 });
}
