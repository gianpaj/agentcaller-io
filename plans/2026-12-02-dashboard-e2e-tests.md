# Dashboard end-to-end tests

Status: proposed. Not started.

## Problem

Nothing drives the signed-in portal (`/app`) in a real browser. Vitest renders
components and calls actions directly, but it cannot catch regressions that
only show up in the router, such as a server action that forgets
`revalidatePath` while the 30 s client cache serves the old page. Review found
exactly that bug in `stopCollection`. The planned
[instant navigation work](2026-12-02-portal-instant-navigation.md) rewrites
auth and data loading on every portal page and needs a safety net first.

## Outcome

`pnpm --filter @agentcaller/platform test:e2e` starts a production build,
signs in a seeded user and drives every portal tab in Chromium at mobile and
desktop widths. CI runs it on every pull request. It needs no provider
accounts, never dials and never charges.

## Shared runtime with the Stripe plan

[Automated Stripe journey with mocked providers](2026-10-24-stripe-mocked-e2e.md)
plans an owned PostgreSQL container, a migration bootstrap, a loopback
Supabase-compatible issuer and Playwright. This plan builds the identity and
database slice of that runtime first. The Stripe plan's later phases reuse it
instead of building their own.

| Piece       | This plan builds                                                                      | Stripe plan adds later                        |
| ----------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| PostgreSQL  | Owned PostgreSQL 17 container, random loopback port, all migrations, cleanup          | Billing and connect fixtures                  |
| Identity    | Fake issuer for password sign-in: `token?grant_type=password`, `user`, JWKS, `logout` | GitHub OAuth, agent tokens, consent endpoints |
| App         | `next build` and `next start` through Playwright's `webServer`                        | Fake Stripe and LiveKit boundaries            |
| Test runner | `@playwright/test` and `@next/playwright` in `apps/platform`, Chromium only           | Journey coordinator and failure scenarios     |

Reuse the container helpers in `scripts/test-billing-db.mjs` and
`scripts/test-connect-db.mjs`, and the SQL shims in
`apps/platform/src/lib/billing.integration.test.ts`.

The fake issuer signs ES256 tokens with a test key, so `getClaims()` verifies
them locally against its JWKS as in production. Keep every application auth
check enabled. Add no test-only bypass to application code.

## Tests

Seed one user with an enabled client profile, one with a disabled profile and
a few calls in terminal states.

1. **Sign-in.** Unauthenticated `/app` redirects to `/login`. Password sign-in
   lands on `/app`. A disabled profile sees "Access pending".
2. **Navigation.** Each bottom-navigation tab renders its heading and sets
   `aria-current`. The browser back button returns to the previous tab.
3. **Settings.** Saving controls persists across a reload and a tab switch.
4. **New call.** Invalid input shows field errors. A blocked redial shows
   "Redial unavailable". No test submits a valid call (see Open questions).
5. **Billing.** Withdrawing collection consent, switching to Settings and back
   within 30 s shows the withdrawn state. This covers the `stopCollection`
   regression.
6. **Sign-out.** After sign-out, going back in the browser shows the login
   page, not a cached portal page.
7. **Navigation performance guards.**
   - Clicking a tab shows the loading skeleton before the server responds.
   - Revisiting a tab within 30 s makes no request with `_rsc`.
   - Hovering a tab starts one prefetch request for that tab only.
   - After hovering two tabs, navigating, waiting more than 30 s and
     navigating again, neither earlier tab is prefetched in full again.

   After the instant navigation plan lands, replace the skeleton check with
   `instant()` assertions.

## CI

- Add an `e2e` job to `.github/workflows/ci.yml`, separate from the unit
  tests. Cache the Playwright Chromium download.
- On failure, upload screenshots only. Playwright traces and HAR files contain
  cookies and auth headers, so disable them in CI.
- Keep the suite under 3 minutes so it can block merges.

## Phases

1. **Runtime.** Container, migrations, fake issuer and `webServer` config. One
   test signs in and sees `/app`.
2. **Portal tests.** Tests 1–6 at mobile (390 px) and desktop widths.
3. **Performance guards and CI.** Test 7 and the CI job.

## Acceptance

- The suite passes locally and in CI from a clean checkout, with no `.env`
  file and no network access beyond `localhost`.
- Reverting the `revalidatePath` call in `stopCollection` makes test 5 fail.
- Removing `app/app/loading.tsx` makes the skeleton guard fail.

## Open questions

- What does a valid portal call submission do with no LiveKit or telephony
  configured? `startCall` goes through `submitCall` with operator funding.
  Confirm it fails closed before any test submits a valid call. Until then,
  tests stop at validation.
- Does `next start` with the fake issuer need any proxy or CSP changes for
  `localhost`?
