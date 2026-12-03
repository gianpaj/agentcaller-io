import type { CreateCallInput } from "@agentcaller/contracts";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  authorizeConnectFunding: vi.fn(),
  createDispatch: vi.fn(),
  deleteRoom: vi.fn(),
}));
vi.mock("./billing-authority", () => ({
  authorizeConnectFunding: mocks.authorizeConnectFunding,
}));
vi.mock("livekit-server-sdk", async (original) => ({
  ...(await original<typeof import("livekit-server-sdk")>()),
  AgentDispatchClient: class {
    createDispatch = mocks.createDispatch;
  },
  RoomServiceClient: class {
    deleteRoom = mocks.deleteRoom;
  },
}));
vi.mock("./env", () => ({
  getLiveKitEnv: () => ({
    LIVEKIT_URL: "wss://offline.example",
    LIVEKIT_API_KEY: "offline",
    LIVEKIT_API_SECRET: "offline",
    LIVEKIT_AGENT_EU: "agentcaller-eu",
    LIVEKIT_AGENT_US: "agentcaller-us",
  }),
}));
import { TwirpError } from "livekit-server-sdk";
import { dispatchCall, dispatchConnectAttempt, stopCall } from "./livekit";
beforeEach(() => {
  mocks.authorizeConnectFunding.mockReset();
  mocks.createDispatch.mockReset();
  mocks.deleteRoom.mockReset();
});

const callId = "9aa068f1-8c0f-40c3-8755-8af1977db0c7";
const clientId = "8d50d270-6998-4a14-9f62-356e5bae76de";
const attemptId = "3319628f-06ef-46a1-b692-780b53b22b6a";

it("includes the call's owner and funding source in a task dispatch", async () => {
  const input: CreateCallInput = {
    destination: "+12025550122",
    destinationCountry: "US",
    language: "en",
    maxDurationSeconds: 60,
    maxAmountUsd: 1,
    task: { type: "information", questions: ["What time do you open?"] },
  };
  await dispatchCall({ id: callId, clientId, fundingSource: "x402" }, input);
  expect(mocks.createDispatch).toHaveBeenCalledOnce();
  const [room, agent, { metadata }] = mocks.createDispatch.mock.calls[0]!;
  expect([room, agent]).toEqual([`call_${callId}`, "agentcaller-us"]);
  expect(JSON.parse(metadata)).toEqual({
    callId,
    clientId,
    fundingSource: "x402",
    input,
    region: "us",
  });
});

it.each(["operator", "stripe_postpaid"])(
  "dispatches an attempt with its owner and authorized %s funding source",
  async (fundingSource) => {
    mocks.authorizeConnectFunding.mockResolvedValue({
      clientId,
      fundingSource,
    });
    await dispatchConnectAttempt(callId, attemptId, "attempt-room");
    expect(mocks.authorizeConnectFunding).toHaveBeenCalledExactlyOnceWith(
      callId,
    );
    expect(mocks.createDispatch).toHaveBeenCalledOnce();
    const [room, agent, { metadata }] = mocks.createDispatch.mock.calls[0]!;
    expect([room, agent]).toEqual(["attempt-room", "agentcaller-eu"]);
    expect(JSON.parse(metadata)).toEqual({
      callId,
      clientId,
      fundingSource,
      attemptId,
      kind: "connect_me",
    });
  },
);

it("skips connect dispatch when funding authorization fails", async () => {
  const error = new Error("Spending authority is unavailable");
  mocks.authorizeConnectFunding.mockRejectedValue(error);
  await expect(
    dispatchConnectAttempt(callId, attemptId, "attempt-room"),
  ).rejects.toBe(error);
  expect(mocks.createDispatch).not.toHaveBeenCalled();
});
it("accepts successful deletion and an explicitly missing room", async () => {
  mocks.deleteRoom
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(
      new TwirpError("Not Found", "room does not exist", 404, "not_found"),
    );
  await expect(stopCall("room")).resolves.toBeUndefined();
  await expect(stopCall("room")).resolves.toBeUndefined();
});
it.each([
  new TwirpError(
    "Unauthorized",
    "private provider detail",
    401,
    "unauthenticated",
  ),
  new TwirpError("Unavailable", "private provider detail", 503, "unavailable"),
  new TwirpError("Not Found", "unexpected endpoint", 404),
  Object.assign(new Error("unverified 404"), {
    status: 404,
    code: "not_found",
  }),
  Object.assign(new Error("network timeout"), { name: "TimeoutError" }),
])(
  "propagates deletion failures that do not confirm room absence: %s",
  async (error) => {
    mocks.deleteRoom.mockRejectedValueOnce(error);
    await expect(stopCall("room")).rejects.toBe(error);
  },
);
