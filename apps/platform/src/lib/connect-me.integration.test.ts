import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { S3Client } from "@aws-sdk/client-s3";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createDatabase,
  calls,
  clientProfiles,
  connectJobs,
  callAttempts,
  callLegs,
  paymentSettlements,
  rateCards,
  operatorQuestionCalls,
} from "@agentcaller/database";
import { eq, sql } from "drizzle-orm";
import { createCallSchema, type ConnectEvent } from "@agentcaller/contracts";
import {
  cancelConnect,
  claimConnectAttempt,
  connectCommand,
} from "./connect-me";
const routeState = vi.hoisted(() => ({ db: null as any, client: null as any }));
vi.mock("./database", () => ({ database: () => routeState.db }));
vi.mock("./auth", async (original) => ({
  ...(await original<typeof import("./auth")>()),
  authenticateApiRequest: async () => routeState.client,
}));
import { POST } from "../app/api/v1/calls/route";
import { DELETE as deleteCall } from "../app/api/v1/calls/[id]/route";
import { POST as postCallEvent } from "../app/api/internal/calls/[id]/event/route";
import { POST as postEgress } from "../app/api/internal/questions/egress/route";
import { authorizeOperatorCall } from "./operator-funding";
import { attemptReserve } from "./connect-policy";
import { grantQuestionDial } from "./operator-question";
import {
  finishQuestionRecording,
  questionRecordingKey,
  recordQuestionConsent,
} from "./question-recording";
import {
  AccessToken,
  EgressClient,
  EgressInfo,
  RoomServiceClient,
} from "livekit-server-sdk";
import { ownedQuestionRecording, playbackState } from "./question-playback";
import { drainQuestionCalls } from "./question-drain";
import { submitCall } from "./submit-call";

