import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ send: vi.fn(), apiKey: vi.fn() }));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
    constructor(apiKey: string) {
      mocks.apiKey(apiKey);
    }
  },
}));

import {
  createConfirmationToken,
  hashConfirmationToken,
  sendWaitlistConfirmation,
} from "./waitlist";

const env = {
  RESEND_API_KEY: "re_test",
  WAITLIST_EMAIL_FROM: "AgentCaller <hello@agentcaller.example>",
};
const message = {
  to: "alex@example.com",
  confirmUrl: "https://agentcaller.example/waitlist/confirm?token=abc",
  siteUrl: "https://agentcaller.example",
};

describe("createConfirmationToken", () => {
  it("returns a 256-bit URL-safe token and its SHA-256 hash", () => {
    const { token, tokenHash } = createConfirmationToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toBe(hashConfirmationToken(token));
    expect(createConfirmationToken().token).not.toBe(token);
  });
});

describe("sendWaitlistConfirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.send.mockResolvedValue({ data: { id: "email-1" }, error: null });
  });

  it("sends the rendered email from the configured sender", async () => {
    await expect(sendWaitlistConfirmation(env, message)).resolves.toBe(true);

    expect(mocks.apiKey).toHaveBeenCalledWith("re_test");
    expect(mocks.send).toHaveBeenCalledWith({
      from: "AgentCaller <hello@agentcaller.example>",
      to: "alex@example.com",
      subject: "Confirm your email for the AgentCaller waitlist",
      html: expect.stringContaining(message.confirmUrl) as string,
      text: expect.stringContaining(message.confirmUrl) as string,
    });
  });

  it.each([
    [
      "an API refusal",
      () =>
        mocks.send.mockResolvedValue({
          data: null,
          error: {
            name: "validation_error",
            statusCode: 422,
            message: "Invalid `to`: alex@example.com",
          },
        }),
    ],
    [
      "a network error",
      () => mocks.send.mockRejectedValue(new TypeError("fetch failed")),
    ],
  ])("returns false on %s without logging the address", async (_, fail) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fail();

    await expect(sendWaitlistConfirmation(env, message)).resolves.toBe(false);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain("alex@example.com");
  });
});
