"use client";

import { CreditCard, History, Phone, Settings } from "lucide-react";
import Link from "next/link";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { usePathname, useRouter } from "next/navigation";
import { useRef, type ComponentProps } from "react";

const destinations = [
  { href: "/app", label: "Recents", Icon: History },
  { href: "/app/calls/new", label: "New call", Icon: Phone },
  { href: "/app/billing", label: "Billing", Icon: CreditCard },
  { href: "/app/settings", label: "Settings", Icon: Settings },
] as const;

export function CallNavigation() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Call navigation"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-(--line) bg-(--panel) pb-[env(safe-area-inset-bottom)]"
    >
      <div className="mx-auto grid w-full max-w-2xl grid-cols-4 gap-2 px-3 py-2 sm:px-6">
        {destinations.map(({ href, label, Icon }) => {
          const active =
            href === "/app"
              ? pathname === "/app" ||
                (pathname.startsWith("/app/calls/") &&
                  pathname !== "/app/calls/new")
              : pathname === href;

          return (
            <NavLink
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-medium ${active ? "bg-(--void) text-(--signal)" : "text-(--muted) hover:bg-(--void) hover:text-(--ink)"}`}
            >
              <Icon size={21} aria-hidden="true" />
              {label}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * Prefetches the full page once the user shows intent: a pointer resting on the
 * link for 80 ms, focus or touch. `router.prefetch` runs once per intent and
 * keeps the result for `staleTimes.static`. Toggling `prefetch={true}` on the
 * link instead did not fetch anything in Next.js 16.4.6.
 */
function NavLink({
  href,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  const dwell = useRef<number | undefined>(undefined);
  // `kind` is typed with Next.js's internal enum; "full" is its FULL value.
  const prefetch = () =>
    router.prefetch(href, { kind: "full" as PrefetchKind });
  return (
    <Link
      {...props}
      href={href}
      // Skip links the pointer only crosses on its way to another tab.
      onMouseEnter={() => {
        dwell.current = window.setTimeout(prefetch, 80);
      }}
      onMouseLeave={() => window.clearTimeout(dwell.current)}
      onFocus={prefetch}
      onTouchStart={prefetch}
    />
  );
}
