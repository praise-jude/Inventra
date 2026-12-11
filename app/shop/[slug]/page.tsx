import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getShopBySlug, getShopProducts } from "@/lib/shop";
import { ShopClient } from "@/components/shop/ShopClient";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const shop = await getShopBySlug((await params).slug);
  if (!shop) return { title: "Shop not found" };
  return {
    title: { absolute: `${shop.name} | Shop online` },
    description: shop.description ?? `Shop online with ${shop.name}: browse products and prices, pay securely online or order on WhatsApp, with delivery to your area.`,
    alternates: { canonical: `/shop/${shop.slug}` },
    openGraph: { title: `${shop.name} | Shop online`, description: shop.description ?? `Shop online with ${shop.name}: browse products and prices, pay securely online or order on WhatsApp, with delivery to your area.`, url: `/shop/${shop.slug}`, type: "website" },
    twitter: { card: "summary_large_image", title: `${shop.name} | Shop online`, description: shop.description ?? `Shop online with ${shop.name}: browse products and prices, pay securely online or order on WhatsApp, with delivery to your area.` },
  };
}

export default async function ShopPage({ params }: Props) {
  const shop = await getShopBySlug((await params).slug);
  if (!shop) notFound();
  const products = await getShopProducts(shop.orgId);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng";
  const url = `${site}/shop/${shop.slug}`;
  // Store + products for Google. Only what the page already shows publicly.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Store",
    name: shop.name,
    ...(shop.description ? { description: shop.description } : {}),
    url,
    ...(shop.whatsappPhone ? { telephone: shop.whatsappPhone } : {}),
    makesOffer: products.slice(0, 50).map((p) => ({
      "@type": "Offer",
      price: p.price.toFixed(2),
      priceCurrency: shop.currency,
      availability: "https://schema.org/InStock",
      url,
      itemOffered: {
        "@type": "Product",
        name: p.name,
        ...(p.description ? { description: p.description } : {}),
        ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
        ...(p.imageUrl ? { image: p.imageUrl } : {}),
        ...(p.sku ? { sku: p.sku } : {}),
        ...(p.category ? { category: p.category } : {}),
      },
    })),
  };
  return (
    <div className="min-h-screen bg-bg text-text">
      <script
        type="application/ld+json"
        // "<" escaped so shop or product text can't close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <ShopClient shop={shop} products={products} />
      <footer className="pb-24 text-center text-[12px] text-muted">
        Powered by{" "}
        <Link href="/" className="font-semibold">
          Inventra
        </Link>
      </footer>
    </div>
  );
}
