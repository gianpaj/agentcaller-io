export default function PortalLoading() {
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">Loading…</span>
      <div className="h-9 w-48 animate-pulse motion-reduce:animate-none rounded-md bg-(--panel)" />
      <div className="h-5 w-64 animate-pulse motion-reduce:animate-none rounded-md bg-(--panel)" />
      <div className="mt-6 h-40 animate-pulse motion-reduce:animate-none rounded-xl bg-(--panel)" />
    </div>
  );
}
