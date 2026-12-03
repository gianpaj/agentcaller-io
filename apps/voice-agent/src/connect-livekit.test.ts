import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCallSchema } from "@agentcaller/contracts";
import type { JobContext } from "@livekit/agents";
const state = vi.hoisted(() => ({
  rooms: [] as any[],
  sessions: [] as any[],
  commands: [] as any[],
  dials: [] as any[],
  moves: [] as any[],
  deleted: [] as string[],
  digit: "1",
  earlyDigit: "",
  callbackDisclosureMs: 0,
  callbackPromptMs: 0,
  callbackDigitDelayMs: 0,
  answers: [] as Array<{
    category: string;
    transcript?: string;
    reason?: string;
    delayMs?: number;
  }>,
  menuDigit: "3",
  outcome: "human",
  callId: "00000000-0000-4000-8000-000000000001",
  attemptId: "00000000-0000-4000-8000-000000000002",
  clientId: "8d50d270-6998-4a14-9f62-356e5bae76de",
  setupLangfuse: vi.fn(),
  sessionCreated: vi.fn(),
  input: {} as any,
  cancel: false,
  sipCode: 0,
  roomConnections: 0,
  trunkAddress: "sip.telnyx.eu",
}));
vi.mock("@livekit/rtc-node", async () => {
  const { EventEmitter } = await import("node:events");
  class Room extends EventEmitter {
    name = "";
    localParticipant = { publishDtmf: vi.fn() };
    constructor() {
      super();
      state.rooms.push(this);
    }
    async connect() {
      this.name = "callback-test";
    }
    async disconnect() {}
  }
  return {
    Room,
    RoomEvent: {
      ParticipantDisconnected: "participantDisconnected",
      Disconnected: "disconnected",
      DtmfReceived: "dtmfReceived",
    },
  };
});
vi.mock("./platform.js", () => ({
  connectRequest: vi.fn(async (_callId, event) => {
    state.commands.push(event);
    if (event.action === "claim")
      return {
        allowed: true,
        input: state.input,
        businessRoom: "business-test",
        callbackRoom: "callback-test",
      };
    if (event.action === "accept" && state.cancel) return { allowed: false };
    return { allowed: true };
  }),
}));
vi.mock("./telemetry.js", () => ({ setupLangfuse: state.setupLangfuse }));
vi.mock("@livekit/agents", () => {
  class Model {
    constructor(public options: Record<string, unknown>) {}
  }
  class Session {
    input = { setAudioEnabled: vi.fn() };
    output = {
      setAudioEnabled: vi.fn((enabled: boolean) => {
        this.audioEnabled = enabled;
      }),
      audio: {
        waitForPlayout: async () => ({
          playbackPosition: 2,
          interrupted: false,
        }),
      },
    };
    audioEnabled = true;
    agent: any;
    room: any;
    messages: string[] = [];
    sequence: string[] = [];
    closeCount = 0;
    constructor(public options: { stt: Model; llm: Model; tts: Model }) {
      state.sessionCreated();
      state.sessions.push(this);
    }
    async start(options: any) {
      this.agent = options.agent;
      this.room = options.room;
      expect(options.record).toBe(false);
      expect(options.outputOptions.transcriptionEnabled).toBe(false);
    }
    async interrupt() {}
    async close() {
      this.closeCount++;
    }
    updateOptions = vi.fn(() => this.sequence.push("automatic replies"));
    clearUserTurn() {}
    generateReply = vi.fn((options) => {
      this.sequence.push(options.userInput ? "menu" : "reply");
      if (options.userInput) {
        expect(this.audioEnabled).toBe(false);
        if (state.menuDigit)
          this.agent.tools.press_digit.execute({ digit: state.menuDigit });
      } else {
        expect(this.audioEnabled).toBe(true);
        this.agent.tools.classify.execute({ outcome: state.outcome });
      }
      return { waitForPlayout: async () => {} };
    });
    say(message: string, options: { allowInterruptions: boolean }) {
      expect(options.allowInterruptions).toBe(false);
      this.messages.push(message);
      this.sequence.push(message);
      let playoutMs = 0;
      if (this.room.name === "callback-test") {
        const isDisclosure = this.messages.length === 1;
        const digit = isDisclosure ? state.earlyDigit : state.digit;
        playoutMs = isDisclosure
          ? state.callbackDisclosureMs
          : state.callbackPromptMs;
        const emitDigits = () => {
          // A different participant cannot accept, even when it sends the right digit.
          this.room.emit("dtmfReceived", 1, "1", {
            identity: "business_intruder",
          });
          if (digit)
            this.room.emit("dtmfReceived", Number(digit), digit, {
              identity: `callback_${state.attemptId}`,
            });
        };
        if (!isDisclosure && state.callbackDigitDelayMs) {
          setTimeout(emitDigits, state.callbackDigitDelayMs);
        } else {
          queueMicrotask(emitDigits);
        }
      }
      return {
        interrupted: false,
        exception: () => undefined,
        waitForPlayout: async () => {
          if (playoutMs) {
            await new Promise((resolve) => setTimeout(resolve, playoutMs));
          }
          this.sequence.push("playout");
        },
      };
    }
  }
  return {
    voice: {
      AgentSession: Session,
      Agent: class {
        tools: any;
        constructor(public options: any) {
          this.tools = options.tools;
        }
      },
      AMD: class {
        async execute() {
          const answer = state.answers.shift() ?? { category: "human" };
          if (answer.delayMs) {
            await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
          }
          return answer;
        }
        async aclose() {}
      },
    },
    llm: { tool: (options: any) => options },
    inference: { STT: Model, LLM: Model, TTS: Model },
  };
});
vi.mock("livekit-server-sdk", () => {
  class SipError extends Error {
    constructor(public sipStatusCode: number) {
      super("Offline SIP outcome");
    }
  }
  return {
    AccessToken: class {
      addGrant() {}
      async toJwt() {
        return "mock";
      }
    },
    SipCallError: SipError,
    SipClient: class {
      async listSipOutboundTrunk() {
        return [
          {
            sipTrunkId: "test",
            address: state.trunkAddress,
            authUsername: "offline",
          },
        ];
      }
      async createSipParticipant(...args: any[]) {
        state.dials.push(args);
        if (state.sipCode) {
          state.rooms
            .find((r) => r.name === "business-test")
            .emit("participantDisconnected", {
              identity: `business_${state.attemptId}`,
            });
          throw new SipError(state.sipCode);
        }
      }
    },
    RoomServiceClient: class {
      async deleteRoom(room: string) {
        state.deleted.push(room);
      }
      async getParticipant() {
        return {};
      }
      async moveParticipant(...args: any[]) {
        expect(
          state.sessions.every((s) =>
            s.output.setAudioEnabled.mock.calls.some(
              ([enabled]: boolean[]) => enabled === false,
            ),
          ),
        ).toBe(true);
        state.moves.push(args);
        setTimeout(
          () =>
            state.rooms
              .find((r) => r.name === "business-test")
              .emit("participantDisconnected", {
                identity: `business_${state.attemptId}`,
              }),
          1,
        );
      }
    },
  };
});
import { Room } from "@livekit/rtc-node";
import { connectLiveKit } from "./connect-livekit";
beforeEach(() => {
  state.setupLangfuse.mockReset();
  state.sessionCreated.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-18T10:00:00Z"));
  Object.assign(state, {
    rooms: [],
    sessions: [],
    commands: [],
    dials: [],
    moves: [],
    deleted: [],
    digit: "1",
    earlyDigit: "",
    callbackDisclosureMs: 0,
    callbackPromptMs: 0,
    callbackDigitDelayMs: 0,
    answers: [],
    menuDigit: "3",
    outcome: "human",
    cancel: false,
    sipCode: 0,
    roomConnections: 0,
    trunkAddress: "sip.telnyx.eu",
  });
  for (const [key, value] of Object.entries({
    LIVEKIT_URL: "wss://offline.invalid",
    LIVEKIT_API_KEY: "test",
    LIVEKIT_API_SECRET: "test",
    LIVEKIT_SIP_TRUNK_EU: "test",
    CONNECT_CALLER_ID_ES: "+34911234560",
    CONNECT_CALLER_ID_IT: "+39061234560",
    CONNECT_CALLBACK_CALLER_ID: "+34911234561",
  }))
    vi.stubEnv(key, value);
  state.input = createCallSchema.parse({
    destination: "+34911234567",
    destinationCountry: "ES",
    language: "es",
    maxDurationSeconds: 900,
    maxAmountUsd: 10,
    task: {
      type: "connect_me",
      callbackNumber: "+34612345678",
      callbackLanguage: "it",
      purpose: "Post office",
      callingWindow: {
        timezone: "Europe/Madrid",
        weekdays: [1, 2, 3, 4, 5],
        start: "09:00",
        end: "17:00",
      },
      expiresAt: "2026-09-19T10:00:00Z",
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
async function run(seconds = 1, assignedRoom = "business-test") {
  const room = new Room();
  Object.assign(room, { name: undefined });
  const shutdown = vi.fn<(callback: () => Promise<void>) => void>();
  const ctx = {
    room,
    job: { room: { name: assignedRoom } },
    connect: async () => {
      state.roomConnections++;
      Object.assign(room, { name: assignedRoom });
    },
    addShutdownCallback: shutdown,
  } as unknown as JobContext;
  const result = connectLiveKit(ctx, state.callId, state.attemptId, {
    clientId: state.clientId,
    fundingSource: "operator",
  });
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  await result;
  return shutdown;
}
it("flushes traces after shutdown closes both sessions", async () => {
  const forceFlush = vi.fn(async () => {
    expect(state.sessions.map((session) => session.closeCount)).toEqual([2, 2]);
  });
  state.setupLangfuse.mockReturnValueOnce({ forceFlush });
  const shutdown = await run();
  expect(shutdown).toHaveBeenCalledOnce();
  expect(forceFlush).not.toHaveBeenCalled();
  await shutdown.mock.calls[0]![0]();
  expect(forceFlush).toHaveBeenCalledOnce();
});
it("connects an unnamed room before dialing and joins only after callback DTMF", async () => {
  state.input.task.callerName = "Marta Ruiz";
  await run();
  expect(state.setupLangfuse).toHaveBeenCalledExactlyOnceWith({
    callId: state.callId,
    clientId: state.clientId,
    fundingSource: "operator",
    kind: "connect_me",
    region: "eu",
    destination: state.input.destination,
    language: "es",
  });
  expect(state.setupLangfuse).toHaveBeenCalledBefore(state.sessionCreated);
  expect(state.roomConnections).toBe(1);
  expect(state.sessions[0].options.stt.options).toMatchObject({
    model: "xai/stt-2",
    language: "es",
  });
  expect(state.sessions[0].options.llm.options).toMatchObject({
    model: "xai/grok-4.3",
    modelOptions: { temperature: 0.1, reasoning_effort: "none" },
  });
  expect(state.sessions.map((s) => s.options.tts.options.language)).toEqual([
    "es-ES",
    "it",
  ]);
  expect(state.sessions[0].sequence.slice(0, 4)).toEqual([
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
    "playout",
    "reply",
    "automatic replies",
  ]);
  expect(state.sessions[0].messages).toEqual([
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
    "Un momento, por favor. Le conecto con Marta Ruiz.",
  ]);
  expect(state.sessions[0].agent.options.instructions).toContain(
    "Repeat that you are an AI assistant only if someone asks about your identity or a different person comes on the line.",
  );
  expect(state.sessions[0].agent.options.instructions).toContain(
    '"callerName":"Marta Ruiz"',
  );
  expect(state.sessions[1].sequence).toEqual([
    "Buongiorno, sono un assistente di intelligenza artificiale di AgentCaller.",
    "playout",
    expect.stringContaining("Prema 1"),
    "playout",
  ]);
  expect(state.dials.map((d) => d[2])).toEqual([
    "business-test",
    "callback-test",
  ]);
  expect(state.dials[0][3]).toMatchObject({
    waitUntilAnswered: true,
    ringingTimeout: 40,
    maxCallDuration: 810,
    fromNumber: "+34911234560",
  });
  expect(state.dials[1][3]).toMatchObject({
    waitUntilAnswered: true,
    maxCallDuration: 615,
    fromNumber: "+34911234561",
  });
  expect(state.moves).toEqual([
    ["callback-test", `callback_${state.attemptId}`, "business-test"],
  ]);
  expect(state.commands.find((c) => c.action === "finish").reason).toBe(
    "connected",
  );
  expect(state.deleted).toEqual(
    expect.arrayContaining(["business-test", "callback-test"]),
  );
});
it("logs a mismatched dispatched room and stops before connecting or dialing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await run(1, "another-room");
  expect(log).toHaveBeenCalledWith(
    "Connect worker room does not match its authorized attempt",
    { callId: state.callId, attemptId: state.attemptId },
  );
  expect(state.roomConnections).toBe(0);
  expect(state.dials).toHaveLength(0);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "configuration_error",
  });
});
it("logs invalid configuration field names without environment values", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("LIVEKIT_SIP_TRUNK_EU", undefined);
  vi.stubEnv("LIVEKIT_API_SECRET", "unlogged-secret-marker");
  await run();
  expect(log).toHaveBeenCalledWith("Connect worker configuration is invalid", {
    callId: state.callId,
    attemptId: state.attemptId,
    fields: ["LIVEKIT_SIP_TRUNK_EU"],
  });
  expect(JSON.stringify(log.mock.calls)).not.toContain(
    "unlogged-secret-marker",
  );
  expect(state.dials).toHaveLength(0);
});
it("logs the setup stage when the outbound trunk fails validation", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  state.trunkAddress = "wrong.invalid";
  await run();
  expect(log).toHaveBeenCalledWith("Connect worker setup failed", {
    callId: state.callId,
    attemptId: state.attemptId,
    stage: "trunk_lookup",
    failure: "request_failed",
  });
  expect(state.roomConnections).toBe(0);
  expect(state.dials).toHaveLength(0);
});
it("does not accept callback voicemail or DTMF from another participant", async () => {
  state.digit = "";
  await run(16);
  expect(state.moves).toHaveLength(0);
  expect(state.commands.find((c) => c.action === "finish").reason).toBe(
    "callback_timeout",
  );
});
it("ignores callback press 1 before the disclosure finishes", async () => {
  state.earlyDigit = "1";
  state.digit = "";
  await run(16);
  expect(state.moves).toHaveLength(0);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "callback_timeout",
  });
});

