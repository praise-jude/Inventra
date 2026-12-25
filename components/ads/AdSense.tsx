import Script from "next/script";

// Google AdSense (auto ads). Rendered only by the public marketing pages
// (/, /about, /download) so the script never loads in the dashboard, login,
// signup, payment screens or a shop's storefront. Google's own consent
// message for the EEA, UK and Switzerland (a Google-certified CMP) is shown
// by this same script once it is switched on in AdSense > Privacy &
// messaging. next.config.ts allows Google's ad domains on these pages only.
const ADSENSE_CLIENT = "ca-pub-4454398586935839";

export function AdSense() {
  return (
    <Script
      id="adsense"
      async
      strategy="lazyOnload" // after the page has loaded, so ads never slow the first view
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
      crossOrigin="anonymous"
    />
  );
}
