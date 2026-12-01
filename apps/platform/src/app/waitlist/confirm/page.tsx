import type { Metadata } from "next";
import { ConfirmForm } from "./confirm-form";

export const metadata: Metadata = {
  title: "Confirm your email",
  robots: { index: false },
};

// Opening the emailed link only renders this page. Confirming takes a button
// press, so mail scanners that prefetch links cannot confirm an address.
export default async function ConfirmWaitlistPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return (
    <main className="relative z-1 grid min-h-svh place-items-center bg-(--void) px-5 py-10 font-sans text-(--ink) antialiased selection:bg-(--signal) selection:text-(--void) sm:py-12 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-(--signal)">
      <section className="flex w-full max-w-md flex-col gap-6 rounded-xl border border-(--line) bg-(--panel) p-6 sm:p-8">
        <p className="text-sm font-semibold text-(--signal)">AgentCaller</p>
        <ConfirmForm token={typeof token === "string" ? token : ""} />
      </section>
    </main>
  );
}