it("gives the callback its full response window after the spoken prompt", async () => {
  state.input.task.acceptanceSeconds = 5;
  state.callbackDisclosureMs = 4000;
  state.callbackPromptMs = 2000;
  state.callbackDigitDelayMs = 6000;

  await run(11);

  expect(state.moves).toHaveLength(1);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "connected",
  });
});
it("rejects callback digit 2 without joining", async () => {
  state.digit = "2";
  await run();
  expect(state.moves).toHaveLength(0);
  expect(state.commands.find((c) => c.action === "finish").reason).toBe(
    "callback_declined",
  );
});
it("cancellation wins over acceptance", async () => {
  state.cancel = true;
  await run();
  expect(state.moves).toHaveLength(0);
});

it("waits silently through answer-detection timeouts after a menu digit", async () => {
  state.input.task.maxIvrDigits = 1;
  state.answers = [
    {
      category: "machine-ivr",
      transcript: "Pulse 3 para hablar con recepción.",
    },
    { category: "uncertain", reason: "no_speech_timeout", delayMs: 10000 },
    { category: "uncertain", reason: "detection_timeout", delayMs: 20000 },
    { category: "human" },
  ];

  await run(31);

  expect(state.sessions[0].sequence.slice(0, 4)).toEqual([
    "menu",
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
    "playout",
    "reply",
  ]);
  expect(
    state.rooms[0].localParticipant.publishDtmf,
  ).toHaveBeenCalledExactlyOnceWith(3, "3");
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "connected",
  });
});
it.each(["machine-vm", "machine-unavailable", "uncertain", "machine-ivr"])(
  "stops %s before calling back",
  async (category) => {
    state.answers = [{ category }];
    await run();
    expect(state.dials).toHaveLength(1);
    expect(state.moves).toHaveLength(0);
    expect(state.sessions[0].sequence).toEqual([]);
  },
);

