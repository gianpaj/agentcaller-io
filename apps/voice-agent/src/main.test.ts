import { inference, type JobContext } from "@livekit/agents";
import { afterEach, expect, it, vi } from "vitest";
import worker from "./main.js";

vi.mock("@livekit/agents", () => ({
  defineAgent: (agent: unknown) => agent,
  inference: {
    STT: vi.fn(class {}),
    LLM: vi.fn(class {}),
    TTS: vi.fn(class {}),
  },
  voice: {
    Agent: class {},
    AgentSession: class {
      async start() {}
      async generateReply() {}
    },
  },
}));

vi.mock("livekit-server-sdk", () => ({
  SipClient: class {
    async createSipParticipant() {}
  },
  RoomServiceClient: class {},
}));

vi.mock("./connect-livekit.js", () => ({ connectLiveKit: vi.fn() }));
vi.mock("./platform.js", () => ({
  reportEvent: vi.fn().mockResolvedValue(true),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  { language: "en", locale: "en", voiceId: undefined, voice: "ara" },
  { language: "es", locale: "es-ES", voiceId: "eve", voice: "eve" },
])(
  "configures $language inference for a US information call",
  async ({ language, locale, voiceId, voice }) => {
    for (const [key, value] of Object.entries({
      LIVEKIT_URL: "wss://offline.invalid",
      LIVEKIT_API_KEY: "test",
      LIVEKIT_API_SECRET: "test",
      LIVEKIT_SIP_TRUNK_EU: "test-eu",
      LIVEKIT_SIP_TRUNK_US: "test-us",
      LIVEKIT_CALLER_ID_EU: "+34911000000",
      LIVEKIT_CALLER_ID_US: "+12025550101",
    })) {
      vi.stubEnv(key, value);
    }
    const ctx = {
      job: {
        metadata: JSON.stringify({
          callId: "00000000-0000-4000-8000-000000000001",
          region: "us",
          input: {
            destination: "+12025550102",
            destinationCountry: "US",
            language,
            voiceId,
            maxDurationSeconds: 120,
            maxAmountUsd: 1,
            task: { type: "information", questions: ["What are your hours?"] },
          },
        }),
      },
      room: { name: "test-room" },
      connect: async () => {},
      addShutdownCallback: vi.fn(),
    } as unknown as JobContext;

    await worker.entry(ctx);

    expect(inference.STT).toHaveBeenCalledExactlyOnceWith({
      model: "xai/stt-1",
      language,
    });
    expect(inference.LLM).toHaveBeenCalledExactlyOnceWith({
      model: "xai/grok-4.3",
      modelOptions: {
        temperature: 0.2,
        max_completion_tokens: 700,
        reasoning_effort: "none",
      },
    });
    expect(inference.TTS).toHaveBeenCalledExactlyOnceWith({
      model: "xai/tts-1",
      language: locale,
      voice,
    });
  },
);
