import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Vercel packages its own runtime output. Standalone output is for
  // self-hosted deployments and conflicts with Vercel's Next.js adapter.
  output: process.env.VERCEL ? undefined : "standalone",
  serverExternalPackages: ["postgres"],
  // Reuse a visited or intent-prefetched page for 30s on client navigation.
  // Server actions that call revalidatePath or set cookies still refresh it.
  // Both apply app-wide, and 30s is the lowest static value Next.js accepts.
  experimental: { staleTimes: { dynamic: 30, static: 30 } },
  async headers() {
    return [
      {
        source: "/billing/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/",
        headers: [
          {
            key: "Link",
            value: [
              '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
              '</openapi.json>; rel="service-desc"; type="application/json"',
              '<https://docs.agentcaller.io>; rel="service-doc"; type="text/html"',
              '</auth.md>; rel="describedby"; type="text/markdown"',
            ].join(", "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
