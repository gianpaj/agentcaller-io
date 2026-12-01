import type { CreateCallInput } from "@agentcaller/contracts";
import { inference } from "@livekit/agents";

type CallLanguage = CreateCallInput["language"];

const synthesisLocales = {
  en: "en",
  es: "es-ES",
  it: "it",
} satisfies Record<CallLanguage, string>;

export function callInference(
  language: CallLanguage,
  voiceId: string | undefined,
  modelOptions: inference.ChatCompletionOptions,
) {
  return {
    stt: new inference.STT({ model: "xai/stt-1", language }),
    llm: new inference.LLM({
      model: "xai/grok-4.3",
      modelOptions: { ...modelOptions, reasoning_effort: "none" },
    }),
    tts: new inference.TTS({
      model: "xai/tts-1",
      language: synthesisLocales[language],
      voice: voiceId ?? "ara",
    }),
  };
}
