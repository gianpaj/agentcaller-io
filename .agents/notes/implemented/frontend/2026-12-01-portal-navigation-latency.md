# Agent Note: Portal navigation latency

Status: implemented — colocated functions and intent-based prefetch reduce navigation delays

## Problem

Portal requests to Vercel in Virginia paid two cross-country round trips to check the Supabase session and client profile in Oregon. A full load repeated those lookups, and a switch after 20 seconds of database idle time also rebuilt the connection. Call polling introduces a separate cost. Next.js re-prefetches visible links when `router.refresh()` invalidates the segment cache.

## Decision

- Run platform functions in Oregon (`pdx1`). Memoize `loadClientProfile` with React `cache()` so the page and layout share the lookup per request.
- Keep `loading.tsx` for navigation with a cached route tree. Set both Next.js stale times to 30 seconds so recent visits and prefetches are reusable.
- The portal tabs and header logo prefetch on hover after 80 ms, on focus, or on touch. Recents and call detail use the same policy for content links while polling. Visible links on those screens retain default prefetching while idle.

## Alternatives considered

- Moving Supabase and the functions to the EU requires a database migration. Revisit if most customers are in Europe.
- Checking claims alone would accept revoked sessions until token expiry. Caching profiles across requests could accept a disabled profile and saves about 1 ms in Oregon.
- Toggling `prefetch={true}` on intent sent no request in the preview and lets Next.js refetch those links after navigation. Always-on full tab prefetch adds about four function runs per page view, each with authentication and a profile query.
- `cacheComponents` with a static shell requires reworking data loading in every portal page. Increasing the 20-second database idle timeout has little value with functions near the database.

## Consequences

Navigation measured through the Paris edge with the same account, script, and browser. The table measures the region and router caching changes.

| Case                                 | Virginia (ms) | Oregon (ms) |
| ------------------------------------ | ------------- | ----------- |
| Switch that renders on the server    | 390–608       | 304–474     |
| Revisit within 30 s                  | 397–665       | 11–12       |
| Full load, empty browser cache (LCP) | 764–1,316     | 316–396     |
| Full load, warm browser cache (LCP)  | 564–1,664     | 296–348     |
| Switch after 40 s idle               | 1,203–1,287   | 392–640     |
| Switch after 5 min idle (one run)    | 1,610         | 807         |

- Paris to Oregon accounts for about 170 ms of each round trip, around 60 ms more than Paris to Virginia. The shorter database round trips more than offset that cost.
- A preview click with a 600 ms prefetch lead took 4–13 ms. With a 150 ms lead it reused the pending request and took about 300 ms. A cold tap can wait for the server before showing a skeleton. Viewport prefetching on shared links would bring back the requests on every poll.
- A prefetched or visited page can show call data up to 30 seconds old. Worker and webhook updates leave the router cache alone. Server actions that call `revalidatePath` refresh immediately. The 30-second static lifetime also applies to automatically prefetched route trees across the app.
