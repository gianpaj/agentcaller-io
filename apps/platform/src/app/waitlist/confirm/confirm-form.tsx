"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { type ConfirmState, confirmWaitlist } from "./actions";

export function ConfirmForm({ token }: { token: string }) {
  const initial: ConfirmState = { status: token ? "idle" : "invalid" };
  const [state, action, pending] = useActionState(
    confirmWaitlist,
    initial,
    `/waitlist/confirm?token=${encodeURIComponent(token)}`,
  );
  const resultRef = useRef<HTMLDivElement>(null);
  const done = state.status === "confirmed" || state.status === "invalid";

  // The result replaces the focused button, so move focus to it.
  useEffect(() => {
    if (done) resultRef.current?.focus();
  }, [done]);

  if (done)
    return (
      <div
        ref={resultRef}
        tabIndex={-1}
        role="status"
        className="space-y-2 focus:outline-none"
      >
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight sm:text-3xl">
          {state.status === "confirmed"
            ? "You’re on the list"
            : "This link isn’t valid"}
        </h1>
        <p className="text-base leading-relaxed text-(--muted)">
          {state.status === "confirmed"
            ? "We’ll email you when early API access opens."
            : "If you already confirmed, you’re on the list. Otherwise, use the link in your most recent email, or sign up again on the home page."}
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 hover:text-(--signal)"
        >
          Go to AgentCaller
        </Link>
      </div>
    );

  return (
    <form action={action} className="grid gap-5">
      <header className="space-y-2">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight sm:text-3xl">
          Confirm your email
        </h1>
        <p className="text-base leading-relaxed text-(--muted)">
          Confirm this address to join the AgentCaller waitlist.
        </p>
      </header>
      <input type="hidden" name="token" value={token} />
      {state.status === "error" && (
        <p
          role="alert"
          className="rounded-md border border-(--ember) p-4 text-sm leading-relaxed text-(--ember)"
        >
          Could not confirm your email. Try again.
        </p>
      )}
      <button
        className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-md bg-(--signal) px-4 py-3 text-base font-semibold text-(--void) hover:bg-(--ink) disabled:cursor-wait disabled:opacity-60"
        disabled={pending}
      >
        {pending ? "Confirming…" : "Confirm email"}
      </button>
    </form>
  );
}
