import type { Metadata } from "next";
import { CURRENT_TERMS_VERSION } from "@/lib/terms";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Inventra collects, uses and protects your business and customer data.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-[680px] px-8 py-14 text-text">
      <h1 className="mb-1.5 text-2xl font-bold tracking-tight">Privacy Policy</h1>
      <p className="mb-6 text-[12.5px] text-muted">
        Version {CURRENT_TERMS_VERSION} — Royal Inventra (web and mobile)
      </p>

      <div className="space-y-6 leading-relaxed text-text-2">
        <p>
          Royal Inventra (&quot;we&quot;, &quot;us&quot;) provides inventory and point-of-sale
          software for businesses, available on the web and as a mobile app. This policy
          explains what data we collect, why, and how it&apos;s handled, across both.
        </p>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Information we collect</h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>Account information:</strong> your name, email address, and password
              (handled by our authentication provider, Supabase — we never see or store your
              plaintext password). If you sign in with Google, we receive your name and email
              from Google.
            </li>
            <li>
              <strong>Business information:</strong> your business name, contact email, country,
              and the operational data you or your team enter — products, stock levels, sales,
              customers, suppliers, expenses, and similar records needed to run the app.
            </li>
            <li>
              <strong>Payment information:</strong> subscription billing is processed by Paystack.
              We never receive or store your full card number — only a card brand, last 4 digits,
              and expiry date, for display purposes (e.g. &quot;Visa ending 4242&quot;).
            </li>
            <li>
              <strong>Device permissions (mobile app):</strong> camera access, used only to scan
              barcodes and take product photos when you choose to; photo library access, used
              only when you choose to attach an existing photo to a product. Neither is accessed
              in the background.
            </li>
            <li>
              <strong>Push notification token:</strong> if you enable notifications on the mobile
              app, we store a device token (via Expo/Firebase) so we can deliver alerts like low
              stock warnings or team approval requests. This token is removed when you sign out.
            </li>
            <li>
              <strong>Usage and security logs:</strong> sign-in timestamps, IP address at the time
              of legal-terms acceptance, and an audit trail of account actions (e.g. who edited a
              product or recorded a sale), used for security and account recovery.
            </li>
            <li>
              <strong>Website and app analytics:</strong> the pages you visit on our website, the
              site that referred you, your device type and browser, and your approximate location
              (country, region and city) derived by our hosting provider from your connection. We
              do not store your IP address for analytics. A random visitor ID is kept in your
              browser&apos;s local storage (not a cookie) to count unique visits, and is not shared
              with anyone. When you are signed in, visits are linked to your account. The mobile
              app records a random install ID, app version, device model and approximate location
              when it opens. Browsers sending a &quot;Do Not Track&quot; signal are not tracked.
            </li>
            <li>
              <strong>API Platform:</strong> if you use our developer APIs, we log each request
              (time, endpoint, status and key used) for billing, rate limiting and support. For
              identity-verification requests we keep only a masked ID number and the match result,
              never the returned personal details. Data you send through the APIs (for example
              SMS recipients, documents or loyalty members) is processed on your behalf and kept
              until you delete it.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">How we use this information</h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>To operate the core features of the app — inventory, sales, reporting, and team management.</li>
            <li>To authenticate you and keep your account secure, including optional two-factor authentication.</li>
            <li>To process subscription payments and send billing-related emails.</li>
            <li>To send notifications you&apos;ve enabled (stock alerts, approvals, account activity).</li>
            <li>To investigate and prevent fraud, abuse, or unauthorized access.</li>
            <li>To understand how many people visit our website and use our app, and from where, so we can improve them.</li>
            <li>To send business owners product announcements and reminders. Every such email has an unsubscribe link; account and billing emails are not affected.</li>
            <li>To run online shops: customers&apos; names, phone numbers, emails and delivery addresses are shared with the business they order from so it can fulfil the order.</li>
          </ul>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Who we share data with</h2>
          <p className="mb-1.5">
            We don&apos;t sell your data. We share the minimum necessary with the service
            providers that make the app work:
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li><strong>Supabase</strong> — database hosting and authentication.</li>
            <li><strong>Paystack</strong> — payment processing for subscriptions.</li>
            <li><strong>Resend</strong> — transactional email delivery (receipts, alerts, account notices).</li>
            <li><strong>Expo / Google Firebase Cloud Messaging</strong> — push notification delivery on the mobile app.</li>
            <li><strong>Vercel</strong> — web application hosting, and the approximate location used in our analytics.</li>
            <li>
              <strong>Google AdMob</strong> — shows advertising to Free plan users of the mobile app.
              Google may collect your device&apos;s advertising ID, IP address and app usage to
              deliver and measure ads. You can reset or delete your advertising ID in your
              device settings, and where the law requires it we ask for your consent first.
            </li>
            <li>
              <strong>Google AdSense</strong> — shows advertising on our public website pages (the
              home, About and Download pages). Third parties, including Google, use cookies to
              serve ads based on your visits to this site and other sites on the internet. Google&apos;s
              use of advertising cookies lets it and its partners serve ads to you based on your
              visit to this and other sites. You can opt out of personalised advertising in{" "}
              <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-text">Google Ads Settings</a>
              , or learn more at{" "}
              <a href="https://www.aboutads.info" target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-text">aboutads.info</a>
              . If you are in the European Economic Area, the United Kingdom or Switzerland, we ask
              for your consent before ads use cookies or similar technologies, and you can change
              your choice at any time. Ads are not shown inside the Royal Inventra app on the web,
              on sign-in or payment pages, or on a business&apos;s online shop.
            </li>
            <li>
              <strong>API Platform providers</strong>, only when you call the matching API: Termii
              and Africa&apos;s Talking (SMS and voice), Dojah, Prembly and Smile ID (identity
              verification, including face and ID document checks, which need the person&apos;s
              consent; photos are not stored), VTpass (bill payments), Shipbubble (shipping),
              Anthropic and OpenAI (AI features), ExchangeRate-API (currency rates) and Paystack
              (payments). WhatsApp, Google Maps, Cloudinary and Firebase are used only through an
              account you connect yourself, and your credentials are stored encrypted.
            </li>
          </ul>
          <p className="mt-1.5">
            Each of these processes data only on our behalf and under their own security and
            privacy commitments. If your organization is on a team plan, your name, role, and
            activity within that organization are visible to your organization&apos;s admins/owner,
            as needed for them to manage their own business.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Data retention and deletion</h2>
          <p>
            We retain your data for as long as your account is active. If you close your account
            or request deletion, we delete your personal account data within a reasonable period,
            except where we&apos;re required to retain records (e.g. billing history) for legal or
            accounting purposes. To request deletion, use our{" "}
            <a href="/delete-account" className="font-semibold text-accent-text">
              account deletion page
            </a>{" "}
            or contact us using the details below.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Your rights under the Nigeria Data Protection Act</h2>
          <p>
            We handle personal data in line with the Nigeria Data Protection Act 2023 (NDPA) and the
            General Application and Implementation Directive (GAID 2025) of the Nigeria Data
            Protection Commission (NDPC). You have the right to:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>access your data and get a copy of it;</li>
            <li>correct data that is wrong or incomplete;</li>
            <li>have your data deleted when we no longer need to keep it;</li>
            <li>object to, or ask us to restrict, how we use it, including for marketing;</li>
            <li>withdraw your consent at any time (this doesn&apos;t affect what was done before);</li>
            <li>receive your data in a common format to move it to another service;</li>
            <li>complain to the Nigeria Data Protection Commission (NDPC) at ndpc.gov.ng.</li>
          </ul>
          <p className="mt-2">
            You can access, correct, or export most of your data directly within the app
            (Settings). For anything else, email privacy@royalinventra.com.ng from the email on
            your account; we reply within 30 days. Please tell us first if you are unhappy, so we
            can put it right.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Security</h2>
          <p>
            Data is encrypted in transit (HTTPS/TLS). Access to your organization&apos;s data is
            enforced at the database level (row-level security), so accounts can only see data
            belonging to their own organization. Passwords are hashed and never stored in plain
            text. Optional two-factor authentication is available for extra account protection.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Children&apos;s privacy</h2>
          <p>
            Royal Inventra is a business tool and is not directed at, or knowingly used to
            collect data from, children under 13.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Changes to this policy</h2>
          <p>
            If we make material changes to this policy, we&apos;ll update the version date above
            and, where required, ask you to re-accept it.
          </p>
        </section>

        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Contact us</h2>
          <p>
            Questions about this policy or your data? Email{" "}
            <a href="mailto:privacy@royalinventra.com.ng" className="font-semibold text-accent-text">
              privacy@royalinventra.com.ng
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
}
