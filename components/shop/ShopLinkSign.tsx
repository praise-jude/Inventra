"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

// The shop link as a QR code the owner can save for Instagram or WhatsApp status, or print for the counter and flyers.
export function ShopLinkSign({ link, shopName }: { link: string; shopName: string }) {
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(link, { width: 640, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [link]);

  function printSign() {
    if (!qr) return;
    const w = window.open("", "_blank", "width=720,height=960");
    if (!w) return;
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(shopName)} online shop</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;margin:48px;color:#0f172a}
h1{font-size:44px;margin:0 0 8px}h2{font-size:24px;margin:0 0 28px;font-weight:600;color:#334155}
img{width:420px;height:420px}p{font-size:22px;margin-top:24px}small{display:block;margin-top:24px;color:#64748b;font-size:14px}</style></head><body>
<h1>Shop with us online</h1><h2>${esc(shopName)}</h2><img src="${qr}" alt="QR code for our online shop">
<p>Scan with your phone camera, choose what you want and pay or order on WhatsApp.</p>
<small>${esc(link)}</small><script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  }

  if (!qr) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl border border-border p-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="QR code for your shop" width={112} height={112} className="rounded-lg bg-white" />
      <div className="text-[12.5px] text-text-2">
        <b className="block text-[13px] text-text">Shop QR code</b>
        Put it on your counter, flyers or Instagram. Customers scan it and land on your shop.
        <div className="mt-2 flex gap-3">
          <a href={qr} download={`${shopName.replace(/[^a-z0-9]+/gi, "-")}-shop-qr.png`} className="font-semibold text-accent-text">
            Save picture
          </a>
          <button onClick={printSign} className="font-semibold text-accent-text">
            Print sign
          </button>
        </div>
      </div>
    </div>
  );
}
