/**
 * Google Analytics 4 (gtag.js) for the public YouGrow site. Pure + client-safe,
 * so the <GoogleAnalytics> client component and the tests share it.
 *
 * Off unless NEXT_PUBLIC_GA_ENABLED is "true" (listed "false" in apphosting.yaml)
 * and NEXT_PUBLIC_GA_MEASUREMENT_ID is set. NEXT_PUBLIC_GA_DEBUG_MODE sends hits to
 * DebugView, so a test deployment's hits stay out of reports.
 *
 * Consent Mode v2: storage is denied by default in the EEA, UK and Switzerland
 * (Google then sends cookieless pings only) and analytics-only storage is granted
 * elsewhere. Ad storage is denied everywhere — we don't run Google Ads from here.
 * A consent banner would call gtag('consent', 'update', …) on opt-in.
 *
 * Its cookies stay on this exact address (`cookie_domain: 'none'`). By default Google sets them for
 * the whole domain, so any page on an address under it could read them, and brands' own pages can
 * live there (SITES_HOSTING_ENABLED). The older copies set for this address and all under it are
 * cleared on the next visit, so a returning visitor counts as new once. On an address such as
 * app.example.com, ones set for example.com stay: they may belong to a site there.
 */

/** GA4 measurement IDs are `G-` + uppercase alphanumerics. */
const MEASUREMENT_ID = /^G-[A-Z0-9]{4,20}$/;

export interface GaConfig {
  measurementId: string;
  debugMode: boolean;
}

/**
 * The GA config for this build, or null when GA is off. NEXT_PUBLIC_* are
 * inlined at BUILD, so each must be read by its literal name. The ID is
 * validated because it's interpolated into an inline <script>.
 */
export function gaConfig(): GaConfig | null {
  if (process.env.NEXT_PUBLIC_GA_ENABLED !== "true") return null;
  const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() ?? "";
  if (!MEASUREMENT_ID.test(measurementId)) return null;
  return { measurementId, debugMode: process.env.NEXT_PUBLIC_GA_DEBUG_MODE === "true" };
}

/**
 * Only our own public pages are measured. Everything else is out of scope:
 * /embed runs inside customers' sites, /waitlist pages belong to tenants,
 * /unsubscribe links carry tokens, and /admin is the signed-in product.
 */
/** The public site's other pages: stages, features, and the site in another language (/es, /fr/loop/plan). */
function isSitePath(pathname: string): boolean {
  return /^(?:\/(?:es|fr|de|ja|ar))?(?:\/(?:loop|features)\/[a-z-]+)?\/?$/.test(pathname) && pathname !== "";
}

export function isGaTrackedPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/developers" ||
    pathname.startsWith("/developers/") ||
    isSitePath(pathname)
  );
}

/** EU member states + Iceland, Liechtenstein, Norway (EEA), the UK and Switzerland. */
export const CONSENT_REQUIRED_REGIONS = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "IS", "LI", "NO", "GB", "CH",
];

const ALL_DENIED = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
};

/**
 * Clears the `_ga` cookies an earlier version set for this address and everything under it. A cookie
 * kept to this address alone has the same name and is a different cookie, so it stays. Only this
 * exact host's: a wider one (an app at app.example.com whose cookie is on example.com) may belong to
 * the owner's other sites.
 */
const CLEAR_SHARED_COOKIES =
  "(function(){document.cookie.split(';').forEach(function(c){var n=c.split('=')[0].trim();" +
  "if(/^_ga(_|$)/.test(n))document.cookie=n+'=; path=/; domain='+location.hostname+'; expires=Thu, 01 Jan 1970 00:00:00 GMT';});})();";

/**
 * The inline bootstrap: the shared cookies cleared first, then consent defaults BEFORE config, as Google requires. The
 * region-specific default wins over the global one for those regions.
 * debug_mode is omitted (not `false`) outside debug — any value enables it.
 */
export function gaBootstrapScript({ measurementId, debugMode }: GaConfig): string {
  if (!MEASUREMENT_ID.test(measurementId)) throw new Error("invalid GA measurement ID");
  const settings = `{ cookie_domain: 'none'${debugMode ? ", debug_mode: true" : ""} }`;
  return [
    CLEAR_SHARED_COOKIES,
    "window.dataLayer = window.dataLayer || [];",
    "function gtag(){dataLayer.push(arguments);}",
    `gtag('consent', 'default', ${JSON.stringify({ ...ALL_DENIED, region: CONSENT_REQUIRED_REGIONS })});`,
    `gtag('consent', 'default', ${JSON.stringify({ ...ALL_DENIED, analytics_storage: "granted" })});`,
    "gtag('js', new Date());",
    `gtag('config', '${measurementId}', ${settings});`,
  ].join("\n");
}
