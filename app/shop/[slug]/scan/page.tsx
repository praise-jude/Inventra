import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getShopBySlug, getShopProducts } from "@/lib/shop";
import { ScanGoClient } from "@/components/shop/ScanGoClient";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const shop = await getShopBySlug((await params).slug);
  if (!shop) return { title: "Shop not found" };
  return { title: { absolute: `${shop.name} | Scan & Go` }, description: `Scan, pay and go at ${shop.name}.`, robots: { index: false, follow: true } };
}

// Opened from the QR code a shop displays at its entrance.
export default async function ScanGoPage({ params }: Props) {
  const shop = await getShopBySlug((await params).slug);
  if (!shop) notFound();

  if (!shop.canPayOnline) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-4 text-text">
        <main className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-center">
          <h1 className="text-[20px] font-bold">Scan &amp; Go isn&apos;t ready yet</h1>
          <p className="mt-2 text-[14px] text-text-2">{shop.name} hasn&apos;t switched on payments on the phone. Please pay at the counter.</p>
        </main>
      </div>
    );
  }

  const products = await getShopProducts(shop.orgId);
  return (
    <div className="min-h-screen bg-bg text-text">
      <ScanGoClient shop={shop} products={products} />
      <footer className="pb-28 text-center text-[12px] text-muted">
        Powered by{" "}
        <Link href="/" className="font-semibold">
          Inventra
        </Link>
      </footer>
    </div>
  );
}
