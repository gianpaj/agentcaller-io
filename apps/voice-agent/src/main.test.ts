import { inference, type JobContext } from "@livekit/agents";
import { RoomEvent } from "@livekit/rtc-node";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import worker from "./main.js";
import { questionRequest, reportEvent } from "./platform.js";

const mocks = vi.hoisted(() => ({
  connectLiveKit: vi.fn(),
  setupLangfuse: vi.fn(),
  stt: vi.fn(class {}),
  start: vi.fn(),
  say: vi.fn(),
  generateReply: vi.fn(() => ({ waitForPlayout: async () => {} })),
  updateOptions: vi.fn(),
  clearUserTurn: vi.fn(),
  logger: { level: "debug" },
  deleteRoom: vi.fn(async () => {}),
  audioPlayout: vi.fn(),
  sessionOptions: vi.fn(),
  roomOptions: vi.fn(),
  startIO: vi.fn(),
  closeIO: vi.fn(async () => {}),
  dial: vi.fn(),
  detectAnswer: vi.fn(),
}));

vi.mock("@livekit/agents", () => ({
  defineAgent: (agent: unknown) => agent,
  log: () => mocks.logger,
  llm: { tool: (options: unknown) => options },
  inference: {
    STT: mocks.stt,
    LLM: vi.fn(class {}),
    TTS: vi.fn(class {}),
  },
  voice: {
    AMD: class {
      execute = mocks.detectAnswer;
      async aclose() {}
    },
    Agent: class {
      constructor(public options: unknown) {}
    },
    AgentSession: class {
      constructor(options: unknown) {
        mocks.sessionOptions(options);
      }
      output = { audio: { waitForPlayout: mocks.audioPlayout } };
      start = mocks.start;
      say = mocks.say;
      generateReply = mocks.generateReply;
      clearUserTurn = mocks.clearUserTurn;
      updateOptions = mocks.updateOptions;
    },
    RoomIO: class {
      constructor(options: unknown) {
        mocks.roomOptions(options);
      }
      start = mocks.startIO;
      close = mocks.closeIO;
    },
  },
}));

vi.mock("livekit-server-sdk", () => ({
  SipCallError: class extends Error {},
  SipClient: class {
    createSipParticipant = mocks.dial;
  },
  RoomServiceClient: class {
    deleteRoom = mocks.deleteRoom;
  },
}));
vi.mock("@livekit/rtc-node", () => ({
  RoomEvent: {
    ParticipantDisconnected: "participantDisconnected",
    DtmfReceived: "dtmfReceived",
  },
}));

vi.mock("./connect-livekit.js", () => ({
  connectLiveKit: mocks.connectLiveKit,
}));
vi.mock("./platform.js", () => ({
  questionRequest: vi.fn(),
  reportEvent: vi.fn().mockResolvedValue(true),
}));

