"use client";

import { CreditCard, History, Phone, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ComponentProps } from "react";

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
 * Prefetches the full page while the user shows intent: a pointer resting on
 * the link, focus or touch. Intent ends when the pointer leaves, focus moves or
 * the page changes, so a link never stays a full prefetch that Next.js would
 * refetch after every navigation.
 */
function NavLink(props: ComponentProps<typeof Link>) {
  const pathname = usePathname();
  const [intentAt, setIntentAt] = useState<string | null>(null);
  const dwell = useRef<number | undefined>(undefined);
  const show = () => setIntentAt(pathname);
  const hide = () => {
    window.clearTimeout(dwell.current);
    setIntentAt(null);
  };
  return (
    <Link
      {...props}
      prefetch={intentAt === pathname ? true : null}
      // Skip links the pointer only crosses on its way to another tab.
      onMouseEnter={() => {
        dwell.current = window.setTimeout(show, 80);
      }}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onTouchStart={show}
    />
  );
}