it.each([
  { category: "human", reason: "connected" },
  { category: "machine-vm", reason: "voicemail" },
  { category: "machine-ivr", reason: "ivr_unresolved" },
])(
  "navigates a menu silently and handles $category within the digit limit",
  async ({ category, reason }) => {
    state.input.task.maxIvrDigits = 1;
    state.input.task.callbackLanguage = "en";
    state.answers = [
      {
        category: "machine-ivr",
        transcript: "Pulse 3 para hablar con recepción.",
      },
      { category, transcript: "Pulse 9 para hablar con recepción." },
    ];
    await run();
    const business = state.rooms.find((room) => room.name === "business-test");
    expect(
      business.localParticipant.publishDtmf,
    ).toHaveBeenCalledExactlyOnceWith(3, "3");
    expect(state.commands.at(-1)).toMatchObject({ action: "finish", reason });
    if (category === "human") {
      expect(state.sessions[0].sequence.slice(0, 5)).toEqual([
        "menu",
        "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
        "playout",
        "reply",
        "automatic replies",
      ]);
      expect(state.sessions[1].sequence).toEqual([
        "Hi, I'm an AI assistant from AgentCaller.",
        "playout",
        expect.stringContaining("Press 1"),
        "playout",
      ]);
    } else {
      expect(state.sessions[0].sequence).toEqual(["menu"]);
      expect(state.dials).toHaveLength(1);
    }
  },
);

