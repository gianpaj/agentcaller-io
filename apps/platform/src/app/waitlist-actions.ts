"use server";

import { waitlist } from "@agentcaller/database";
import { z } from "zod";
import { database } from "@/lib/database";

export type WaitlistState = {
  error: string;
  joined: boolean;
};

const waitlistEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));

export async function joinWaitlist(
  _previous: WaitlistState,
  form: FormData,
): Promise<WaitlistState> {
  const email = waitlistEmail.safeParse(form.get("email"));
  if (!email.success)
    return { error: "Enter a valid email address.", joined: false };

  try {
    // A repeat signup also succeeds, so the form never reveals who has joined.
    await database()
      .insert(waitlist)
      .values({ email: email.data })
      .onConflictDoNothing({ target: waitlist.email });
  } catch (error) {
    // Log only the PostgreSQL code: the wrapped query error carries the email.
    console.error("Waitlist signup failed", { code: postgresCode(error) });
    return {
      error: "Could not join the waitlist. Try again.",
      joined: false,
    };
  }

  return { error: "", joined: true };
}

function postgresCode(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && "code" in cause ? cause.code : undefined;
}
