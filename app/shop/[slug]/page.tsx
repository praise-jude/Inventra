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
    description: shop.description ?? `Shop online with ${shop.name}.`,
    alternates: { canonical: `/shop/${shop.slug}` },
    openGraph: { title: `${shop.name} | Shop online`, description: shop.description ?? `Shop online with ${shop.name}.`, url: `/shop/${shop.slug}`, type: "website" },
  };
}

export default async function ShopPage({ params }: Props) {
  const shop = await getShopBySlug((await params).slug);
  if (!shop) notFound();
  const products = await getShopProducts(shop.orgId);
  return (
    <div className="min-h-screen bg-bg text-text">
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
