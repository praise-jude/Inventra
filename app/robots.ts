import type { MetadataRoute } from "next";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng";

const PRIVATE = ["/dashboard", "/admin", "/settings", "/api/", "/onboarding", "/account", "/billing"];
const AI_BOTS = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Bingbot", "Googlebot", "Google-Extended", "PerplexityBot", "Perplexity-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "Applebot"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE },
      // Search engines and AI assistants are welcome (ChatGPT search, Bing/Copilot, Google/Gemini, Perplexity, Claude).
      { userAgent: AI_BOTS, allow: ["/", "/llms.txt"], disallow: PRIVATE },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
