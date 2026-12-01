import type { MetadataRoute } from "next";
import { source } from "@/lib/source";

const origin = "https://docs.agentcaller.io";

export default function sitemap(): MetadataRoute.Sitemap {
  return source
    .getPages()
    .map((page) => ({ url: new URL(page.url, origin).href }));
}
