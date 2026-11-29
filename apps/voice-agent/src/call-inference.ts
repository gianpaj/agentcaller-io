import { inference } from "@livekit/agents";

export function callInference(
  language: string,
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
      language: language === "es" ? "es-ES" : language,
      voice: voiceId ?? "ara",
    }),
  };
}
