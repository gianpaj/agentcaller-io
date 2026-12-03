import { beforeEach, expect, it, vi } from "vitest";
import { POST as reportEvent } from "@/app/api/internal/calls/[id]/event/route";
import { GET as getTranscript } from "@/app/api/v1/calls/[id]/transcript/route";

const db = vi.hoisted(() => ({
  limit: vi.fn(),
  set: vi.fn(),
  values: vi.fn(),
  callbackSecret: "test-callback-secret",
}));

vi.mock("@/lib/database", () => ({
  database: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: db.limit }) }) }),
    update: () => ({ set: db.set }),
    insert: () => ({ values: db.values }),
  }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  authenticateApiRequest: async () => ({ id: "client-id" }),
}));
vi.mock("@/lib/env", () => ({
  getAgentCallbackEnv: () => ({ AGENT_CALLBACK_SECRET: db.callbackSecret }),
}));
vi.mock("@/lib/settlement", () => ({
  settleCallOnce: vi.fn(),
  usageFromReport: vi.fn(),
}));
vi.mock("@/lib/webhooks", () => ({ queueWebhook: vi.fn() }));

const callId = "00000000-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ id: callId }) };
const savedTranscript = [
  { speaker: "agent", text: "Hello.", at: "2026-12-01T10:00:00.000Z" },
];

beforeEach(() => vi.resetAllMocks());

it("ignores transcripts submitted by older voice workers", async () => {
  const call = {
    id: callId,
    task: { type: "information" },
    state: "in_progress",
    transcript: savedTranscript,
  };
  db.limit.mockResolvedValue([call]);
  db.set.mockImplementation((update: object) => ({
    where: () => ({ returning: async () => [{ ...call, ...update }] }),
  }));
  const response = await reportEvent(
    new Request("https://offline.invalid", {
      method: "POST",
      headers: { "x-agentcaller-agent-secret": db.callbackSecret },
      body: JSON.stringify({
        type: "call.completed",
        transcript: [
          { speaker: "user", text: "Do not store.", at: "2026-12-02" },
        ],
      }),
    }),
    context,
  );
  expect(response.status).toBe(200);
  expect(db.set.mock.calls[0][0]).not.toHaveProperty("transcript");
  expect(db.values.mock.calls[0][0].payload).not.toHaveProperty("transcript");
  expect(await response.json()).toMatchObject({
    data: { state: "completed", transcript: savedTranscript },
  });
});

it("serves a saved transcript and returns 404 for a call without one", async () => {
  const request = new Request("https://offline.invalid");
  db.limit.mockResolvedValueOnce([{ transcript: savedTranscript }]);
  const saved = await getTranscript(request, context);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ data: savedTranscript });

  db.limit.mockResolvedValueOnce([{ transcript: null }]);
  const unavailable = await getTranscript(request, context);
  expect(unavailable.status).toBe(404);
});
