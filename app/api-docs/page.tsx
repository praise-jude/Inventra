"use client";

import Script from "next/script";
import { useEffect, useState } from "react";

declare global {
  interface Window {
    SwaggerUIBundle?: {
      (config: Record<string, unknown>): void;
      presets: { apis: unknown };
    };
  }
}

// Swagger UI loaded from CDN rather than the swagger-ui-react npm package —
// this is the only page in the app that needs it, so pulling in the full
// package (and its own React/CSS bundling quirks) for one route isn't
// worth it. Renders against /api/v1/openapi.json, the hand-written spec
// kept alongside the app/api/v1/** routes.
export default function ApiDocsPage() {
  const [scriptLoaded, setScriptLoaded] = useState(false);

  useEffect(() => {
    if (!scriptLoaded || !window.SwaggerUIBundle) return;
    window.SwaggerUIBundle({
      url: "/api/v1/openapi.json",
      dom_id: "#swagger-ui",
      presets: [window.SwaggerUIBundle.presets.apis],
    });
  }, [scriptLoaded]);

  return (
    <>
      <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
      <Script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js" onLoad={() => setScriptLoaded(true)} />
      <div style={{ padding: "20px 24px 0" }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Inventra Public API</h1>
        <p style={{ fontSize: 13, color: "#6b7280", marginTop: 4 }}>
          Generate a key from Settings &gt; API Keys in your Inventra workspace, then click &quot;Authorize&quot; below.
        </p>
      </div>
      <div style={{ padding: "12px 24px 0", maxWidth: 820, fontSize: 14, lineHeight: 1.6, color: "#374151" }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: "8px 0 4px" }}>What you can build</h2>
        <p style={{ margin: 0 }}>
          The Inventra API lets your website, app or other software work with your Inventra workspace:
          read and update products and stock, record sales, look up customers, and check your plan,
          usage and wallet balance. Businesses use it to keep an online store&apos;s stock in step with
          the shop, send sales from another till into Inventra, and build their own reports.
          Payments, bills, SMS, WhatsApp and KYC checks are described on the{" "}
          <a href="/api-platform" style={{ color: "#2563eb", fontWeight: 600 }}>API Platform</a> page.
        </p>
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: "14px 0 4px" }}>How it works</h2>
        <p style={{ margin: 0 }}>
          Create a key in Developers &gt; API keys and send it with every request as
          <code> Authorization: Bearer &lt;key&gt;</code>. Keys starting with <code>inv_test_</code> run
          in a free sandbox where nothing is charged, sent or changed; <code>inv_live_</code> keys work
          on your real data. Each key only opens the parts of the API you allow it. Answers come back
          as JSON, errors include a clear code and message, and your limits are shown in the response
          headers. The full reference below lists every endpoint with examples you can try.
        </p>
      </div>
      <div id="swagger-ui" />
    </>
  );
}
