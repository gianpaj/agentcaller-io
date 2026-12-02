# Instant portal navigation

Status: proposed. Not started. Depends on
[dashboard e2e tests](2026-12-02-dashboard-e2e-tests.md).

## Problem

A portal page switch that renders on the server takes 300–475 ms from Europe.
About 170 ms of that is the trip from the Paris edge to the functions in
`pdx1`. The rest is one `getUser()` call, one profile query and the render.
Revisits within 30 s are instant from the client cache, and the bottom
navigation prefetches on intent. A first visit still waits for the server,
and the layout's top-level `await loadClientProfile()` holds the whole segment
until auth finishes.

Measurements and the decisions so far are in the
[portal navigation latency note](../.agents/notes/implemented/frontend/2026-12-01-portal-navigation-latency.md).

## Goal

Clicking any bottom-navigation tab shows that page's frame (header, navigation,
headings and skeletons) with no network request. Per-user data streams in
behind it. Auth and tenancy checks stay as strict as they are today.

## Part A: Cache Components and Partial Prefetching

Next.js 16.4.6 supports both. The guides ship in
`apps/platform/node_modules/next/dist/docs/01-app/02-guides/`:
`migrating-to-cache-components.md`, `authentication-with-cache-components.md`,
`adopting-partial-prefetching.md` and `instant-navigation.md`.

Install the `next-cache-components-adoption` and
`next-cache-components-optimizer` skills for Codex and Claude Code before
starting.

### Steps

1. Enable `cacheComponents: true` and `partialPrefetching: true` in
   `apps/platform/next.config.ts`. Confirm whether `experimental.staleTimes`
   still applies under Cache Components, and drop it if the App Shell cache
   replaces it.
2. Remove route segment configs that Cache Components rejects:
   `dynamic = "force-dynamic"` in `mcp/route.ts`,
   `.well-known/oauth-protected-resource/mcp/route.ts`,
   `oauth/consent/page.tsx` and `billing/connect/page.tsx`, and
   `dynamic = "force-static"` in `auth.md/route.ts`, `openapi.json/route.ts`
   and `.well-known/api-catalog/route.ts`. Also remove every
   `runtime` export, including `runtime = "nodejs"`, as
   `migrating-to-cache-components.md` requires.
3. Set `export const instant = false` on every route that fails validation, so
   the app ships before each route is converted. Convert one route at a time.
4. Portal layout: move `loadClientProfile()` out of the layout's top-level
   `await` into a child inside `<Suspense>`. The header and bottom navigation
   become the static shell. The sign-in redirect and the "Access pending"
   state render from that child.
5. Session read: wrap the user lookup in `use cache: private`, which may read
   `cookies()` and keeps the result in the browser only. Set an explicit short
   `cacheLife` instead of the 5-minute default (see Decisions).
6. Profile read: keep it uncached, or cache it with plain `use cache` keyed by
   user id with ``cacheTag(`profile:${id}`)``. Every action that changes the
   profile calls `updateTag()`.
7. Pages: move each page's data reads under `<Suspense>` with a skeleton that
   matches the page. Keep `app/app/loading.tsx` as the fallback for pages not
   yet converted.
8. Navigation: `NavLink` in `call-navigation.tsx` calls
   `router.prefetch(href, { kind: "full" })` on intent. The partial
   prefetching guide and its adoption skill look for `<Link prefetch={true}>`,
   so they will miss this call. Check what a full router prefetch fetches
   with `partialPrefetching` on. If the App Shell already makes tab switches
   instant, remove the call.
9. Add an `instant()` test from `@next/playwright` for each bottom-navigation
   tab. It asserts the frame is visible before any network request.

### Decisions to make before step 5

- **Revocation window.** Today every render calls `getUser()`, so a revoked
  session or a disabled profile stops working on the next click. With
  `use cache: private`, the browser keeps rendering the cached user until the
  cache entry expires. Server actions still check auth on every call. Choose a
  `cacheLife` (30 s matches the current client cache) and record the choice in
  an Agent Note.
- **Profile `enabled` flag.** An operator disables a profile outside the app,
  so no action can call `updateTag()`. A server-cached profile would keep a
  disabled account working until expiry. The default is to leave the profile
  query uncached. It costs about 1 ms next to the database.

### Acceptance

- `instant()` tests pass for `/app`, `/app/calls/new`, `/app/billing` and
  `/app/settings`.
- The dashboard e2e suite passes unchanged.
- From Europe, a first-visit tab switch shows the frame in under 50 ms. Data
  arrives within the current 300–475 ms.
- A disabled profile and a signed-out session lose access within the chosen
  `cacheLife`.

### Risks

- The migration touches every route in `apps/platform`, including MCP, OAuth
  consent and Stripe webhooks. Validation errors surface at build time, so
  convert route by route.
- `use cache` on Vercel uses Runtime Cache, which is billed. The v0 team saw
  its Runtime Cache spend rise 4.3×.
- Prefetching the App Shell for every visible link adds function runs. Count
  invocations before and after.

## Part B: Move Supabase and the functions to an EU region

Do this only if most customers are in Europe. It removes about 170 ms from
every server round trip for European users and adds about the same for US
users.

1. Create a Supabase project in an EU region next to a Vercel region, for
   example `eu-central-1` with `fra1`.
2. Rehearse a dump and restore of `public` and `auth` on a copy, including
   auth users, JWT signing keys and storage. Check that sessions survive or
   plan a forced sign-in.
3. Pick a maintenance window. Stop the cron drains, restore, switch the
   Supabase and database environment variables, then set
   `regions: ["fra1"]` in `apps/platform/vercel.json`.
4. Check the voice worker's callbacks to the platform from each LiveKit
   region, and the `/connect` 5 s timeout.
5. Update the "Function region" section in `docs/operations.md`.

### Acceptance

- The page-switch and full-load measurements from the latency note, rerun
  from Europe, drop by at least 150 ms.
- One test call per supported country completes.
