import type { MetadataRoute } from "next";
import { siteUrl } from "@/components/marketing/site-config";

/**
 * The draft legal pages are not listed here: they carry a noindex tag, and a
 * crawler can only see that tag if it is allowed to fetch the page.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/login", "/join"] },
    sitemap: new URL("/sitemap.xml", siteUrl()).toString(),
  };
}
