import { inference, type JobContext } from "@livekit/agents";
import { afterEach, expect, it, vi } from "vitest";
import worker from "./main.js";
import { reportEvent } from "./platform.js";

const mocks = vi.hoisted(() => ({
  connectLiveKit: vi.fn(),
  setupLangfuse: vi.fn(),
  stt: vi.fn(class {}),
}));

vi.mock("@livekit/agents", () => ({
  defineAgent: (agent: unknown) => agent,
  inference: {
    STT: mocks.stt,
    LLM: vi.fn(class {}),
    TTS: vi.fn(class {}),
  },
  voice: {
    Agent: class {},
    AgentSession: class {
      history = { items: [] };
      async start() {}
      async generateReply() {}
    },
  },
}));

vi.mock("livekit-server-sdk", () => ({
  SipClient: class {
    async createSipParticipant() {}
  },
  RoomServiceClient: class {
    async deleteRoom() {}
  },
}));

vi.mock("./connect-livekit.js", () => ({
  connectLiveKit: mocks.connectLiveKit,
}));
vi.mock("./platform.js", () => ({
  reportEvent: vi.fn().mockResolvedValue(true),
}));
vi.mock("./telemetry.js", () => ({ setupLangfuse: mocks.setupLangfuse }));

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
    const forceFlush = vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined);
    mocks.setupLangfuse.mockReturnValueOnce({ forceFlush });
    const shutdown = vi.fn<(callback: () => Promise<void>) => void>();
    const callId = "00000000-0000-4000-8000-000000000001";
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
          callId,
          fundingSource: "x402",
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
      addShutdownCallback: shutdown,
    } as unknown as JobContext;

    await worker.entry(ctx);

    expect(mocks.setupLangfuse).toHaveBeenCalledExactlyOnceWith({
      callId,
      fundingSource: "x402",
      kind: "information",
      region: "us",
    });
    expect(mocks.setupLangfuse.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.stt.mock.invocationCallOrder[0]!,
    );
    expect(inference.STT).toHaveBeenCalledExactlyOnceWith({
      model: "xai/stt-2",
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

    expect(shutdown).toHaveBeenCalledOnce();
    let finishReport!: (accepted: boolean) => void;
    vi.mocked(reportEvent).mockReturnValueOnce(
      new Promise((resolve) => {
        finishReport = resolve;
      }),
    );
    const completeShutdown = shutdown.mock.calls[0]![0]();
    await vi.waitFor(() =>
      expect(reportEvent).toHaveBeenLastCalledWith(
        callId,
        expect.objectContaining({ type: "call.completed" }),
      ),
    );
    expect(forceFlush).not.toHaveBeenCalled();
    finishReport(true);
    await completeShutdown;
    expect(forceFlush).toHaveBeenCalledOnce();
  },
);

it.each([
  [undefined, undefined],
  ["future_source", undefined],
  ["operator", "operator"],
] as const)(
  "starts tracing a connect job with funding %s before the call starts",
  async (dispatchFunding, fundingSource) => {
    const callId = "9aa068f1-8c0f-40c3-8755-8af1977db0c7";
    const attemptId = "3319628f-06ef-46a1-b692-780b53b22b6a";
    const forceFlush = vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined);
    mocks.setupLangfuse.mockReturnValueOnce({ forceFlush });
    const shutdown = vi.fn<(callback: () => Promise<void>) => void>();
    const ctx = {
      job: {
        metadata: JSON.stringify({
          callId,
          attemptId,
          kind: "connect_me",
          fundingSource: dispatchFunding,
        }),
      },
      addShutdownCallback: shutdown,
    } as unknown as JobContext;

    await worker.entry(ctx);

    expect(mocks.setupLangfuse).toHaveBeenCalledExactlyOnceWith({
      callId,
      fundingSource,
      kind: "connect_me",
      region: "eu",
    });
    expect(mocks.connectLiveKit).toHaveBeenCalledExactlyOnceWith(
      ctx,
      callId,
      attemptId,
      expect.any(Function),
    );
    expect(mocks.setupLangfuse).toHaveBeenCalledBefore(mocks.connectLiveKit);
    expect(shutdown).not.toHaveBeenCalled();
    await mocks.connectLiveKit.mock.calls[0]![3]();
    expect(forceFlush).toHaveBeenCalledOnce();
  },
);
