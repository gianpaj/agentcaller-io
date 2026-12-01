# Agent Note: Portal navigation latency

Status: implemented — functions moved next to Supabase; portal shows a loading state

## Problem

Switching between portal pages such as `/app/calls/new` and `/app/settings`
took 400–650 ms, about 1.15 s after 30 s idle and up to 2.2 s at worst,
measured signed in through the Paris edge. The old page stayed frozen with no
feedback until the server finished.

Vercel Functions ran in `iad1` (Virginia) while Supabase ran in `us-west-2`
(Oregon). Each page render calls `supabase.auth.getUser()` and then queries
`client_profiles`, so every switch paid two cross-country round trips. After
the postgres client's 20 s `idle_timeout`, the next click also rebuilt the
database connection across the country. A full load did the work twice,
because the layout and the page each called `loadClientProfile()`.

## Decision

- `apps/platform/vercel.json` sets `regions: ["pdx1"]`.
- `apps/platform/src/app/app/loading.tsx` renders a skeleton, so a click
  responds at once and prefetching has a loading state to fetch.
- `loadClientProfile` is wrapped in React `cache()`, so the layout and page
  share one lookup per request.
- `experimental.staleTimes.dynamic` is 30 s, so going back to a page visited
  in the last 30 s needs no server call.

## Alternatives considered

- Move Supabase and the functions to an EU region. Better for European
  customers, but it is a database migration. Revisit if most customers are in
  Europe.
- Rely on `getClaims()` alone and drop `getUser()`. It saves a round trip, but
  a revoked session would keep working until its token expires (up to 1 h).
- Cache the profile across requests with `"use cache"`. It saves only the
  profile query, which costs about 1 ms next to the database, and could serve
  a disabled account from a stale entry.
- Full prefetch on the bottom navigation. It costs about four extra function
  runs per page view, each with an auth call and a query.
- `cacheComponents` with a static shell and Suspense. It needs a rework of
  every portal page's data loading; `loading.tsx` gives most of the perceived
  speed.
- Raise the postgres `idle_timeout`. With the functions next to the database
  a reconnect is cheap, so it is left at 20 s.

## Consequences

- Requests from Europe travel about 60 ms further to reach the function, which
  is far less than the cross-region calls it removes.
- A page revisited within 30 s can show call status up to 30 s old, since
  voice-worker and webhook updates do not invalidate the client router cache.
  Server actions that call `revalidatePath` still refresh immediately.
