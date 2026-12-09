import { expect, it, vi } from "vitest";
import { playbackState, signQuestionPlayback } from "./question-playback";
import { signedRecordingUrl } from "./r2";

vi.mock("./r2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./r2")>()),
  signedRecordingUrl: vi.fn(async () => "signed"),
}));

const callId = "00000000-0000-4000-8000-000000000001";
const at = new Date("2026-12-03T12:00:00Z");
const ready = {
  consent: "granted" as const,
  approved: true,
  readyAt: at,
  endedAt: at,
  expiresAt: new Date(at.getTime() + 180_000),
  deletedAt: null,
};

it("only signs consented and approved recordings after completion", async () => {
  expect(playbackState({ ...ready, readyAt: null }, at.getTime())).toBe(
    "processing",
  );
  expect(playbackState({ ...ready, approved: false }, at.getTime())).toBe(
    "unavailable",
  );
  expect(playbackState({ ...ready, consent: "withdrawn" }, at.getTime())).toBe(
    "unavailable",
  );
  expect(playbackState({ ...ready, deletedAt: at }, at.getTime())).toBe(
    "unavailable",
  );
  expect(playbackState(ready, ready.expiresAt.getTime())).toBe("expired");

  vi.spyOn(Date, "now").mockReturnValue(at.getTime());
  try {
    expect(await signQuestionPlayback(callId, ready)).toEqual({
      url: "signed",
      expiresInSeconds: 180,
    });
    expect(signedRecordingUrl).toHaveBeenCalledWith(
      `recordings/${callId}/operator-question.mp3`,
      180,
    );
  } finally {
    vi.restoreAllMocks();
  }
});
