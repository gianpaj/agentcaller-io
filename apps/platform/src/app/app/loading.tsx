export default function PortalLoading() {
  return (
    <div role="status" aria-label="Loading" className="grid gap-3">
      <div className="h-9 w-48 animate-pulse rounded-md bg-(--panel)" />
      <div className="h-5 w-64 animate-pulse rounded-md bg-(--panel)" />
      <div className="mt-6 h-40 animate-pulse rounded-xl bg-(--panel)" />
    </div>
  );
}
