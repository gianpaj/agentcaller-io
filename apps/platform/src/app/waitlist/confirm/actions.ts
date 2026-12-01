"use server";

import { waitlist } from "@agentcaller/database";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { database } from "@/lib/database";
import { hashConfirmationToken, postgresCode } from "@/lib/waitlist";

export type ConfirmState = {
  status: "idle" | "confirmed" | "invalid" | "error";
};

const confirmationToken = /^[\w-]{43}$/;

export async function confirmWaitlist(
  _previous: ConfirmState,
  form: FormData,
): Promise<ConfirmState> {
  const token = form.get("token");
  if (typeof token !== "string" || !confirmationToken.test(token))
    return { status: "invalid" };

  try {
    // One statement, so a token confirms at most once.
    const rows = await database()
      .update(waitlist)
      .set({ confirmedAt: sql`now()`, confirmationTokenHash: null })
      .where(
        and(
          eq(waitlist.confirmationTokenHash, hashConfirmationToken(token)),
          isNull(waitlist.confirmedAt),
          gt(waitlist.confirmationSentAt, sql`now() - interval '7 days'`),
        ),
      )
      .returning({ id: waitlist.id });
    return { status: rows.length > 0 ? "confirmed" : "invalid" };
  } catch (error) {
    console.error("Waitlist confirmation failed", {
      code: postgresCode(error),
    });
    return { status: "error" };
  }
}
