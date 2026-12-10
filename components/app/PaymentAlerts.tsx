"use client";

import { useEffect } from "react";
import { useToast } from "@/components/app/ToastProvider";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { createClient } from "@/lib/supabase/client";

// Anywhere in the app: "💰 ₦5,000 received from …" the moment a transfer or
// QR payment lands in this business's account (row-level security limits
// each member to their own business's payments).
export function PaymentAlerts({ orgId }: { orgId: string }) {
  const flash = useToast();
  const { format: formatMoney } = useWorkspace();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`payment-alerts:org:${orgId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "incoming_transfers", filter: `org_id=eq.${orgId}` }, (payload) => {
        const p = payload.new as { amount?: number | string; sender_name?: string | null; channel?: string };
        const how = p.channel === "qr" ? "by QR code" : "by transfer";
        flash(`💰 ${formatMoney(Number(p.amount ?? 0))} received ${how}${p.sender_name ? ` from ${p.sender_name}` : ""}`);
        if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
        try {
          const ctx = new AudioContext();
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.frequency.value = 880;
          g.gain.setValueAtTime(0.15, ctx.currentTime);
          g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
          o.connect(g).connect(ctx.destination);
          o.start();
          o.stop(ctx.currentTime + 0.35);
        } catch {
          /* sound is a nice-to-have */
        }
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [orgId, flash, formatMoney]);

  return null;
}