it("stops a menu with no clear digit to reach a person", async () => {
  state.input.task.maxIvrDigits = 2;
  state.answers = [
    { category: "machine-ivr", transcript: "Pulse 3 para oír el horario." },
  ];
  state.menuDigit = "";
  await run();
  const business = state.rooms.find((room) => room.name === "business-test");
  expect(business.localParticipant.publishDtmf).not.toHaveBeenCalled();
  expect(state.sessions[0].messages).toEqual([]);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "ivr_unresolved",
  });
});
it("uses separate Italian business caller ID and Spanish callback", async () => {
  state.input = {
    ...state.input,
    language: "it",
    destinationCountry: "IT",
    destination: "+39061234567",
    task: { ...state.input.task, callbackLanguage: "es" },
  };
  await run();
  expect(state.dials[0][3].fromNumber).toBe("+39061234560");
  expect(state.dials[1][1]).toBe("+34612345678");
  expect(state.sessions[1].options.stt.options).toMatchObject({
    model: "xai/stt-2",
    language: "es",
  });
  expect(state.sessions[1].options.tts.options).toMatchObject({
    language: "es-ES",
  });
  expect(state.sessions[0].messages).toEqual([
    "Buongiorno, sono un assistente di intelligenza artificiale di AgentCaller.",
    "Un momento, per favore. La metto in contatto.",
  ]);
  expect(state.sessions[1].messages[0]).toBe(
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
  );
});

