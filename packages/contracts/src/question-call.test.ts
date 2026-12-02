import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  connectDispatchSchema,
  createCallSchema,
  questionCallAnswerSchema,
  questionCallDialReplySchema,
  questionCallDialRequestSchema,
  questionCallDispatchSchema,
  questionCallInputSchema,
  questionCallRecordingConsentSchema,
  questionCallRecordingSchema,
} from "./index";

const callId = "00000000-0000-4000-8000-000000000001";
const dialPermitId = "00000000-0000-4000-8000-000000000002";
const workerId = "00000000-0000-4000-8000-000000000003";
const at = "2026-12-02T10:00:00.000Z";
const expiresAt = "2026-12-02T10:01:00.000Z";
const input = {
  destination: "+12025550123",
  destinationCountry: "US",
  language: "en",
  maxDurationSeconds: 120,
  maxAmountUsd: 1,
  task: { type: "information", questions: ["  Are dogs allowed?  "] },
};

describe("question call input", () => {
  it("trims and accepts one question", () => {
    expect(questionCallInputSchema.parse(input).task.questions).toEqual([
      "Are dogs allowed?",
    ]);
  });

  it.each([
    { name: "no questions", questions: [] },
    { name: "a blank question", questions: [""] },
    { name: "an overlong question", questions: ["a".repeat(301)] },
    { name: "two questions", questions: ["One?", "Two?"] },
  ])("rejects $name", ({ questions }) => {
    expect(
      questionCallInputSchema.safeParse({
        ...input,
        task: { type: "information", questions },
      }).success,
    ).toBe(false);
  });

  it("keeps multi-question requests valid in the existing API", () => {
    expect(
      createCallSchema.safeParse({
        ...input,
        task: { type: "information", questions: ["One?", "Two?"] },
      }).success,
    ).toBe(true);
  });

  it("preserves the general call policy", () => {
    expect(
      questionCallInputSchema.safeParse({
        ...input,
        destination: "+353212000000",
        destinationCountry: "IE",
      }).success,
    ).toBe(false);
  });
});

describe("question call dispatch and permission", () => {
  it("rejects dispatches the legacy worker could dial", () => {
    // This is the fallback envelope in apps/voice-agent/src/main.ts.
    const legacyDispatch = z.object({
      callId: z.uuid(),
      input: createCallSchema,
      region: z.enum(["eu", "us"]),
    });
    const dispatch = questionCallDispatchSchema.parse({
      kind: "outbound_question",
      callId,
      dialPermitId,
    });
    expect(legacyDispatch.safeParse(dispatch).success).toBe(false);
    expect(connectDispatchSchema.safeParse(dispatch).success).toBe(false);
    const mixedDispatch = { ...dispatch, input, region: "us" };
    expect(legacyDispatch.safeParse(mixedDispatch).success).toBe(true);
    expect(questionCallDispatchSchema.safeParse(mixedDispatch).success).toBe(
      false,
    );
  });

  it("requires both the dial permit ID and worker ID", () => {
    expect(
      questionCallDialRequestSchema.safeParse({ dialPermitId, workerId })
        .success,
    ).toBe(true);
    expect(
      questionCallDialRequestSchema.safeParse({ dialPermitId }).success,
    ).toBe(false);
  });

  it("distinguishes an explicit grant, denial, and legacy HTTP success body", () => {
    expect(
      questionCallDialReplySchema.parse({
        granted: true,
        input,
        region: "us",
        expiresAt,
      }).granted,
    ).toBe(true);
    expect(questionCallDialReplySchema.parse({ granted: false })).toEqual({
      granted: false,
    });
    expect(
      questionCallDialReplySchema.safeParse({
        data: { id: callId },
        ignored: "call is already terminal",
      }).success,
    ).toBe(false);
    expect(
      questionCallDialReplySchema.safeParse({ granted: true }).success,
    ).toBe(false);
  });

  it.each([
    {
      name: "two questions",
      changes: {
        input: {
          ...input,
          task: { ...input.task, questions: ["One?", "Two?"] },
        },
      },
    },
    { name: "an invalid deadline", changes: { expiresAt: "tomorrow" } },
    {
      name: "a deadline with an offset",
      changes: { expiresAt: "2026-12-02T11:01:00+01:00" },
    },
  ])("rejects a grant with $name", ({ changes }) => {
    expect(
      questionCallDialReplySchema.safeParse({
        granted: true,
        input,
        region: "us",
        expiresAt,
        ...changes,
      }).success,
    ).toBe(false);
  });
});

describe("question call answer", () => {
  it("preserves a negative answer and its conditions", () => {
    const answer = {
      status: "answered",
      answer: "Dogs are allowed outside only.",
    };
    expect(questionCallAnswerSchema.parse(answer)).toEqual(answer);
    expect(
      questionCallAnswerSchema.parse({
        status: "answered",
        answer: "No pets allowed.",
      }),
    ).toEqual({ status: "answered", answer: "No pets allowed." });
  });

  it.each(["unclear", "declined", "unreachable"])(
    "accepts %s without inventing an answer",
    (status) => {
      expect(questionCallAnswerSchema.parse({ status })).toEqual({ status });
      expect(
        questionCallAnswerSchema.safeParse({ status, answer: "Yes." }).success,
      ).toBe(false);
    },
  );

  it.each([" ", "a".repeat(1001)])(
    "rejects blank or overlong answers",
    (answer) => {
      expect(
        questionCallAnswerSchema.safeParse({ status: "answered", answer })
          .success,
      ).toBe(false);
    },
  );
});

describe("question call recording", () => {
  it.each(["granted", "declined", "withdrawn"])(
    "requires a timestamp for consent decision %s",
    (decision) => {
      expect(
        questionCallRecordingConsentSchema.parse({ decision, at }),
      ).toEqual({ decision, at });
      expect(
        questionCallRecordingConsentSchema.safeParse({ decision }).success,
      ).toBe(false);
    },
  );

  it("requires expiry and timestamped lines for a ready recording", () => {
    const recording = {
      state: "ready",
      expiresAt,
      transcript: [{ speaker: "agent", text: "Are dogs allowed?", at }],
    };
    expect(questionCallRecordingSchema.parse(recording)).toEqual(recording);
    expect(
      questionCallRecordingSchema.safeParse({ state: "ready" }).success,
    ).toBe(false);
    expect(
      questionCallRecordingSchema.safeParse({
        ...recording,
        recordingKey: "private-key",
      }).success,
    ).toBe(false);
  });

  it.each(["processing", "unavailable", "expired"])(
    "accepts %s without exposing transcript lines",
    (state) => {
      expect(questionCallRecordingSchema.parse({ state })).toEqual({ state });
      expect(
        questionCallRecordingSchema.safeParse({ state, transcript: [] })
          .success,
      ).toBe(false);
    },
  );

  it("reserves the new recording view for question call transcripts", () => {
    const transcript = [{ speaker: "user", text: "Yes.", at }];
    expect(
      questionCallRecordingSchema.safeParse({
        state: "ready",
        expiresAt,
        transcript,
      }).success,
    ).toBe(false);
  });
});
