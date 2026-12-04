import { EventEmitter } from "node:events";
import { RoomEvent } from "@livekit/rtc-node";
import type { JobContext, voice } from "@livekit/agents";
import { afterEach, expect, it, vi } from "vitest";
import { operatorQuestion } from "./question-call.js";
import { questionRequest } from "./platform.js";
import { playFixedSpeech } from "./disclosure.js";

const amd = vi.hoisted(() => ({ execute: vi.fn(), aclose: vi.fn() }));
vi.mock("@livekit/agents", () => ({
  llm: { tool: (options: unknown) => options },
  voice: {
    Agent: class {
      constructor(readonly options: { instructions: string }) {}

      get instructions() {
        return this.options.instructions;
      }
    },
    AMD: class {
      execute = amd.execute;
      aclose = amd.aclose;
    },
  },
}));
vi.mock("./platform.js", () => ({ questionRequest: vi.fn() }));
vi.mock("./disclosure.js", () => ({ playFixedSpeech: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

it.each([
  {
    language: "en",
    notice: "press 1",
    digit: "1",
    decision: "granted",
    approved: true,
  },
  {
    language: "es",
    notice: "pulse 1",
    digit: "1",
    decision: "granted",
    approved: true,
  },
  {
    language: "en",
    notice: "press 1",
    digit: "2",
    decision: "declined",
    approved: false,
  },
  {
    language: "es",
    notice: "pulse 1",
    digit: "2",
    decision: "declined",
    approved: false,
  },
  {
    language: "es",
    notice: "pulse 1",
    digit: undefined,
    decision: "declined",
    approved: false,
  },
] as const)(
  "collects $decision recording consent in $language after the notice",
  async ({ language, notice, digit, decision, approved }) => {
    vi.useFakeTimers();
    const callId = "test-call";
    const workerId = "test-worker";
    const room = new EventEmitter();
    const text =
      language === "en" ? "What are your hours?" : "¿Cuál es su horario?";
    const business = { identity: `business_${callId}` };
    const ctx = { room } as unknown as JobContext;
    const session = {
      clearUserTurn: vi.fn(),
      updateOptions: vi.fn(),
    } as unknown as voice.AgentSession;

    let finishNotice!: () => void;
    vi.mocked(playFixedSpeech).mockReturnValueOnce(
      new Promise((resolve) => {
        finishNotice = resolve;
      }),
    );
    vi.mocked(playFixedSpeech).mockResolvedValue(undefined);
    vi.mocked(questionRequest).mockResolvedValue({ recording: approved });

    const question = operatorQuestion(
      ctx,
      callId,
      workerId,
      {
        destination: "+34911000000",
        destinationCountry: "ES",
        language,
        maxDurationSeconds: 120,
        maxAmountUsd: 1,
        task: { type: "information", questions: [text] },
      },
      true,
    );
    expect(question.agent.instructions).toContain(
      `<<<QUESTION\n${JSON.stringify(text)}\nQUESTION>>>`,
    );
    const started = question.ask(session, new AbortController().signal);
    expect(playFixedSpeech).toHaveBeenCalledWith(
      session,
      expect.stringContaining(notice),
    );
    room.emit(RoomEvent.DtmfReceived, 1, "1", business);
    expect(questionRequest).not.toHaveBeenCalled();
    finishNotice();
    await Promise.resolve();
    room.emit(RoomEvent.DtmfReceived, 1, "1", { identity: "other" });
    expect(questionRequest).not.toHaveBeenCalled();
    if (digit)
      room.emit(RoomEvent.DtmfReceived, Number(digit), digit, business);
    else await vi.advanceTimersByTimeAsync(5000);
    await started;
    expect(questionRequest).toHaveBeenCalledExactlyOnceWith(callId, {
      action: "consent",
      workerId,
      decision,
    });
    expect(playFixedSpeech).toHaveBeenLastCalledWith(session, text);
    expect(question.result(true).approveRecording).toBe(approved);
    if (approved) {
      room.emit(RoomEvent.DtmfReceived, 2, "2", business);
      expect(question.result(true).approveRecording).toBe(false);
      expect(questionRequest).toHaveBeenLastCalledWith(callId, {
        action: "consent",
        workerId,
        decision: "withdrawn",
      });
    }
    question.close();
  },
);

it.each([
  { category: "human", isMachine: false, allowed: true },
  { category: "uncertain", isMachine: false, allowed: true },
  { category: "machine-ivr", isMachine: true, allowed: false },
  { category: "machine-vm", isMachine: true, allowed: false },
  { category: "machine-unavailable", isMachine: true, allowed: false },
])(
  "handles the $category verdict",
  async ({ category, isMachine, allowed }) => {
    amd.execute.mockResolvedValue({ category, isMachine });
    const question = operatorQuestion(
      { room: new EventEmitter() } as unknown as JobContext,
      "test-call",
      "test-worker",
      {
        destination: "+34911000000",
        destinationCountry: "ES",
        language: "es",
        maxDurationSeconds: 120,
        maxAmountUsd: 1,
        task: { type: "information", questions: ["¿Cuál es su horario?"] },
      },
      false,
    );
    expect(await question.canAskQuestion({} as voice.AgentSession)).toBe(
      allowed,
    );
    expect(amd.aclose).toHaveBeenCalledTimes(1);
  },
);
