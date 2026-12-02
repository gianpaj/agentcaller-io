import { readFileSync } from "node:fs";
import { createDatabase } from "@agentcaller/database";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const state = vi.hoisted(() => ({
  db: null as unknown,
  send: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ database: () => state.db }));
vi.mock("@/lib/env", () => ({
  getWaitlistEmailEnv: () => ({
    RESEND_API_KEY: "re_test",
    WAITLIST_EMAIL_FROM: "AgentCaller <hello@agentcaller.example>",
  }),
}));
vi.mock("botid/server", () => ({
  checkBotId: async () => ({ isBot: false }),
}));
vi.mock("@/lib/auth-redirect", () => ({
  getAppOrigin: () => "https://agentcaller.example",
}));
vi.mock("@/lib/waitlist", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/waitlist")>()),
  sendWaitlistConfirmation: state.send,
}));

import { joinWaitlist } from "../app/waitlist-actions";
import { confirmWaitlist } from "../app/waitlist/confirm/actions";

// This suite owns a disposable database, never DATABASE_URL or a Supabase project.
const url = process.env.WAITLIST_TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
run("waitlist confirmation with PostgreSQL", () => {
  if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Use a disposable local PostgreSQL database");
  const { db, client } = createDatabase(url ?? "postgresql://localhost/unused");
  state.db = db;
  const email = "sam@example.com";

  function form(fields: Record<string, string>) {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  }
  const signUp = () =>
    joinWaitlist({ error: "", joined: false }, form({ email }));
  const confirm = (token: string) =>
    confirmWaitlist({ status: "idle" }, form({ token }));
  function lastToken() {
    const [, message] = state.send.mock.calls.at(-1) as [
      unknown,
      { confirmUrl: string },
    ];
    return new URL(message.confirmUrl).searchParams.get("token") ?? "";
  }
  async function ageLastSend(interval: string) {
    await client.unsafe(
      `update waitlist set confirmation_sent_at = confirmation_sent_at - interval '${interval}' where email = $1`,
      [email],
    );
  }

  beforeAll(async () => {
    for (const migration of [
      "20261130120000_waitlist.sql",
      "20261201120000_waitlist_confirmation.sql",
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
  beforeEach(async () => {
    state.send.mockReset();
    state.send.mockResolvedValue(true);
    await client.unsafe("truncate waitlist");
  });
  afterAll(async () => {
    await client.end();
  });

  it("emails an unconfirmed address at most once a day", async () => {
    await signUp();
    await signUp();
    await ageLastSend("23 hours");
    await signUp();
    expect(state.send).toHaveBeenCalledOnce();
    const first = lastToken();

    await ageLastSend("2 hours");
    await signUp();
    expect(state.send).toHaveBeenCalledTimes(2);
    await expect(confirm(first)).resolves.toEqual({ status: "invalid" });
    await expect(confirm(lastToken())).resolves.toEqual({
      status: "confirmed",
    });
  });

  it("confirms once and clears the token", async () => {
    await signUp();
    const token = lastToken();

    await expect(confirm(token)).resolves.toEqual({ status: "confirmed" });
    await expect(confirm(token)).resolves.toEqual({ status: "invalid" });
    const [row] = await client.unsafe(
      "select confirmed_at, confirmation_token_hash from waitlist where email = $1",
      [email],
    );
    expect(row?.confirmed_at).not.toBeNull();
    expect(row?.confirmation_token_hash).toBeNull();
  });

  it("never emails a confirmed address again", async () => {
    await signUp();
    await confirm(lastToken());
    await ageLastSend("30 days");

    await signUp();
    expect(state.send).toHaveBeenCalledOnce();
  });

  it("rejects a token older than 7 days", async () => {
    await signUp();
    await ageLastSend("7 days 1 minute");

    await expect(confirm(lastToken())).resolves.toEqual({ status: "invalid" });
  });

  it("voids the token when the email fails and allows a retry", async () => {
    state.send.mockResolvedValueOnce(false);
    await expect(signUp()).resolves.toMatchObject({ joined: false });
    const undelivered = lastToken();

    await expect(confirm(undelivered)).resolves.toEqual({ status: "invalid" });
    await expect(signUp()).resolves.toEqual({ error: "", joined: true });
    expect(state.send).toHaveBeenCalledTimes(2);
    await expect(confirm(lastToken())).resolves.toEqual({
      status: "confirmed",
    });
  });

  it("keeps confirmed rows free of tokens", async () => {
    await signUp();
    await confirm(lastToken());

    await expect(
      client.unsafe(
        "update waitlist set confirmation_token_hash = 'x' where email = $1",
        [email],
      ),
    ).rejects.toThrow(/waitlist_confirmed_token_check/);
  });
});