function useIrishBusiness() {
  state.input = {
    ...state.input,
    language: "en",
    destinationCountry: "IE",
    destination: "+35312345678",
    task: { ...state.input.task, callbackLanguage: "es" },
  };
}

it("speaks English on the Irish leg, joins on press 1, and clears both rooms", async () => {
  useIrishBusiness();
  vi.stubEnv("CONNECT_CALLER_ID_IE", "+35312345670");
  await run();
  expect(
    state.dials.map(([trunk, number, , options]) => [
      trunk,
      number,
      options.fromNumber,
    ]),
  ).toEqual([
    ["test", "+35312345678", "+35312345670"],
    ["test", "+34612345678", "+34911234561"],
  ]);
  const [business, callback] = state.sessions;
  expect(business.options.stt.options.language).toBe("en");
  expect(business.options.tts.options.language).toBe("en");
  expect(business.agent.options.instructions).toContain("Speak English");
  expect(business.generateReply).toHaveBeenCalledWith(
    expect.objectContaining({
      instructions: expect.stringContaining(
        "In English, identify the caller if named in the purpose data",
      ),
    }),
  );
  expect(business.messages).toEqual([
    "Hi, I'm an AI assistant from AgentCaller.",
    "Please hold while I connect you.",
  ]);
  expect(callback.options.tts.options.language).toBe("es-ES");
  expect(callback.messages[0]).toBe(
    "Hola, soy un asistente de inteligencia artificial de AgentCaller.",
  );
  expect(callback.messages[1]).toContain("Pulse 1");
  expect(state.moves).toEqual([
    ["callback-test", `callback_${state.attemptId}`, "business-test"],
  ]);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "connected",
  });
  expect(state.deleted).toEqual(
    expect.arrayContaining(["business-test", "callback-test"]),
  );
});

it("rejects an Irish call before dialing when its caller ID is missing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  useIrishBusiness();
  vi.stubEnv("CONNECT_CALLER_ID_IE", undefined);
  await run();
  expect(state.dials).toHaveLength(0);
  expect(state.commands.at(-1)).toMatchObject({
    action: "finish",
    reason: "configuration_error",
  });
  expect(log).toHaveBeenCalledWith("Connect worker configuration is invalid", {
    callId: state.callId,
    attemptId: state.attemptId,
    fields: ["CONNECT_CALLER_ID_IE"],
  });
});

it("keeps a pre-answer disconnect from hiding the definitive busy outcome", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  state.sipCode = 486;
  await run();
  expect(state.commands.find((c) => c.action === "finish").reason).toBe("busy");
  expect(state.dials).toHaveLength(1);
  expect(log).toHaveBeenCalledWith("Connect dial failed", {
    stage: "dial",
    callId: state.callId,
    attemptId: state.attemptId,
    leg: "business",
    reason: "busy",
    sipStatusCode: 486,
  });
});

it("finishes with configuration_error when an allowed claim fails schema parsing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  state.input = { ...state.input, destination: "invalid-destination" };
  await run();
  expect(log).toHaveBeenCalledWith(
    "Connect worker could not claim its attempt",
    {
      stage: "claim",
      callId: state.callId,
      attemptId: state.attemptId,
      failure: "claim_rejected_or_invalid",
    },
  );
  expect(state.dials).toHaveLength(0);
  expect(state.commands.map((c) => c.action)).toEqual(["claim", "finish"]);
  expect(state.commands[1].reason).toBe("configuration_error");
});
