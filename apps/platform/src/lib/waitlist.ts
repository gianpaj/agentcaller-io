import { createHash, randomBytes } from "node:crypto";
import { Resend } from "resend";
import {
  renderWaitlistConfirmation,
  waitlistConfirmationSubject,
} from "@/emails/waitlist-confirmation";

type WaitlistEmailEnv = {
  RESEND_API_KEY: string;
  WAITLIST_EMAIL_FROM: string;
};

/** The database stores only this hash; the token itself exists in the email. */
export function hashConfirmationToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createConfirmationToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashConfirmationToken(token) };
}

export async function sendWaitlistConfirmation(
  env: WaitlistEmailEnv,
  message: { to: string; confirmUrl: string; siteUrl: string },
) {
  try {
    const { html, text } = await renderWaitlistConfirmation(message);
    const { error } = await new Resend(env.RESEND_API_KEY).emails.send({
      from: env.WAITLIST_EMAIL_FROM,
      to: message.to,
      subject: waitlistConfirmationSubject,
      html,
      text,
    });
    if (!error) return true;
    // Log only the error type: Resend messages can repeat the address.
    console.error("Waitlist confirmation email failed", {
      name: error.name,
      statusCode: error.statusCode,
    });
  } catch (error) {
    console.error("Waitlist confirmation email failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }
  return false;
}

/** Drizzle wraps PostgreSQL errors, and its message repeats query values. */
export function postgresCode(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && "code" in cause ? cause.code : undefined;
}
