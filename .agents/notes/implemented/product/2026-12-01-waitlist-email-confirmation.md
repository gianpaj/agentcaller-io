# Agent Note: Waitlist email confirmation

Status: implemented — signups confirm their address through an emailed link

## Problem

The landing-page waitlist stored any address typed into the form. Anyone could
add someone else's address, so the list did not show that its owners asked to
hear from AgentCaller. Emailing it would reach people who never signed up.

## Decision

A signup counts once its owner follows a one-time link sent by Resend.

- The signup action upserts the row with a SHA-256 hash of a 32-byte token and
  `confirmation_sent_at`, in one statement. The upsert skips confirmed
  addresses and addresses emailed in the last 24 hours, so concurrent
  submits cannot send two emails. Every outcome shows the same message.
- If Resend refuses the email, the action clears `confirmation_sent_at`. That
  voids the undelivered token and allows an immediate retry.
- `/waitlist/confirm` renders a button. Only the button's server action sets
  `confirmed_at` and clears the hash, in one statement that also checks the
  7-day expiry. Opening the link writes nothing.
- The template in `apps/platform/src/emails` uses React Email 6 with the
  landing-page palette repeated in its Tailwind config. The `>ac` icon is a PNG
  in `apps/platform/public`, because Gmail does not display SVG.
- A hidden decoy field drops simple bot submissions without a write. Vercel
  BotID (`checkBotId()` in the action, `initBotId` protecting `POST /`) then
  blocks other bots before anything is stored or emailed. It runs in the free
  Basic mode; Deep Analysis is a dashboard switch billed per check.
- Without `RESEND_API_KEY` and `WAITLIST_EMAIL_FROM`, the form fails before
  writing. Both are set for Production and Preview, so the whole flow can be
  tried on a preview. Previews share the production database and need a
  Vercel login, so a preview signup is a real row and a real email from a
  team member.

## Alternatives considered

- **Confirm on page load.** One click fewer, but corporate mail scanners open
  links automatically and would confirm addresses nobody clicked.
- **Supabase Auth magic links.** No new provider, but every waitlist signup
  would become an Auth user mixed in with control-room accounts.
- **Confirm in one batch before the first send.** Nothing to build, but the
  list would keep unverified addresses until then.
- **Token in the URL fragment.** It would keep the token out of request logs,
  but the page would need JavaScript to confirm. The token can only confirm one
  address and expires, so the query string won.
- **ALTCHA proof of work.** Self-hosted and free, but it needs a challenge
  route, a signing secret and a table of used challenges, because each
  challenge must work once and serverless memory does not persist. BotID
  needs only a package and one call.
- **A separate email package.** It would avoid the lint override but add a
  workspace package for one template.

## Consequences

- `shadcn/no-unknown-classes` is off for `src/emails/**`: email clients cannot
  read the site's CSS variables, so templates use their own colour names.
- `pnpm-workspace.yaml` pins esbuild to 0.27.3 for drizzle-kit. Scoped
  overrides give `react-email` and `@react-email/ui` esbuild 0.28.2: 0.27.3
  breaks the preview server with a host/binary version mismatch and has two
  advisories fixed in 0.28.1 (SNYK-JS-ESBUILD-17750822 and -17750815).
- Request logs record the confirm URL with its token.
- A skipped address returns sooner than a new one, because no email is sent.
  Timing the form can hint that an address is confirmed. Sending from
  `after()` would hide the difference but lose the send-failure message, and
  waitlist membership is not sensitive enough to trade that away.
- Signups from before this change have no token and stay unconfirmed until
  they sign up again.
- One inbox gets at most one email a day, so the form cannot be used to keep
  emailing a stranger. A visitor who loses the email uses the first link, which
  stays valid for 7 days. The throttle does not stop many different
  addresses; BotID is the check for that. Retention for unconfirmed rows and a
  privacy notice remain open in `docs/release-readiness.md`.
- The form needs JavaScript in production: BotID treats a post without its
  client script as a bot. BotID always reports a human in local development,
  so blocking can only be checked on a Vercel deployment.
- `pnpm test:waitlist-db` checks the daily limit, expiry, single use, voided
  tokens and the tokenless-confirmed constraint against a disposable
  PostgreSQL. Unit tests cover signup, sending and confirmation. A browser run
  against a local stand-in for the Resend API covered the whole flow. No real
  email was sent before merge.
