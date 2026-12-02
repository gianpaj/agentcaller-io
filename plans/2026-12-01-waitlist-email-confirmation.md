# Waitlist email confirmation

A waitlist signup counts only after the person clicks a link sent to that
address. Resend delivers the email; React Email 6 renders it in the
agentcaller.io style.

## Flow

1. A visitor submits an email on the landing page.
2. The server action upserts the row with a fresh token hash and
   `confirmation_sent_at`. It skips addresses already confirmed or emailed in
   the last 10 minutes.
3. If the upsert touched a row, the action sends the confirmation email. If
   Resend refuses it, the action clears `confirmation_sent_at` and shows an
   error so the visitor can retry.
4. Otherwise the form shows "Check your inbox to confirm your email." New,
   repeat, throttled and confirmed addresses all get this message, so the form
   reveals nothing about who has signed up.
5. The link opens `/waitlist/confirm?token=…`, a page with a "Confirm email"
   button. The button posts a server action that sets `confirmed_at` and clears
   the token hash. Opening the link changes nothing, so mail scanners that
   prefetch links cannot confirm an address.
6. An unknown, used or expired (over 7 days) token shows "This link has expired
   or was already used" and links back to the landing page.

## Data

Migration `20261201120000_waitlist_confirmation.sql` adds:

- `confirmation_token_hash TEXT UNIQUE`: SHA-256 of a 32-byte random token.
  The token itself is never stored.
- `confirmation_sent_at TIMESTAMPTZ`
- `confirmed_at TIMESTAMPTZ`
- A check that confirmed rows have no token hash.

`packages/database/src/schema.ts` is updated to match.

Signup runs as one statement, so the throttle holds under concurrent submits:

```sql
insert into waitlist (email, confirmation_token_hash, confirmation_sent_at)
values ($1, $2, now())
on conflict (email) do update set
  confirmation_token_hash = excluded.confirmation_token_hash,
  confirmation_sent_at = excluded.confirmation_sent_at
where waitlist.confirmed_at is null
  and (waitlist.confirmation_sent_at is null
       or waitlist.confirmation_sent_at < now() - interval '10 minutes')
returning id;
```

Confirmation is one statement too, so a token works once:

```sql
update waitlist set confirmed_at = now(), confirmation_token_hash = null
where confirmation_token_hash = $1 and confirmed_at is null
  and confirmation_sent_at > now() - interval '7 days'
returning id;
```

## Email

- `apps/platform/src/emails/waitlist-confirmation.tsx` uses `react-email`
  components inside `<Tailwind>` with `pixelBasedPreset` and the site colours:
  background `#080a0d`, text `#ecf5eb`, muted `#8c9a92`, rules `#273129`, and a
  `#c6ff4a` button with `#080a0d` text. It uses the system sans-serif stack,
  like the landing page.
- The action renders HTML and plain text with react-email's render utilities
  and sends both with `resend.emails.send`. The SDK returns `{ data, error }`
  instead of throwing.
- `pnpm --filter @agentcaller/platform email:dev` previews the template, using
  `@react-email/ui` as a dev dependency.

Draft copy:

- Subject: Confirm your email for the AgentCaller waitlist
- Preview text: One click and you're on the list.
- Heading: Confirm your email
- Body: You asked to join the AgentCaller waitlist. Confirm this address and
  we'll email you when early API access opens.
- Button: Confirm email
- Small print: This link expires in 7 days. If you didn't sign up, ignore this
  email and you won't hear from us again.
- Footer: AgentCaller.io · An API for the businesses you still have to call.

## Configuration

- `RESEND_API_KEY` (secret): add it to Vercel Production with
  `vercel env add RESEND_API_KEY production`.
- `WAITLIST_EMAIL_FROM` (not secret): an address on the Resend-verified
  domain, such as `AgentCaller <hello@agentcaller.io>`.
- Confirm links use `NEXT_PUBLIC_APP_URL`, with the same fallbacks as
  `getAuthCallbackUrl`.
- Without `RESEND_API_KEY`, the form shows an error and writes nothing.
  Preview deployments use the production database, so leaving the key out of
  Preview keeps them from emailing real addresses.

## Abuse

- The per-address throttle stops repeated emails to one inbox.
- A hidden decoy field: if a bot fills it, the form shows success and does
  nothing.
- No global rate limit. Add Vercel BotID if fake signups appear.

## Other changes

- `waitlist-form.tsx`: the success message becomes "Check your inbox to
  confirm your email."
- `robots.ts` disallows `/waitlist/`, and the confirm page is `noindex`.
- `apps/platform/.oxlintrc.json`: an override for `src/emails/**` turns off
  `shadcn/no-unknown-classes`. Email clients cannot read the site's CSS
  variables, so templates use their own colour names.
- `docs/operations.md`: the Waitlist section covers the variables, the flow,
  testing with Resend's `delivered@resend.dev`, and exporting only confirmed
  rows.
- `docs/release-readiness.md`: tick address confirmation. Retention and the
  privacy notice stay open.
- `apps/platform/.env.example`: the two new variables.
- Agent Note under `.agents/notes/implemented/product/`.

## Tests

- Signup: a new address stores a hash, never the token, and sends one email
  whose link carries the token. A repeat within 10 minutes, a confirmed
  address and a filled decoy field send nothing and show the same message. A
  Resend error clears `confirmation_sent_at` and shows an error. A missing API
  key writes nothing.
- Confirm: a valid token confirms once. A second use, an expired token and an
  unknown token show the expired message. Opening the page never writes.
- Email: the rendered HTML and text both contain the confirm link.
- Run both SQL statements against a throwaway Postgres to check the throttle
  and expiry windows.
- Browser check of the whole flow with a Resend key, sending to
  `delivered@resend.dev`.

## Commits

1. Migration and schema
2. Email template, preview script and lint override
3. Signup action with Resend sending
4. Confirm page
5. Docs, `.env.example` and Agent Note

## Open decisions

1. The sender address and verified domain in Resend.
2. Existing signups from #26 have no token. Leave them unconfirmed, or send
   each one a confirmation email once with a one-off script.
3. The logo: a PNG of the `>ac` icon served from agentcaller.io, next to the
   text wordmark, or the text wordmark alone.
4. Delete unconfirmed rows after 30 days in the scheduled drain, or leave
   retention for later.
