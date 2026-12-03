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
- A bottom-navigation link calls `router.prefetch(href, { kind: "full" })`
  after the pointer rests on it for 80 ms, or on focus or touch, so the server
  render starts before the click. `staleTimes.static` gives full prefetches a
  30-second lifetime.
- The bottom navigation and header logo disable viewport prefetching. Recents
  and call detail also disable it on their content links while polling.
  `router.refresh()` invalidates the segment cache and schedules prefetches
  for visible links with automatic prefetching enabled.

## Alternatives considered

- Move Supabase and the functions to an EU region. Better for European
  customers, but it is a database migration. Revisit if most customers are in
  Europe.
- Rely on `getClaims()` alone and drop `getUser()`. It saves a round trip, but
  a revoked session would keep working until its token expires (up to 1 h).
- Cache the profile across requests with `"use cache"`. It saves only the
  profile query, which costs about 1 ms next to the database, and could serve
  a disabled account from a stale entry.
- Toggling `<Link prefetch={true}>` on intent. On the preview it remounted the
  link but sent no request, and a click after a 600 ms hover took the same
  ~300 ms as one without. It would also have kept the link as a full prefetch
  that Next.js refetches after every navigation.
- Always-on full prefetch on the bottom navigation. It costs about four extra
  function runs per page view, each with an auth call and a query. Prefetching
  on intent runs only for the link under the pointer, focus or touch.
- `cacheComponents` with a static shell and Suspense. It needs a rework of
  every portal page's data loading; `loading.tsx` gives most of the perceived
  speed.
- Raise the postgres `idle_timeout`. With the functions next to the database
  a reconnect is cheap, so it is left at 20 s.

## Consequences

Measured from Europe through the Paris edge against the previous production
deployment (iad1) and this one (pdx1), with the same script, account and
browser:

| Case                                 | iad1 (ms)   | pdx1 (ms) |
| ------------------------------------ | ----------- | --------- |
| Switch that renders on the server    | 390–608     | 304–474   |
| Revisit within 30 s                  | 397–665     | 11–12     |
| Full load, empty browser cache (LCP) | 764–1,316   | 316–396   |
| Full load, warm browser cache (LCP)  | 564–1,664   | 296–348   |
| Switch after 40 s idle               | 1,203–1,287 | 392–640   |
| Switch after 5 min idle (one run)    | 1,610       | 807       |

About 170 ms of each server round trip is the distance from Paris to Oregon.

On the preview, a click 600 ms after `router.prefetch` took 4–13 ms. With only
150 ms of lead it took the usual ~300 ms, reusing the in-flight prefetch
instead of sending a second request.

- Requests from Europe travel about 60 ms further to reach the function, which
  is far less than the cross-region calls it removes.
- A page revisited within 30 s can show call status up to 30 s old, since
  voice-worker and webhook updates do not invalidate the client router cache.
  Server actions that call `revalidatePath` still refresh immediately.
- A tab prefetched on hover can show data up to 30 s old, counted from the
  hover rather than the click.
- `staleTimes.static` applies app-wide, so route-tree prefetches for every
  visible link also expire after 30 s instead of 5 minutes.
