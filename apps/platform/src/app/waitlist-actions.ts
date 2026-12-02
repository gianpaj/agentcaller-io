"use server";

import { waitlist } from "@agentcaller/database";
import { checkBotId } from "botid/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getAppOrigin } from "@/lib/auth-redirect";
import { database } from "@/lib/database";
import { getWaitlistEmailEnv } from "@/lib/env";
import {
  createConfirmationToken,
  postgresCode,
  sendWaitlistConfirmation,
} from "@/lib/waitlist";

export type WaitlistState = {
  error: string;
  joined: boolean;
};

const waitlistEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));

const joined: WaitlistState = { error: "", joined: true };
const failed: WaitlistState = {
  error: "Could not join the waitlist. Try again.",
  joined: false,
};

export async function joinWaitlist(
  _previous: WaitlistState,
  form: FormData,
): Promise<WaitlistState> {
  // People never see this field; bots that fill every input do.
  if (form.get("ac_check")) return joined;

  const email = waitlistEmail.safeParse(form.get("email"));
  if (!email.success)
    return { error: "Enter a valid email address.", joined: false };

  const emailEnv = getWaitlistEmailEnv();
  if (!emailEnv) {
    console.error("Waitlist confirmation email is not configured");
    return failed;
  }

  // Vercel BotID, after the free checks above and before any write or email.
  // It always reports a human in local development.
  let isBot: boolean;
  try {
    ({ isBot } = await checkBotId());
  } catch (error) {
    // An outage or missing Vercel OIDC token fails closed, not to an error page.
    console.error("Waitlist BotID check failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return failed;
  }
  if (isBot) {
    console.error("Waitlist signup blocked by BotID");
    return failed;
  }

  const { token, tokenHash } = createConfirmationToken();
  let rows: { id: string }[];
  try {
    rows = await database()
      .insert(waitlist)
      .values({
        email: email.data,
        confirmationTokenHash: tokenHash,
        confirmationSentAt: sql`now()`,
      })
      .onConflictDoUpdate({
        target: waitlist.email,
        set: {
          confirmationTokenHash: tokenHash,
          confirmationSentAt: sql`now()`,
        },
        // Skip confirmed addresses and any address emailed in the last day, so
        // nobody can use the form to keep emailing someone else's inbox.
        setWhere: sql`${waitlist.confirmedAt} is null and (${waitlist.confirmationSentAt} is null or ${waitlist.confirmationSentAt} < now() - interval '24 hours')`,
      })
      .returning({ id: waitlist.id });
  } catch (error) {
    console.error("Waitlist signup failed", { code: postgresCode(error) });
    return failed;
  }

  // Skipped addresses get the same message. They return sooner, because no
  // email is rendered or sent, so timing can still hint that one is confirmed.
  const [row] = rows;
  if (!row) return joined;

  const origin = getAppOrigin();
  const confirmUrl = new URL("/waitlist/confirm", origin);
  confirmUrl.searchParams.set("token", token);
  const sent = await sendWaitlistConfirmation(emailEnv, {
    to: email.data,
    confirmUrl: confirmUrl.toString(),
    siteUrl: origin,
  });
  if (sent) return joined;

  // Clearing the send time voids the undelivered token and allows a retry now.
  try {
    await database()
      .update(waitlist)
      .set({ confirmationSentAt: null })
      .where(
        and(
          eq(waitlist.id, row.id),
          eq(waitlist.confirmationTokenHash, tokenHash),
        ),
      );
  } catch (error) {
    console.error("Waitlist send reset failed", { code: postgresCode(error) });
  }
  return {
    error: "Could not send the confirmation email. Try again.",
    joined: false,
  };
}
