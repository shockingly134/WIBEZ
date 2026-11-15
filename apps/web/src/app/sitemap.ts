import type { MetadataRoute } from "next";
import { siteUrl } from "@/components/marketing/site-config";

/** The two draft legal pages are left out until they are reviewed. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ["/", "/how-it-works", "/about"].map((path) => ({
    url: new URL(path, base).toString(),
  }));
}
