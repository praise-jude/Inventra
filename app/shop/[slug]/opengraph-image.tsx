import { ImageResponse } from "next/og";
import { getShopBySlug, getShopProducts } from "@/lib/shop";

// The picture WhatsApp, Facebook and X show when a shop link is shared.
// Drawn from the shop's own name, description and products, so every shop
// gets one without uploading anything. Text only: the default font has no
// naira sign, and product photos can be formats the renderer can't read.

export const alt = "Shop online";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const shop = await getShopBySlug((await params).slug);
  const products = shop ? await getShopProducts(shop.orgId) : [];
  const name = clip(shop?.name ?? "Shop online", 48);
  const description = shop?.description ? clip(shop.description, 110) : "Order online and pay securely.";
  const picks = products.slice(0, 4).map((p) => clip(p.name, 26));
  const count = products.length;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 64, background: "linear-gradient(135deg, #1d4ed8 0%, #2563eb 55%, #3b82f6 100%)", color: "#ffffff", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", fontSize: 28, fontWeight: 600, opacity: 0.9 }}>Shop online</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: name.length > 28 ? 64 : 80, fontWeight: 800, lineHeight: 1.05, letterSpacing: -1 }}>{name}</div>
          <div style={{ marginTop: 20, fontSize: 32, opacity: 0.92, lineHeight: 1.3 }}>{description}</div>
          {picks.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", marginTop: 32 }}>
              {picks.map((p) => (
                <div key={p} style={{ display: "flex", marginRight: 14, marginBottom: 12, padding: "10px 20px", borderRadius: 999, background: "rgba(255,255,255,0.18)", fontSize: 26 }}>
                  {p}
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 26 }}>
          <div style={{ display: "flex", padding: "12px 26px", borderRadius: 14, background: "#ffffff", color: "#1d4ed8", fontWeight: 700 }}>
            {count > 0 ? `${count} item${count === 1 ? "" : "s"} available · Order now` : "Order now"}
          </div>
          <div style={{ display: "flex", opacity: 0.85 }}>Powered by Royal Inventra</div>
        </div>
      </div>
    ),
    size,
  );
}
