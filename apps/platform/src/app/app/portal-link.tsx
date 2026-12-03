"use client";

import Link from "next/link";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ComponentProps } from "react";

// Polling refreshes the cache for visible links. Explicit prefetches run on intent.
export function PortalLink({
  href,
  prefetch,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  const dwell = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(dwell.current), [href, prefetch]);

  // `kind` is typed with Next.js's internal enum. "full" is its FULL value.
  const prefetchOnIntent = () =>
    router.prefetch(href, { kind: "full" as PrefetchKind });
  const intentHandlers =
    prefetch === false
      ? {
          onMouseEnter: () => {
            dwell.current = window.setTimeout(prefetchOnIntent, 80);
          },
          onMouseLeave: () => window.clearTimeout(dwell.current),
          onFocus: prefetchOnIntent,
          onTouchStart: prefetchOnIntent,
        }
      : undefined;

  return (
    <Link {...props} href={href} prefetch={prefetch} {...intentHandlers} />
  );
}
