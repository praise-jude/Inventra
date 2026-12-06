"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

// Owner's Scan & Go card on the Online Shop page: the QR code customers scan
// at the entrance, and a one-page sign to print and stick up.
export function ScanGoSign({ link, shopName, canPayOnline }: { link: string; shopName: string; canPayOnline: boolean }) {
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
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Scan &amp; Go sign</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;margin:48px;color:#0f172a}
h1{font-size:44px;margin:0 0 8px}h2{font-size:24px;margin:0 0 28px;font-weight:600;color:#334155}
img{width:420px;height:420px}ol{display:inline-block;text-align:left;font-size:22px;line-height:1.6;margin-top:24px}
small{display:block;margin-top:24px;color:#64748b;font-size:14px}</style></head><body>
<h1>Scan &amp; Go</h1><h2>${esc(shopName)}</h2><img src="${qr}" alt="Scan and Go QR code">
<ol><li>Scan this code with your phone camera</li><li>Scan the barcode on each item</li><li>Pay on your phone</li><li>Show your exit pass at the door</li></ol>
<small>${esc(link)}</small><script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <h2 className="text-[14px] font-bold">Scan &amp; Go (in your shop)</h2>
      <p className="mt-1 text-[12.5px] text-text-2">
        Customers scan this code at your entrance, scan each item&apos;s barcode with their phone, pay online and show a green exit pass at the door. Sales and stock update by themselves. Products need a barcode or SKU label to be scanned.
      </p>
      {!canPayOnline ? (
        <p className="mt-3 rounded-xl bg-amber-weak px-3 py-2 text-[13px] text-amber">Connect your bank account below first. Scan &amp; Go customers pay on their phone.</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-4">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="Scan and Go QR code" className="h-36 w-36 rounded-lg border border-border bg-white p-1" />
          ) : (
            <div className="h-36 w-36 animate-pulse rounded-lg bg-hover" />
          )}
          <div className="flex flex-col gap-2">
            <button onClick={printSign} disabled={!qr} className="h-9 rounded-[8px] bg-accent px-4 text-[13px] font-semibold text-white disabled:opacity-50">
              Print sign
            </button>
            <a href={qr ?? undefined} download="scan-and-go-qr.png" className="text-[12.5px] font-semibold text-accent-text">
              Download QR image
            </a>
            <a href={link} target="_blank" rel="noreferrer" className="text-[12.5px] font-semibold text-text-2">
              Try it yourself
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
