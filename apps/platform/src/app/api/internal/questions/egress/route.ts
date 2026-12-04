import { WebhookReceiver } from "livekit-server-sdk";
import { z } from "zod";
import { liveKitCredentials } from "@/lib/livekit";
import { finishQuestionRecording } from "@/lib/question-recording";

export async function POST(request: Request) {
  const [, key, secret] = liveKitCredentials();
  let webhook;
  try {
    webhook = await new WebhookReceiver(key, secret).receive(
      await request.text(),
      request.headers.get("authorization") ?? "",
    );
  } catch {
    return new Response(null, { status: 401 });
  }
  const egress = webhook.egressInfo;
  if (
    webhook.event === "egress_ended" &&
    egress?.roomName.startsWith("call_")
  ) {
    const id = z.uuid().safeParse(egress.roomName.slice("call_".length));
    if (id.success) {
      try {
        await finishQuestionRecording(id.data, egress);
      } catch {
        console.warn("Question recording completion failed", {
          callId: id.data,
        });
        return new Response(null, { status: 503 });
      }
    }
  }
  return new Response(null, { status: 204 });
}
