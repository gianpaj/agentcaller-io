import { waitlist } from "@agentcaller/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashConfirmationToken } from "@/lib/waitlist";

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  values: vi.fn(),
  onConflictDoUpdate: vi.fn(),
  returning: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  emailEnv: vi.fn(),
  send: vi.fn(),
  checkBotId: vi.fn(),
}));

vi.mock("@/lib/database", () => ({
  database: () => ({ insert: mocks.insert, update: mocks.update }),
}));
vi.mock("@/lib/env", () => ({ getWaitlistEmailEnv: mocks.emailEnv }));
vi.mock("botid/server", () => ({ checkBotId: mocks.checkBotId }));
vi.mock("@/lib/auth-redirect", () => ({
  getAppOrigin: () => "https://agentcaller.example",
}));
vi.mock("@/lib/waitlist", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/waitlist")>()),
  sendWaitlistConfirmation: mocks.send,
}));

import { joinWaitlist } from "./waitlist-actions";

const initial = { error: "", joined: false };
const emailEnv = {
  RESEND_API_KEY: "re_test",
  WAITLIST_EMAIL_FROM: "AgentCaller <hello@agentcaller.example>",
};

function formWith(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

function sentToken() {
  const [, message] = mocks.send.mock.calls[0] as [
    unknown,
    { confirmUrl: string },
  ];
  return new URL(message.confirmUrl).searchParams.get("token") ?? "";
}

describe("joinWaitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.values.mockReturnValue({
      onConflictDoUpdate: mocks.onConflictDoUpdate,
    });
    mocks.onConflictDoUpdate.mockReturnValue({ returning: mocks.returning });
    mocks.returning.mockResolvedValue([{ id: "row-1" }]);
    mocks.update.mockReturnValue({ set: mocks.set });
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.where.mockResolvedValue(undefined);
    mocks.emailEnv.mockReturnValue(emailEnv);
    mocks.send.mockResolvedValue(true);
    mocks.checkBotId.mockResolvedValue({ isBot: false });
  });

  it("stores a token hash and emails the token to the normalized address", async () => {
    await expect(
      joinWaitlist(initial, formWith({ email: "  Alex@Example.COM " })),
    ).resolves.toEqual({ error: "", joined: true });

    expect(mocks.insert).toHaveBeenCalledWith(waitlist);
    const [stored] = mocks.values.mock.calls[0] as [
      { email: string; confirmationTokenHash: string },
    ];
    expect(stored.email).toBe("alex@example.com");
    expect(mocks.send).toHaveBeenCalledWith(emailEnv, {
      to: "alex@example.com",
      confirmUrl: expect.stringMatching(
        /^https:\/\/agentcaller\.example\/waitlist\/confirm\?token=[\w-]{43}$/,
      ) as string,
      siteUrl: "https://agentcaller.example",
    });
    const token = sentToken();
    expect(stored.confirmationTokenHash).toBe(hashConfirmationToken(token));
    expect(JSON.stringify(mocks.values.mock.calls)).not.toContain(token);
  });

  it("sends nothing to a confirmed or recently emailed address", async () => {
    mocks.returning.mockResolvedValue([]);

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({ error: "", joined: true });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("ignores a filled decoy field", async () => {
    await expect(
      joinWaitlist(
        initial,
        formWith({ email: "alex@example.com", ac_check: "x" }),
      ),
    ).resolves.toEqual({ error: "", joined: true });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("blocks a bot before writing or emailing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.checkBotId.mockResolvedValue({ isBot: true });

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({
      error: "Could not join the waitlist. Try again.",
      joined: false,
    });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("fails closed when the BotID check errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.checkBotId.mockRejectedValue(new Error("Must be deployed on Vercel"));

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({
      error: "Could not join the waitlist. Try again.",
      joined: false,
    });
    expect(log).toHaveBeenCalledWith("Waitlist BotID check failed", {
      name: "Error",
    });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("skips the bot check for a filled decoy field", async () => {
    await joinWaitlist(
      initial,
      formWith({ email: "alex@example.com", ac_check: "x" }),
    );
    expect(mocks.checkBotId).not.toHaveBeenCalled();
  });

  it.each(["", "not-an-email", `${"a".repeat(250)}@example.com`])(
    "rejects %j before writing",
    async (email) => {
      await expect(joinWaitlist(initial, formWith({ email }))).resolves.toEqual(
        { error: "Enter a valid email address.", joined: false },
      );
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );

  it("writes nothing when email sending is not configured", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.emailEnv.mockReturnValue(undefined);

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({
      error: "Could not join the waitlist. Try again.",
      joined: false,
    });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("voids the token when the email is not sent", async () => {
    mocks.send.mockResolvedValue(false);

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({
      error: "Could not send the confirmation email. Try again.",
      joined: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(waitlist);
    expect(mocks.set).toHaveBeenCalledWith({ confirmationSentAt: null });
    expect(mocks.where).toHaveBeenCalledOnce();
  });

  it("reports a database failure without logging the email", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cause = Object.assign(new Error("relation does not exist"), {
      code: "42P01",
    });
    mocks.returning.mockRejectedValue(
      new Error("Failed query: params: alex@example.com", { cause }),
    );

    await expect(
      joinWaitlist(initial, formWith({ email: "alex@example.com" })),
    ).resolves.toEqual({
      error: "Could not join the waitlist. Try again.",
      joined: false,
    });
    expect(log).toHaveBeenCalledWith("Waitlist signup failed", {
      code: "42P01",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("alex@example.com");
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
