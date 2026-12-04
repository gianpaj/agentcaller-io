import type { CreateCallInput } from "@agentcaller/contracts";
import type { voice } from "@livekit/agents";

type Language = CreateCallInput["language"];

export const disclosure = {
  en: "Hi, I'm an AI assistant from AgentCaller.",
  es: "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
  it: "Buongiorno, sono un assistente di intelligenza artificiale di AgentCaller.",
} satisfies Record<Language, string>;

export function playDisclosure(
  session: voice.AgentSession,
  language: Language,
) {
  return playFixedSpeech(session, disclosure[language]);
}

export async function playFixedSpeech(
  session: voice.AgentSession,
  text: string,
) {
  const speech = session.say(text, {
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
    throw new Error("Scripted speech playout did not complete");
}