vi.mock("./telemetry.js", () => ({ setupLangfuse: mocks.setupLangfuse }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

const clientId = "8d50d270-6998-4a14-9f62-356e5bae76de";

function directCall(
  language: string,
  voiceId?: string,
  fundingSource?: "x402",
) {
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
  return {
    job: {
      metadata: JSON.stringify({
        callId: "00000000-0000-4000-8000-000000000001",
        clientId,
        fundingSource,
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
    room: Object.assign(new EventEmitter(), { name: "test-room" }),
    connect: async () => {},
    addShutdownCallback: vi.fn(),
  } satisfies Pick<JobContext, "addShutdownCallback"> & Record<string, unknown>;
}

it.each([
  {
    language: "en",
    locale: "en",
    voiceId: undefined,
    voice: "ara",
    disclosure: "Hi, I'm an AI assistant from AgentCaller.",
  },
  {
    language: "es",
    locale: "es-ES",
    voiceId: "eve",
    voice: "eve",
    disclosure:
      "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
  },
])(
  "plays the $language disclosure before an information call can reply",
  async ({ language, locale, voiceId, voice, disclosure }) => {
    const callId = "00000000-0000-4000-8000-000000000001";
    const forceFlush = vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined);
    mocks.setupLangfuse.mockReturnValueOnce({ forceFlush });
    const ctx = directCall(language, voiceId, "x402");
    let finishPlayout!: () => void;
    const playout = new Promise<void>((resolve) => {
      finishPlayout = resolve;
    });
    mocks.say.mockReturnValue({
      interrupted: false,
      exception: () => undefined,
      waitForPlayout: () => playout,
    });
    mocks.audioPlayout.mockResolvedValue({
      playbackPosition: 2,
      interrupted: false,
    });
    const entry = worker.entry(ctx as unknown as JobContext);
    await vi.waitFor(() => {
      expect(mocks.say).toHaveBeenCalledExactlyOnceWith(disclosure, {
        allowInterruptions: false,
        addToChatCtx: false,
      });
    });

    expect(mocks.logger.level).toBe("silent");
    expect(mocks.sessionOptions).toHaveBeenCalledWith(
      expect.objectContaining({ turnDetection: "manual" }),
    );
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith({
      agent: expect.objectContaining({
        options: expect.objectContaining({
          instructions: expect.not.stringMatching(/consent|record/i),
        }),
      }),
      record: false,
    });
    expect(mocks.roomOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        inputOptions: expect.objectContaining({ textEnabled: false }),
        outputOptions: { transcriptionEnabled: false },
      }),
    );
    expect(mocks.startIO).toHaveBeenCalledOnce();
    expect(mocks.updateOptions).not.toHaveBeenCalled();
    expect(mocks.generateReply).not.toHaveBeenCalled();

    finishPlayout();
    await entry;

    expect(mocks.generateReply).toHaveBeenCalledOnce();
    expect(mocks.updateOptions).toHaveBeenCalledExactlyOnceWith({
      turnDetection: "stt",
    });
    expect(mocks.setupLangfuse).toHaveBeenCalledExactlyOnceWith({
      callId,
      clientId,
      fundingSource: "x402",
      kind: "information",
      region: "us",
      destination: "+12025550102",
      language,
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
    expect(ctx.addShutdownCallback).toHaveBeenCalledOnce();
    let finishReport!: (accepted: boolean) => void;
    vi.mocked(reportEvent).mockReturnValueOnce(
      new Promise((resolve) => {
        finishReport = resolve;
      }),
    );
    const completeShutdown = ctx.addShutdownCallback.mock.calls[0]![0]();
    await vi.waitFor(() =>
      expect(reportEvent).toHaveBeenLastCalledWith(callId, {
        type: "call.completed",
        answered: true,
        durationSeconds: expect.any(Number),
        outcome: { reason: "call_ended" },
      }),
    );
    expect(mocks.closeIO).toHaveBeenCalledOnce();
    expect(forceFlush).not.toHaveBeenCalled();
    finishReport(true);
    await completeShutdown;
    expect(forceFlush).toHaveBeenCalledOnce();
  },
);

it("reports a recipient hangup during disclosure as a completed call", async () => {
  const ctx = directCall("en");
  mocks.say.mockReturnValue({
    interrupted: true,
    exception: () => undefined,
    waitForPlayout: async () => {
      ctx.room.emit(RoomEvent.ParticipantDisconnected, {
        identity: "business_00000000-0000-4000-8000-000000000001",
      });
    },
  });
  mocks.audioPlayout.mockResolvedValue(undefined);

  await worker.entry(ctx as unknown as JobContext);
  await ctx.addShutdownCallback.mock.calls[0][0]();

  expect(mocks.generateReply).not.toHaveBeenCalled();
  expect(reportEvent).toHaveBeenLastCalledWith(
    "00000000-0000-4000-8000-000000000001",
    {
      type: "call.completed",
      answered: true,
      durationSeconds: expect.any(Number),
      outcome: { reason: "call_ended" },
    },
  );
  expect(
    vi.mocked(reportEvent).mock.calls.map(([, event]) => event.type),
  ).toEqual(["call.dialing", "call.in_progress", "call.completed"]);
});

function questionJob(expiresAt: string) {
  const ctx = directCall("es");
  const { callId, input } = JSON.parse(ctx.job.metadata);
  ctx.job.metadata = JSON.stringify({
    kind: "outbound_question",
    callId,
    dialPermitId: clientId,
  });
  ctx.room.name = `call_${callId}`;
  vi.mocked(questionRequest).mockResolvedValueOnce({
    granted: true,
    clientId,
    expiresAt,
    region: "us",
    input,
  });
  return { ...ctx, shutdown: vi.fn() };
}

it("shuts down an expired question job before it dials", async () => {
  const ctx = questionJob(new Date(Date.now() - 1_000).toISOString());
  mocks.detectAnswer.mockResolvedValueOnce({ isMachine: false });
  await worker.entry(ctx as unknown as JobContext);
  expect(mocks.dial).not.toHaveBeenCalled();
  expect(ctx.shutdown).toHaveBeenCalledExactlyOnceWith("dial_permit_expired");
});

it("starts detection before dialing and retries if the SIP leg was slow to publish audio", async () => {
  const ctx = questionJob(new Date(Date.now() + 60_000).toISOString());
  mocks.detectAnswer
    .mockResolvedValueOnce({ reason: "participant_missing", isMachine: false })
    .mockResolvedValueOnce({ reason: "no_speech_timeout", isMachine: false });
  mocks.say.mockReturnValue({
    interrupted: false,
    exception: () => undefined,
    waitForPlayout: async () => {},
  });
  mocks.audioPlayout.mockResolvedValue({
    playbackPosition: 2,
    interrupted: false,
  });
  await worker.entry(ctx as unknown as JobContext);
  expect(mocks.detectAnswer).toHaveBeenCalledTimes(2);
  const [beforeDial, afterDial] = mocks.detectAnswer.mock.invocationCallOrder;
  expect(beforeDial).toBeLessThan(mocks.dial.mock.invocationCallOrder[0]);
  expect(afterDial).toBeGreaterThan(mocks.dial.mock.invocationCallOrder[0]);
  expect(mocks.say).toHaveBeenCalledWith(
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
    expect.anything(),
  );
  expect(ctx.shutdown).not.toHaveBeenCalled();
});

it.each([
  { playbackPosition: 0, interrupted: false },
  { playbackPosition: 1, interrupted: true },
])(
  "ends the direct call when disclosure playout fails (%j)",
  async (playout) => {
    const ctx = directCall("en");
    mocks.say.mockReturnValue({
      interrupted: false,
      exception: () => undefined,
      waitForPlayout: async () => {},
    });
    mocks.audioPlayout.mockResolvedValue(playout);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(worker.entry(ctx as unknown as JobContext)).rejects.toThrow(
        "Voice session failed",
      );
      expect(mocks.generateReply).not.toHaveBeenCalled();
      expect(mocks.updateOptions).not.toHaveBeenCalled();
      expect(mocks.deleteRoom).toHaveBeenCalledWith("test-room");
      expect(error).toHaveBeenCalledWith("Voice session failed", {
        callId: "00000000-0000-4000-8000-000000000001",
        stage: "disclosure",
        reason: "agent_session_failed",
      });
      expect(reportEvent).toHaveBeenLastCalledWith(
        "00000000-0000-4000-8000-000000000001",
        {
          type: "call.failed",
          answered: true,
          durationSeconds: expect.any(Number),
          outcome: { reason: "agent_session_failed" },
        },
      );
    } finally {
      error.mockRestore();
    }
  },
);

it.each([
  [undefined, undefined, undefined, undefined],
  ["future_source", undefined, "invalid-id", undefined],
  ["operator", "operator", clientId, clientId],
] as const)(
  "passes trace identity to a connect job with funding %s",
  async (
    dispatchFunding,
    fundingSource,
    dispatchClientId,
    expectedClientId,
  ) => {
    const callId = "9aa068f1-8c0f-40c3-8755-8af1977db0c7";
    const attemptId = "3319628f-06ef-46a1-b692-780b53b22b6a";
    const ctx = {
      job: {
        metadata: JSON.stringify({
          callId,
          clientId: dispatchClientId,
          attemptId,
          kind: "connect_me",
          fundingSource: dispatchFunding,
        }),
      },
    } as unknown as JobContext;

    await worker.entry(ctx);

    expect(mocks.connectLiveKit).toHaveBeenCalledExactlyOnceWith(
      ctx,
      callId,
      attemptId,
      { clientId: expectedClientId, fundingSource },
    );
  },
);
