import type { CreateCallInput } from "@agentcaller/contracts";
import type { voice } from "@livekit/agents";

type Language = CreateCallInput["language"];

export const disclosure = {
  en: "Hi, I'm an AI assistant from AgentCaller.",
  es: "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
  it: "Buongiorno, sono un assistente di intelligenza artificiale di AgentCaller.",
} satisfies Record<Language, string>;

export async function playDisclosure(
  session: voice.AgentSession,
  language: Language,
) {
  const speech = session.say(disclosure[language], {
    allowInterruptions: false,
    addToChatCtx: false,
  });
  await speech.waitForPlayout();
  const playout = await session.output.audio?.waitForPlayout();
  if (
    speech.interrupted ||
    speech.exception() ||
    !playout ||
    playout.interrupted ||
    playout.playbackPosition <= 0
  )
    throw new Error("AI disclosure playout did not complete");
}