// This suite owns a disposable database, never DATABASE_URL or a Supabase project.
const url = process.env.CONNECT_TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
run("connect ledger with PostgreSQL locks", () => {
  if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Use a disposable local PostgreSQL database");
  const { db, client } = createDatabase(url ?? "postgresql://localhost/unused");
  const now = new Date("2026-09-18T10:00:00Z");
  const rate = { connectionFeeMicros: 1000, startedMinuteFeeMicros: 1000 };
  const input = createCallSchema.parse({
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
  let callId: string;
  let clientId: string;
  beforeAll(async () => {
    await client.unsafe(
      "create extension if not exists pgcrypto; create schema if not exists auth; create or replace function auth.uid() returns uuid language sql as 'select null::uuid'; create or replace function auth.jwt() returns jsonb language sql as 'select null::jsonb';",
    );
    for (const migration of [
      "20260710120000_agentcaller_mvp.sql",
      "20260710130000_agentcaller_hardening.sql",
      "20260918190000_connect_me.sql",
      "20260918200000_operator_payment_state.sql",
      "20260918200100_operator_funding.sql",
      "20260924120000_connect_room_cleanup.sql",
      "20261018110000_agent_connections.sql",
      "20261018111000_stripe_event_inbox.sql",
      "20261018120000_stripe_payment_states.sql",
      "20261018120100_stripe_postpaid_billing.sql",
      "20261201130000_connect_me_ireland.sql",
      "20261203120000_operator_question_calls.sql",
      "20261204120000_question_recording_retry.sql",
    ])
      await client.unsafe(
        readFileSync(
          new URL(
            `../../../../supabase/migrations/${migration}`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await client.end();
  });
  beforeEach(async () => {
    routeState.db = db;
    vi.spyOn(Date, "now").mockReturnValue(now.getTime());
    vi.stubEnv("CONNECT_OPERATOR_CALLS_ENABLED", "true");
    vi.stubEnv("CONNECT_OPERATOR_MAX_USD", "10");
    await db.execute(sql`truncate client_profiles, rate_cards cascade`);
    const [client] = await db
      .insert(clientProfiles)
      .values({ name: "Offline test" })
      .returning();
    clientId = client!.id;
    const [call] = await db
      .insert(calls)
      .values({
        clientId,
        idempotencyKey: randomUUID(),
        ...input,
        maxAmountMicros: 10000000,
        rateCardVersion: "test",
      })
      .returning();
    callId = call!.id;
    await db.insert(connectJobs).values({
      callId,
      businessRate: rate,
      callbackRate: rate,
      nextAttemptAt: now,
    });
    await db.insert(paymentSettlements).values({
      callId,
      clientId,
      authorizedMicros: 10000000,
      status: "authorized",
    });
  });
  async function createQuestionCall() {
    const question = "What are your hours?";
    vi.stubEnv("OPERATOR_QUESTION_CALLS_ENABLED", "true");
    vi.stubEnv("OPERATOR_QUESTION_RECORDING_ENABLED", "true");
    vi.stubEnv(
      "OPERATOR_QUESTION_TEST_CASES",
      JSON.stringify([{ destination: input.destination, question }]),
    );
    await db
      .update(clientProfiles)
      .set({ isOperator: true })
      .where(eq(clientProfiles.id, clientId));
    const [created] = await db
      .insert(calls)
      .values({
        clientId,
        operatorAuthorizedBy: clientId,
        fundingSource: "operator",
        paymentState: "not_required",
        idempotencyKey: randomUUID(),
        ...input,
        language: "es",
        maxDurationSeconds: 120,
        task: { type: "information", questions: [question] },
        maxAmountMicros: 1_000_000,
        rateCardVersion: "test",
      })
      .returning();
    const [job] = await db
      .insert(operatorQuestionCalls)
      .values({
        callId: created.id,
        dialExpiresAt: new Date(now.getTime() + 120_000),
      })
      .returning();
    return { created, job };
  }

  function configureQuestionRecording() {
    for (const [name, value] of Object.entries({
      LIVEKIT_URL: "https://offline.invalid",
      LIVEKIT_API_KEY: "test",
      LIVEKIT_API_SECRET: "test",
      LIVEKIT_AGENT_EU: "test",
      LIVEKIT_AGENT_US: "test",
      R2_ACCOUNT_ID: "test",
      R2_ACCESS_KEY_ID: "test",
      R2_SECRET_ACCESS_KEY: "test",
      R2_BUCKET: "test",
    }))
      vi.stubEnv(name, value);
  }

  it("grants one worker permission and keeps audio private until upload and approval", async () => {
    const { created, job } = await createQuestionCall();
    const workers = [randomUUID(), randomUUID()];
    const decisions = await Promise.all(
      workers.map((workerId) =>
        grantQuestionDial(created.id, {
          workerId,
          dialPermitId: job.dialPermitId,
        }),
      ),
    );
    expect(decisions.filter((decision) => decision.granted)).toHaveLength(1);
    expect(
      await ownedQuestionRecording(created.id, randomUUID()),
    ).toBeUndefined();
    const workerId =
      workers[decisions.findIndex((decision) => decision.granted)];
    const consent = { decision: "granted" as const, workerId };
    const start = vi
      .spyOn(EgressClient.prototype, "startEgress")
      .mockImplementation(async () => {
        expect(
          (await ownedQuestionRecording(created.id, clientId)).consent,
        ).toBe("granted");
        return EgressInfo.fromJson({
          egressId: "expected",
          status: "EGRESS_ACTIVE",
        });
      });
    try {
      expect(await recordQuestionConsent(created.id, consent)).toBe(false);
      expect(start).not.toHaveBeenCalled();
      await db
        .update(calls)
        .set({ state: "in_progress" })
        .where(eq(calls.id, created.id));
      configureQuestionRecording();
      expect(await recordQuestionConsent(created.id, consent)).toBe(true);
      expect(await recordQuestionConsent(created.id, consent)).toBe(false);
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      start.mockRestore();
    }
    const finished = EgressInfo.fromJson({
      roomName: `call_${created.id}`,
      status: "EGRESS_COMPLETE",
      egressId: "expected",
      fileResults: [
        { filename: questionRecordingKey(created.id), size: "100" },
      ],
    });
    await finishQuestionRecording(
      created.id,
      EgressInfo.fromJson({
        ...(finished.toJson() as object),
        egressId: "unrelated",
      }),
    );
    expect(
      (await ownedQuestionRecording(created.id, clientId)).readyAt,
    ).toBeNull();
    const body = JSON.stringify({
      event: "egress_ended",
      egressInfo: finished.toJson(),
    });
    const token = new AccessToken("test", "test");
    token.sha256 = createHash("sha256").update(body).digest("base64");
    const signed = await token.toJwt();
    const egressRequest = (payload: string) =>
      new Request("https://offline.invalid/egress", {
        method: "POST",
        headers: { authorization: signed },
        body: payload,
      });
    expect((await postEgress(egressRequest(body + " "))).status).toBe(401);
    expect(
      (await ownedQuestionRecording(created.id, clientId)).readyAt,
    ).toBeNull();
    expect((await postEgress(egressRequest(body))).status).toBe(204);
    expect(
      playbackState(await ownedQuestionRecording(created.id, clientId)),
    ).toBe("processing");
    const params = { params: Promise.resolve({ id: created.id }) };
    const agentSecret = "offline".repeat(5);
    vi.stubEnv("AGENT_CALLBACK_SECRET", agentSecret);
    const complete = (question: unknown) =>
      postCallEvent(
        new Request("https://offline.invalid/event", {
          method: "POST",
          headers: { "x-agentcaller-agent-secret": agentSecret },
          body: JSON.stringify({ type: "call.completed", question }),
        }),
        params,
      );
    const answer = { status: "answered", answer: "Weekdays, 9 to 5" };
    const ownedDelete = () =>
      deleteCall(
        new Request("https://offline.invalid/call", { method: "DELETE" }),
        params,
      );
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue();
    try {
      routeState.client = { id: clientId };
      expect((await ownedDelete()).status).toBe(409);
      expect((await complete({ workerId: randomUUID(), answer })).status).toBe(
        409,
      );
      expect(
        (await complete({ workerId, approveRecording: true })).status,
      ).toBe(422);
      expect(
        (await ownedQuestionRecording(created.id, clientId)).approved,
      ).toBe(false);
      expect(
        (await complete({ workerId, answer, approveRecording: true })).status,
      ).toBe(200);
      expect(
        playbackState(await ownedQuestionRecording(created.id, clientId)),
      ).toBe("ready");
      routeState.client = { id: randomUUID() };
      expect((await ownedDelete()).status).toBe(404);
      expect(send).not.toHaveBeenCalled();
      routeState.client = { id: clientId };
      expect((await ownedDelete()).status).toBe(204);
      expect(send).toHaveBeenCalledTimes(1);
      expect(
        await ownedQuestionRecording(created.id, clientId),
      ).toBeUndefined();
    } finally {
      send.mockRestore();
      routeState.client = null;
    }
  });

  it.each([false, true])(
    "stops a recorder after a start timeout (retry stop: %s)",
    async (retryStop) => {
      const { created, job } = await createQuestionCall();
      configureQuestionRecording();
      const workerId = randomUUID();
      await grantQuestionDial(created.id, {
        workerId,
        dialPermitId: job.dialPermitId,
      });
      await db
        .update(calls)
        .set({ state: "in_progress" })
        .where(eq(calls.id, created.id));
      const recording = EgressInfo.fromJson({
        egressId: "accepted",
        roomName: `call_${created.id}`,
        status: "EGRESS_ACTIVE",
      });
      const start = vi
        .spyOn(EgressClient.prototype, "startEgress")
        .mockRejectedValue(new Error("Start timed out"));
      const list = vi
        .spyOn(EgressClient.prototype, "listEgress")
        .mockResolvedValue([recording]);
      const stop = vi
        .spyOn(EgressClient.prototype, "stopEgress")
        .mockResolvedValue(recording);
      if (retryStop)
        stop.mockRejectedValueOnce(new Error("Recorder stop timed out"));
      const closeRoom = vi
        .spyOn(RoomServiceClient.prototype, "deleteRoom")
        .mockRejectedValue(new Error("Room close timed out"));
      try {
        const grant = recordQuestionConsent(created.id, {
          workerId,
          decision: "granted",
        });
        if (retryStop) {
          await expect(grant).rejects.toThrow("Room close timed out");
          expect(closeRoom).toHaveBeenCalledExactlyOnceWith(recording.roomName);
          expect(
            await recordQuestionConsent(created.id, {
              workerId,
              decision: "withdrawn",
            }),
          ).toBe(false);
        } else {
          await expect(grant).resolves.toBe(false);
          expect(closeRoom).not.toHaveBeenCalled();
        }
        expect(start).toHaveBeenCalledTimes(1);
        expect(list).toHaveBeenCalledTimes(retryStop ? 2 : 1);
        expect(list).toHaveBeenLastCalledWith({
          roomName: recording.roomName,
          active: true,
        });
        expect(stop).toHaveBeenCalledTimes(retryStop ? 2 : 1);
        expect(stop).toHaveBeenLastCalledWith("accepted");
        expect(
          (await ownedQuestionRecording(created.id, clientId)).consent,
        ).toBe("withdrawn");
      } finally {
        start.mockRestore();
        list.mockRestore();
        stop.mockRestore();
        closeRoom.mockRestore();
      }
    },
  );

  it("drains newer recordings after a full batch fails and clears failed Egress", async () => {
    configureQuestionRecording();
    const time = new Date().getTime();
    const readyForDrain = [];
    for (let index = 0; index < 11; index++) {
      const { created } = await createQuestionCall();
      await db
        .update(calls)
        .set({ state: "completed", endedAt: new Date(time - 360_000) })
        .where(eq(calls.id, created.id));
      await db
        .update(operatorQuestionCalls)
        .set({
          consent: "granted",
          recordingApproved: true,
          recordingExpiresAt: new Date(time + 600_000 + index),
          egressId: `egress-${index}`,
        })
        .where(eq(operatorQuestionCalls.callId, created.id));
      readyForDrain.push(created.id);
    }

    const failed = EgressInfo.fromJson({
      egressId: "egress-10",
      roomName: `call_${readyForDrain[10]}`,
      status: "EGRESS_FAILED",
    });
    const list = vi
      .spyOn(EgressClient.prototype, "listEgress")
      .mockImplementation(async (options: unknown) => {
        if (
          options &&
          typeof options === "object" &&
          "egressId" in options &&
          options.egressId === failed.egressId
        )
          return [failed];
        throw new Error("Egress unavailable");
      });
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue();
    try {
      await drainQuestionCalls();
      expect(list).toHaveBeenCalledTimes(10);
      expect(list).not.toHaveBeenCalledWith({ egressId: failed.egressId });
      await drainQuestionCalls();
      expect(list).toHaveBeenCalledTimes(11);
      expect(list).toHaveBeenLastCalledWith({ egressId: failed.egressId });
      expect(send).toHaveBeenCalledTimes(1);
      expect(
        playbackState(
          await ownedQuestionRecording(readyForDrain[10], clientId),
        ),
      ).toBe("unavailable");
    } finally {
      list.mockRestore();
      send.mockRestore();
    }
  });

  async function start(at = now) {
    const attempt = (await claimConnectAttempt(callId, db, at))!;
    const workerId = randomUUID();
    const event = (
      action: ConnectEvent["action"],
      rest: Partial<ConnectEvent> = {},
    ): ConnectEvent => ({
      eventId: randomUUID(),
      workerId,
      attemptId: attempt.id,
      action,
      ...rest,
    });
    expect(await connectCommand(callId, event("claim"), db, at)).toMatchObject({
      allowed: true,
    });
    return {
      attempt,
      event,
      send: (
        action: ConnectEvent["action"],
        rest: Partial<ConnectEvent> = {},
      ) => connectCommand(callId, event(action, rest), db, at),
    };
  }
  it("concurrent ticks create exactly one attempt and reserve once", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () => claimConnectAttempt(callId, db, now)),
    );
    expect(attempts.filter(Boolean)).toHaveLength(1);
    const [job] = await db.select().from(connectJobs);
    expect(job!.attemptCount).toBe(1);
    if (input.task.type !== "connect_me") throw new Error();
    expect(job!.reservedMicros).toBe(attemptReserve(input.task, rate, rate));
  });
  it("duplicate workers and dial events cannot originate another leg", async () => {
    const { attempt, event, send } = await start();
    expect(await send("claim", { workerId: randomUUID() })).toEqual({
      allowed: false,
    });
    const dial = event("dial", { leg: "business" });
    expect(await connectCommand(callId, dial, db, now)).toEqual({
      allowed: true,
    });
    expect(await connectCommand(callId, dial, db, now)).toEqual({
      allowed: true,
    });
    expect(await send("dial", { leg: "business" })).toEqual({ allowed: false });
    expect(
      await db
        .select()
        .from(callLegs)
        .where(eq(callLegs.attemptId, attempt.id)),
    ).toHaveLength(1);
  });
  describe('callingWindow: "now"', () => {
    const at = new Date("2026-09-19T00:00:00+02:00");
    const expiresAt = new Date(at.getTime() + 30 * 60_000);
    beforeEach(async () => {
      const immediate = createCallSchema.parse({
        ...input,
        task: {
          ...input.task,
          callingWindow: "now",
          maxAttempts: 1,
          expiresAt: expiresAt.toISOString(),
        },
      });
      await db
        .update(calls)
        .set({ task: immediate.task })
        .where(eq(calls.id, callId));
      await db
        .update(connectJobs)
        .set({ nextAttemptAt: at })
        .where(eq(connectJobs.callId, callId));
    });
    it("claims and permits a business dial at Saturday midnight", async () => {
      const { attempt, send } = await start(at);
      expect(attempt.ordinal).toBe(1);
      expect(await send("dial", { leg: "business" })).toEqual({
        allowed: true,
      });
      expect(await db.select().from(callLegs)).toMatchObject([
        { attemptId: attempt.id, kind: "business", state: "intent" },
      ]);
      expect((await db.select().from(calls))[0]).toMatchObject({
        state: "dialing",
        endedAt: null,
      });
    });
    it.each(["busy", "no_answer"] as const)(
      "finishes %s without scheduling or claiming a retry",
      async (reason) => {
        const { attempt, send } = await start(at);
        expect(await send("dial", { leg: "business" })).toEqual({
          allowed: true,
        });
        expect(await send("finish", { reason })).toEqual({ allowed: true });
        const [call] = await db.select().from(calls);
        expect(call).toMatchObject({
          state: "failed",
          endedAt: at,
          outcome: { reason: "attempts_exhausted" },
        });
        expect(call!.outcome).not.toHaveProperty("nextAttemptAt");
        expect(
          await claimConnectAttempt(
            callId,
            db,
            new Date(at.getTime() + 300_000),
          ),
        ).toBeNull();
        expect(await send("dial", { leg: "business" })).toEqual({
          allowed: false,
        });
        expect(await db.select().from(callAttempts)).toMatchObject([
          {
            id: attempt.id,
            ordinal: 1,
            state: "terminal",
            reason,
            endedAt: at,
          },
        ]);
        expect((await db.select().from(connectJobs))[0]).toMatchObject({
          attemptCount: 1,
          nextAttemptAt: at,
        });
        expect(await db.select().from(callLegs)).toHaveLength(1);
      },
    );
    it.each([0, 1])(
      "creates no attempt or dial intent %i ms after expiry",
      async (offset) => {
        const expired = new Date(expiresAt.getTime() + offset);
        expect(await claimConnectAttempt(callId, db, expired)).toBeNull();
        expect((await db.select().from(calls))[0]).toMatchObject({
          state: "failed",
          endedAt: expired,
          outcome: { reason: "expired" },
        });
        expect((await db.select().from(connectJobs))[0]).toMatchObject({
          attemptCount: 0,
          reservedMicros: 0,
        });
        expect(await db.select().from(callAttempts)).toHaveLength(0);
        expect(await db.select().from(callLegs)).toHaveLength(0);
      },
    );
    it.each(["claim", "dial"] as const)(
      "denies worker %s at expiry for an existing attempt",
      async (action) => {
        const beforeExpiry = new Date(expiresAt.getTime() - 60_000);
        const attempt = (await claimConnectAttempt(callId, db, beforeExpiry))!;
        const workerId = randomUUID();
        if (action === "dial")
          expect(
            await connectCommand(
              callId,
              {
                eventId: randomUUID(),
                attemptId: attempt.id,
                workerId,
                action: "claim",
              },
              db,
              beforeExpiry,
            ),
          ).toMatchObject({ allowed: true });
        expect(
          await connectCommand(
            callId,
            {
              eventId: randomUUID(),
              attemptId: attempt.id,
              workerId,
              action,
              ...(action === "dial" ? { leg: "business" as const } : {}),
            },
            db,
            expiresAt,
          ),
        ).toEqual({ allowed: false });
        expect(await db.select().from(callLegs)).toHaveLength(0);
      },
    );
    it("accepts leg ended observations at expiry before finish", async () => {
      const beforeExpiry = new Date(expiresAt.getTime() - 60_000);
      const { attempt, event } = await start(beforeExpiry);
      await connectCommand(
        callId,
        event("dial", { leg: "business" }),
        db,
        beforeExpiry,
      );
      await connectCommand(
        callId,
        event("connected", {
          leg: "business",
          at: beforeExpiry.toISOString(),
        }),
        db,
        beforeExpiry,
      );
      expect(
        await connectCommand(
          callId,
          event("ended", { leg: "business", at: expiresAt.toISOString() }),
          db,
          expiresAt,
        ),
      ).toEqual({ allowed: true });
      expect(
        await connectCommand(
          callId,
          event("finish", { reason: "expired" }),
          db,
          expiresAt,
        ),
      ).toEqual({ allowed: true });
      expect(
        await db
          .select()
          .from(callLegs)
          .where(eq(callLegs.attemptId, attempt.id)),
      ).toMatchObject([
        {
          kind: "business",
          state: "ended",
          endedAt: expiresAt,
          measuredMicros: 2000,
        },
      ]);
    });
  });
  it.each(["busy", "no_answer"] as const)(
    "schedules %s as a new immutable attempt",
    async (reason) => {
      const { attempt, send } = await start();
      await send("dial", { leg: "business" });
      await send("finish", { reason });
      expect(
        await claimConnectAttempt(callId, db, new Date(now.getTime() + 299000)),
      ).toBeNull();
      const next = await claimConnectAttempt(
        callId,
        db,
        new Date(now.getTime() + 300000),
      );
      expect(next!.id).not.toBe(attempt.id);
      expect(next!.ordinal).toBe(2);
      const [old] = await db
        .select()
        .from(callAttempts)
        .where(eq(callAttempts.id, attempt.id));
      expect(old!.state).toBe("terminal");
      expect(
        await send("connected", { leg: "business", at: now.toISOString() }),
      ).toEqual({ allowed: false });
      expect(await db.select().from(paymentSettlements)).toHaveLength(1);
    },
  );
  it.each([
    "voicemail",
    "refused",
    "ivr_unresolved",
    "uncertain_answer",
    "dial_unknown",
    "routing_denied",
    "callback_declined",
    "callback_timeout",
  ] as const)("stops %s without a retry", async (reason) => {
    const { send } = await start();
    await send("finish", { reason });
    expect(
      await claimConnectAttempt(callId, db, new Date(now.getTime() + 300000)),
    ).toBeNull();
    const [call] = await db.select().from(calls);
    expect(call!.endedAt).not.toBeNull();
  });
  it("records connected usage for both legs and preserves unknown timing", async () => {
    const { send } = await start();
    await send("dial", { leg: "business" });
    await send("connected", { leg: "business", at: now.toISOString() });
    await send("human");
    await send("dial", { leg: "callback" });
    await send("ended", { leg: "callback", at: now.toISOString() });
    await send("ended", {
      leg: "business",
      at: new Date(now.getTime() + 61000).toISOString(),
    });
    const legs = await db.select().from(callLegs);
    expect(legs.find((l) => l.kind === "business")!.measuredMicros).toBe(3000);
    expect(legs.find((l) => l.kind === "callback")!.measuredMicros).toBeNull();
    expect(
      await send("connected", { leg: "business", at: now.toISOString() }),
    ).toEqual({ allowed: false });
  });
  it("business hangup prevents callback acceptance", async () => {
    const { send } = await start();
    await send("dial", { leg: "business" });
    await send("connected", { leg: "business", at: now.toISOString() });
    await send("human");
    await send("dial", { leg: "callback" });
    await send("connected", { leg: "callback", at: now.toISOString() });
    await send("ended", { leg: "business", at: now.toISOString() });
    expect(await send("accept")).toEqual({ allowed: false });
  });
  it("cancellation defeats late acceptance and replayed dial permission", async () => {
    const { send, event } = await start();
    const dial = event("dial", { leg: "business" });
    await connectCommand(callId, dial, db, now);
    await cancelConnect(callId, clientId, db);
    expect(await connectCommand(callId, dial, db, now)).toEqual({
      allowed: false,
    });
    expect(await send("accept")).toEqual({ allowed: false });
    expect(await send("finish", { reason: "connected" })).toEqual({
      allowed: false,
    });
  });
  it("does not reveal or cancel another tenant's job", async () => {
    await expect(cancelConnect(callId, randomUUID(), db)).rejects.toMatchObject(
      { status: 404 },
    );
    expect((await db.select().from(calls))[0]!.endedAt).toBeNull();
  });
  it("keeps a live heartbeat through expiry and records that finish", async () => {
    const { attempt, event } = await start();
    const at = new Date("2026-09-19T10:00:00Z");
    await db
      .update(callAttempts)
      .set({ heartbeatAt: at })
      .where(eq(callAttempts.id, attempt.id));
    expect(
      await connectCommand(
        callId,
        event("finish", { reason: "duration_limit" }),
        db,
        at,
      ),
    ).toMatchObject({ allowed: true });
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "duration_limit",
    });
  });
  it("expires a heartbeating attempt instead of marking the worker lost", async () => {
    const { attempt } = await start();
    const at = new Date("2026-09-19T10:00:00Z");
    await db
      .update(callAttempts)
      .set({ heartbeatAt: at })
      .where(eq(callAttempts.id, attempt.id));
    expect(await claimConnectAttempt(callId, db, at)).toBeNull();
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "expired",
    });
  });
  it("closes a heartbeating attempt past cleanup as a duration limit", async () => {
    const { attempt } = await start();
    const at = new Date(now.getTime() + 1_000_000);
    await db
      .update(callAttempts)
      .set({ heartbeatAt: at, cleanupUntil: new Date(at.getTime() - 1000) })
      .where(eq(callAttempts.id, attempt.id));
    expect(await claimConnectAttempt(callId, db, at)).toBeNull();
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "duration_limit",
    });
  });
  it("requeues a business dial that misses the calling window", async () => {
    const { attempt, event } = await start();
    const at = new Date("2026-09-18T15:01:00Z");
    await db
      .update(calls)
      .set({
        task: { ...input.task, expiresAt: "2026-09-21T12:00:00.000Z" },
      })
      .where(eq(calls.id, callId));
    await db
      .update(callAttempts)
      .set({ heartbeatAt: at })
      .where(eq(callAttempts.id, attempt.id));
    expect(
      await connectCommand(callId, event("dial", { leg: "business" }), db, at),
    ).toEqual({ allowed: false, defer: "outside_window" });
    expect(
      await connectCommand(
        callId,
        event("finish", { reason: "outside_window" }),
        db,
        at,
      ),
    ).toMatchObject({ allowed: true });
    const [call] = await db.select().from(calls);
    expect(call!.endedAt).toBeNull();
    expect(call!.state).toBe("queued");
    expect(call!.outcome).toMatchObject({
      reason: "outside_window",
      nextAttemptAt: "2026-09-21T07:00:00.000Z",
    });
  });
  it("does not retry busy after the business leg connects", async () => {
    const { send } = await start();
    await send("dial", { leg: "business" });
    await send("connected", { leg: "business", at: now.toISOString() });
    await send("finish", { reason: "busy" });
    const [call] = await db.select().from(calls);
    const [job] = await db.select().from(connectJobs);
    expect(call!.endedAt).not.toBeNull();
    expect(job!.attemptCount).toBe(1);
    expect(job!.nextAttemptAt).toEqual(now);
  });
  it("does not retry no-answer after the callback leg exists", async () => {
    const { send } = await start();
    await send("dial", { leg: "business" });
    await send("connected", { leg: "business", at: now.toISOString() });
    await send("human");
    await send("dial", { leg: "callback" });
    await send("finish", { reason: "no_answer" });
    const [call] = await db.select().from(calls);
    const [job] = await db.select().from(connectJobs);
    expect(call!.endedAt).not.toBeNull();
    expect(job!.attemptCount).toBe(1);
    expect(job!.nextAttemptAt).toEqual(now);
  });
  it("worker loss after dial intent stops, retains unknown cost, never redials", async () => {
    const { send } = await start();
    await send("dial", { leg: "business" });
    await claimConnectAttempt(callId, db, new Date(now.getTime() + 91000));
    const [call] = await db.select().from(calls);
    expect(call!.outcome).toMatchObject({ reason: "worker_lost" });
    expect((await db.select().from(callLegs))[0]!.measuredMicros).toBeNull();
    expect(
      await claimConnectAttempt(callId, db, new Date(now.getTime() + 300000)),
    ).toBeNull();
  });
  it("lost dispatch cannot be claimed after lease expiry", async () => {
    const attempt = (await claimConnectAttempt(callId, db, now))!;
    await claimConnectAttempt(callId, db, new Date(now.getTime() + 91000));
    expect(
      await connectCommand(
        callId,
        {
          attemptId: attempt.id,
          workerId: randomUUID(),
          eventId: randomUUID(),
          action: "claim",
        },
        db,
        now,
      ),
    ).toEqual({ allowed: false });
  });
  it("refuses an attempt that exceeds remaining spend", async () => {
    await db
      .update(calls)
      .set({ maxAmountMicros: 1 })
      .where(eq(calls.id, callId));
    expect(await claimConnectAttempt(callId, db, now)).toBeNull();
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "spend_limit",
    });
  });
  it("expires jobs and enforces six attempts", async () => {
    for (let i = 0; i < 6; i++) {
      const at = new Date(now.getTime() + i * 300000);
      const a = (await claimConnectAttempt(callId, db, at))!;
      const workerId = randomUUID();
      const e = (
        action: ConnectEvent["action"],
        reason?: ConnectEvent["reason"],
      ): ConnectEvent => ({
        action,
        reason,
        attemptId: a.id,
        workerId,
        eventId: randomUUID(),
      });
      await connectCommand(callId, e("claim"), db, at);
      await connectCommand(callId, e("finish", "busy"), db, at);
    }
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "attempts_exhausted",
    });
    expect(
      await claimConnectAttempt(callId, db, new Date("2026-09-20T10:00:00Z")),
    ).toBeNull();
  });
  describe("website submission after stopping a job", () => {
    it.each([
      ["cancelled", "queued", 202],
      ["cancelled", "dispatched", 202],
      ["cancelled", "claimed", 202],
      ["cancelled", "dial intent", 409],
      ["cancelled", "cleaned dial intent", 409],
      ["configuration_error", "claimed", 202],
      ["configuration_error", "dial intent", 409],
      ["configuration_error", "cleaned dial intent", 409],
      ["worker_lost", "dispatched", 202],
      ["worker_lost", "claimed", 202],
      ["worker_lost", "dial intent", 409],
      ["worker_lost", "cleaned dial intent", 409],
    ] as const)("handles %s after %s", async (reason, phase, status) => {
      const [admin] = await db
        .update(clientProfiles)
        .set({ isOperator: true })
        .where(eq(clientProfiles.id, clientId))
        .returning();
      await db.insert(rateCards).values({
        version: randomUUID(),
        country: "ES",
        active: true,
        ...rate,
      });
      let fail: (() => Promise<unknown>) | undefined;
      if (phase === "dispatched") {
        await claimConnectAttempt(callId, db, now);
      } else if (phase !== "queued") {
        const { send } = await start();
        fail = () => send("finish", { reason: "configuration_error" });
        if (phase !== "claimed") {
          expect(await send("dial", { leg: "business" })).toEqual({
            allowed: true,
          });
        }
      }
      if (reason === "cancelled") await cancelConnect(callId, clientId, db);
      else if (reason === "worker_lost")
        await claimConnectAttempt(callId, db, new Date(now.getTime() + 91_000));
      else expect(await fail!()).toEqual({ allowed: true });
      if (phase === "cleaned dial intent") {
        await db
          .update(callAttempts)
          .set({ roomsCleanedAt: now })
          .where(eq(callAttempts.callId, callId));
      }
      const response = await submitCall(
        new Request("https://offline.invalid/api/v1/calls", {
          method: "POST",
          headers: {
            "idempotency-key": randomUUID(),
            "x-agentcaller-funding": "operator",
          },
          body: JSON.stringify(input),
        }),
        admin!,
        {},
      );
      expect(response.status).toBe(status);
      expect(await db.select().from(calls)).toHaveLength(
        status === 202 ? 2 : 1,
      );
      const [original] = await db
        .select()
        .from(calls)
        .where(eq(calls.id, callId));
      expect(original).toMatchObject({
        state: reason === "cancelled" ? "cancelled" : "failed",
        outcome: { reason },
      });
      expect(original!.endedAt).not.toBeNull();
    });
  });
  it("accepts concurrent operator submissions once without a payment receipt", async () => {
    const [admin] = await db
      .update(clientProfiles)
      .set({ isOperator: true })
      .where(eq(clientProfiles.id, clientId))
      .returning();
    routeState.client = admin;
    await db
      .insert(rateCards)
      .values({ version: randomUUID(), country: "ES", active: true, ...rate });
    const key = randomUUID();
    const submit = () =>
      POST(
        new Request("https://offline.invalid/api/v1/calls", {
          method: "POST",
          headers: {
            "idempotency-key": key,
            "x-agentcaller-funding": "operator",
          },
          body: JSON.stringify(input),
        }),
      );
    const responses = await Promise.all([submit(), submit()]);
    expect(responses.map((r) => r.status)).toEqual([202, 202]);
    const results = await Promise.all(responses.map((r) => r.json()));
    expect(results[0].data.id).toBe(results[1].data.id);
    const accepted = results[0].data;
    expect(accepted).toMatchObject({
      fundingSource: "operator",
      paymentState: "not_required",
      operatorAuthorizedBy: clientId,
    });
    expect(
      await db
        .select()
        .from(paymentSettlements)
        .where(eq(paymentSettlements.callId, accepted.id)),
    ).toHaveLength(0);
    await expect(authorizeOperatorCall(accepted.id)).resolves.toBeUndefined();
    await db
      .update(connectJobs)
      .set({ nextAttemptAt: now })
      .where(eq(connectJobs.callId, accepted.id));
    expect(await claimConnectAttempt(accepted.id, db, now)).not.toBeNull();
    await db
      .update(clientProfiles)
      .set({ isOperator: false })
      .where(eq(clientProfiles.id, clientId));
    await expect(authorizeOperatorCall(accepted.id)).rejects.toMatchObject({
      status: 403,
    });
  });
  it("rejects a cap that cannot fund every attempt", async () => {
    const [admin] = await db
      .update(clientProfiles)
      .set({ isOperator: true })
      .where(eq(clientProfiles.id, clientId))
      .returning();
    routeState.client = admin;
    await db
      .insert(rateCards)
      .values({ version: randomUUID(), country: "ES", active: true, ...rate });
    const response = await POST(
      new Request("https://offline.invalid/api/v1/calls", {
        method: "POST",
        headers: {
          "idempotency-key": randomUUID(),
          "x-agentcaller-funding": "operator",
        },
        body: JSON.stringify({ ...input, maxAmountUsd: 0.01 }),
      }),
    );
    expect(response.status).toBe(422);
    expect(await db.select().from(calls)).toHaveLength(1);
  });
  it("requires an Irish rate and reserves the Spanish callback separately", async () => {
    const [admin] = await db
      .update(clientProfiles)
      .set({ isOperator: true })
      .where(eq(clientProfiles.id, clientId))
      .returning();
    const irishCall = createCallSchema.parse({
      ...input,
      destination: "+35312345678",
      destinationCountry: "IE",
      language: "en",
      task: {
        ...input.task,
        callbackLanguage: "es",
        callingWindow: {
          timezone: "Europe/Dublin",
          weekdays: [5],
          start: "12:00",
          end: "17:00",
        },
        maxAttempts: 1,
      },
    });
    const key = randomUUID();
    const submit = () =>
      submitCall(
        new Request("https://offline.invalid/calls", {
          method: "POST",
          headers: {
            "idempotency-key": key,
            "x-agentcaller-funding": "operator",
          },
          body: JSON.stringify(irishCall),
        }),
        admin!,
      );
    await db
      .insert(rateCards)
      .values({ version: "test-es", country: "ES", active: true, ...rate });
    expect((await submit()).status).toBe(503);
    const irishRate = { ...rate, startedMinuteFeeMicros: 2000 };
    await db.insert(rateCards).values({
      version: "test-ie",
      country: "IE",
      active: true,
      ...irishRate,
    });
    const response = await submit();
    expect(response.status).toBe(202);
    const created = (await response.json()).data;
    expect(created).toMatchObject({
      destinationCountry: "IE",
      language: "en",
      rateCardVersion: "test-ie",
    });
    const [job] = await db
      .select()
      .from(connectJobs)
      .where(eq(connectJobs.callId, created.id));
    expect(job).toMatchObject({ businessRate: irishRate, callbackRate: rate });
    await db
      .update(connectJobs)
      .set({ nextAttemptAt: now })
      .where(eq(connectJobs.callId, created.id));
    expect(await claimConnectAttempt(created.id, db, now)).toBeNull();
    expect(
      await claimConnectAttempt(
        created.id,
        db,
        new Date("2026-09-18T11:00:00Z"),
      ),
    ).not.toBeNull();
  });
  it("cannot dispatch an x402 job through the operator permission path", async () => {
    await expect(authorizeOperatorCall(callId)).rejects.toMatchObject({
      status: 403,
    });
  });
  it("reconciles worker loss even when new operator dispatch is disabled", async () => {
    await start();
    await claimConnectAttempt(
      callId,
      db,
      new Date(now.getTime() + 91000),
      false,
    );
    expect((await db.select().from(calls))[0]!.outcome).toMatchObject({
      reason: "worker_lost",
    });
  });
});
