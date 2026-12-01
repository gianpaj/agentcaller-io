import { waitlist } from "@agentcaller/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createConfirmationToken } from "@/lib/waitlist";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
}));

vi.mock("@/lib/database", () => ({
  database: () => ({ update: mocks.update }),
}));

import { confirmWaitlist } from "./actions";

const idle = { status: "idle" as const };

function formWith(token?: string) {
  const form = new FormData();
  if (token !== undefined) form.set("token", token);
  return form;
}

describe("confirmWaitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockReturnValue({ set: mocks.set });
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.where.mockReturnValue({ returning: mocks.returning });
    mocks.returning.mockResolvedValue([{ id: "row-1" }]);
  });

  it("confirms the address and clears its token", async () => {
    const { token } = createConfirmationToken();

    await expect(confirmWaitlist(idle, formWith(token))).resolves.toEqual({
      status: "confirmed",
    });
    expect(mocks.update).toHaveBeenCalledWith(waitlist);
    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({ confirmationTokenHash: null }),
    );
  });

  it("reports a used, expired or unknown token as invalid", async () => {
    mocks.returning.mockResolvedValue([]);

    await expect(
      confirmWaitlist(idle, formWith(createConfirmationToken().token)),
    ).resolves.toEqual({ status: "invalid" });
  });

  it.each([undefined, "", "short", `${"a".repeat(43)}!`])(
    "rejects the malformed token %j without a query",
    async (token) => {
      await expect(confirmWaitlist(idle, formWith(token))).resolves.toEqual({
        status: "invalid",
      });
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it("reports a database failure with only the error code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cause = Object.assign(new Error("connection refused"), {
      code: "08006",
    });
    mocks.returning.mockRejectedValue(new Error("Failed query", { cause }));

    await expect(
      confirmWaitlist(idle, formWith(createConfirmationToken().token)),
    ).resolves.toEqual({ status: "error" });
    expect(log).toHaveBeenCalledWith("Waitlist confirmation failed", {
      code: "08006",
    });
  });
});
