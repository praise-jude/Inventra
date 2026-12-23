import type { MetadataRoute } from "next";
import { createAdminClient } from "@/lib/supabase/admin";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng";

// Rebuilt at most hourly: new online shops show up without a redeploy.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const routes = ["/", "/api-platform", "/download", "/login", "/signup", "/about", "/privacy", "/terms", "/api-docs"];
  const pages: MetadataRoute.Sitemap = routes.map((route) => ({
    url: `${siteUrl}${route}`,
    lastModified: new Date(),
    changeFrequency: route === "/" ? "weekly" : "monthly",
    priority: route === "/" ? 1 : route === "/api-platform" ? 0.9 : 0.6,
  }));

  // Every business's public online shop (switched on, business not deleted).
  try {
    const { data } = await createAdminClient()
      .from("storefronts")
      .select("slug, updated_at, organizations!inner(deleted_at)")
      .eq("enabled", true)
      .is("organizations.deleted_at", null)
      .limit(5000);
    for (const s of data ?? []) {
      pages.push({ url: `${siteUrl}/shop/${s.slug}`, lastModified: s.updated_at ? new Date(s.updated_at) : new Date(), changeFrequency: "daily", priority: 0.7 });
    }
  } catch (err) {
    console.error("[Inventra] sitemap shops failed:", err);
  }
  return pages;
}
