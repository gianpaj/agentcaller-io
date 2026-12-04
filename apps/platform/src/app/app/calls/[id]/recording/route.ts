import { z } from "zod";
import { loadClientProfile } from "@/lib/portal";
import {
  ownedQuestionRecording,
  signQuestionPlayback,
} from "@/lib/question-playback";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const id = z.uuid().safeParse((await context.params).id);
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  const { profile } = await loadClientProfile();
  if (!id.success || !profile?.isOperator)
    return new Response(null, { status: 404, headers });
  const playback = await signQuestionPlayback(
    id.data,
    await ownedQuestionRecording(id.data, profile.id),
  );
  if (!playback) return new Response(null, { status: 404, headers });
  return new Response(null, {
    status: 307,
    headers: { ...headers, Location: playback.url },
  });
}
