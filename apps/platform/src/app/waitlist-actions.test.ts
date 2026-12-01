import { waitlist } from "@agentcaller/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  values: vi.fn(),
  onConflictDoNothing: vi.fn(),
}));

vi.mock("@/lib/database", () => ({
  database: () => ({ insert: mocks.insert }),
}));

import { joinWaitlist } from "./waitlist-actions";

const initial = { error: "", joined: false };

function formWith(email: string | null) {
  const form = new FormData();
  if (email !== null) form.set("email", email);
  return form;
}

describe("joinWaitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.values.mockReturnValue({
      onConflictDoNothing: mocks.onConflictDoNothing,
    });
    mocks.onConflictDoNothing.mockResolvedValue(undefined);
  });

  it("stores a normalized email and ignores repeat signups", async () => {
    await expect(
      joinWaitlist(initial, formWith("  Alex@Example.COM ")),
    ).resolves.toEqual({ error: "", joined: true });

    expect(mocks.insert).toHaveBeenCalledWith(waitlist);
    expect(mocks.values).toHaveBeenCalledWith({ email: "alex@example.com" });
    expect(mocks.onConflictDoNothing).toHaveBeenCalledWith({
      target: waitlist.email,
    });
  });

  it.each([null, "", "not-an-email", `${"a".repeat(250)}@example.com`])(
    "rejects %j before writing",
    async (email) => {
      await expect(joinWaitlist(initial, formWith(email))).resolves.toEqual({
        error: "Enter a valid email address.",
        joined: false,
      });
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );

  it("reports a database failure without logging the email", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cause = Object.assign(new Error("relation does not exist"), {
      code: "42P01",
    });
    mocks.onConflictDoNothing.mockRejectedValue(
      new Error("Failed query: params: alex@example.com", { cause }),
    );

    await expect(
      joinWaitlist(initial, formWith("alex@example.com")),
    ).resolves.toEqual({
      error: "Could not join the waitlist. Try again.",
      joined: false,
    });
    expect(log).toHaveBeenCalledWith("Waitlist signup failed", {
      code: "42P01",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("alex@example.com");
  });
});
