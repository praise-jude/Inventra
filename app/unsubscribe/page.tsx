import { createAdminClient } from "@/lib/supabase/admin";
import { validUnsubscribeToken } from "@/lib/marketing-email";

export const metadata = { title: "Unsubscribe", robots: { index: false } };
export const dynamic = "force-dynamic";

type Search = { e?: string; t?: string; done?: string };

// The opt-out happens on a button press (POST), not on page load, because
// email security scanners open every link in a message.
async function unsubscribe(formData: FormData) {
  "use server";
  const email = String(formData.get("e") ?? "").toLowerCase();
  if (email && validUnsubscribeToken(email, String(formData.get("t") ?? ""))) {
    await createAdminClient().from("email_opt_outs").upsert({ email });
  }
  const { redirect } = await import("next/navigation");
  redirect("/unsubscribe?done=1");
}

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { e = "", t = "", done } = await searchParams;
  const valid = !!e && validUnsubscribeToken(e, t);
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg p-4 text-text">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-center">
        {done ? (
          <>
            <h1 className="text-[20px] font-bold">You&apos;re unsubscribed</h1>
            <p className="mt-2 text-[14px] text-text-2">You won&apos;t get announcements or reminders from us. Account and billing emails will still reach you.</p>
          </>
        ) : valid ? (
          <form action={unsubscribe}>
            <h1 className="text-[20px] font-bold">Unsubscribe from Inventra emails?</h1>
            <p className="mt-2 break-all text-[14px] text-text-2">{e}</p>
            <input type="hidden" name="e" value={e} />
            <input type="hidden" name="t" value={t} />
            <button className="mt-4 h-11 rounded-[10px] bg-accent px-5 text-[14px] font-semibold text-white">Unsubscribe</button>
          </form>
        ) : (
          <h1 className="text-[18px] font-bold">This unsubscribe link isn&apos;t valid</h1>
        )}
      </div>
    </main>
  );
}
