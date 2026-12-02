"use client";

import { Check } from "lucide-react";
import { useActionState, useEffect, useRef } from "react";
import { joinWaitlist } from "./waitlist-actions";

export function WaitlistForm() {
  const [state, action, pending] = useActionState(
    joinWaitlist,
    { error: "", joined: false },
    "/",
  );
  const joinedRef = useRef<HTMLParagraphElement>(null);

  // The confirmation replaces the focused button, so move focus to it and let
  // screen readers announce it.
  useEffect(() => {
    if (state.joined) joinedRef.current?.focus();
  }, [state.joined]);

  if (state.joined)
    return (
      <p
        ref={joinedRef}
        tabIndex={-1}
        role="status"
        className="mt-8 flex items-center gap-2 text-base text-(--signal) focus:outline-none"
      >
        <Check size={18} aria-hidden="true" />
        Check your inbox to confirm your email.
      </p>
    );

  return (
    <form action={action} className="mt-8 max-w-md">
      {/* A decoy for bots. People never see it or reach it with the keyboard. */}
      <div aria-hidden="true" className="absolute -left-[9999px]">
        <input name="ac_check" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="flex gap-3 max-[480px]:flex-col">
        <label htmlFor="waitlist-email" className="sr-only">
          Email
        </label>
        <input
          id="waitlist-email"
          className="min-h-12 min-w-0 flex-1 rounded-md border border-(--muted) bg-(--void) px-3 py-3 text-base text-(--ink) caret-(--signal) placeholder:text-(--muted)"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@domain.com"
          required
          maxLength={254}
        />
        <button
          className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-md bg-(--signal) px-4.5 py-3 text-[0.9375rem] font-semibold text-(--void) hover:bg-(--ink) disabled:cursor-wait disabled:opacity-60"
          disabled={pending}
        >
          {pending ? "Joining…" : "Join waitlist"}
        </button>
      </div>
      {state.error ? (
        <p role="alert" className="mt-3 text-sm text-(--ember)">
          {state.error}
        </p>
      ) : (
        <p className="mt-3 text-sm text-(--muted)">
          No spam. Early API access.
        </p>
      )}
    </form>
  );
}
