import { createRequire } from "node:module";
import { join } from "node:path";
import type { NextConfig } from "next";

type BuildValues = {
  commit: string | null;
  repo: string | null;
  branch: string | null;
  from: "file" | "git" | "none";
  switches: string[];
  gitPresent: boolean;
};

const NO_BUILD_VALUES = { BUILD_COMMIT: "", BUILD_REPO: "", BUILD_BRANCH: "", BUILD_FROM: "", BUILD_SWITCHES: "" };
let buildLinePrinted = false;

/**
 * This build's commit, repo, branch and switch names for Work's delivery line (ADR-0038), baked
 * in as BUILD_* and read on the server only (src/lib/work/delivery/copy.ts; a test keeps client
 * code from reaching it). The helper is loaded with require inside try, never a static import, so a
 * helper that can't load gives empty values and the config still loads. Under Vitest it is empty
 * and runs no git. Prints one line a process when building for production, saying where the
 * commit came from.
 */
function buildEnv(): Record<string, string> {
  if (process.env.VITEST) return { ...NO_BUILD_VALUES };
  try {
    const helper = createRequire(join(process.cwd(), "package.json"))("./scripts/lib/build-values.mjs") as { buildValues: () => BuildValues };
    const v = helper.buildValues();
    if (!buildLinePrinted && process.env.NODE_ENV === "production") {
      buildLinePrinted = true;
      console.log(`[build] commit from ${v.from}, .git ${v.gitPresent ? "there" : "missing"}`);
    }
    return {
      BUILD_COMMIT: v.commit ?? "",
      BUILD_REPO: v.repo ?? "",
      BUILD_BRANCH: v.branch ?? "",
      BUILD_FROM: v.from,
      BUILD_SWITCHES: v.switches.join(","),
    };
  } catch {
    return { ...NO_BUILD_VALUES };
  }
}

/**
 * Turns on the NEXT_PUBLIC_* switches the deployment lists in SWITCHES_ON (ADR-0047,
 * src/lib/switches/expand.mjs) before Next inlines them into the page, which happens after this
 * file loads. src/instrumentation.ts turns on every listed switch when the server starts. Skipped
 * under Vitest. When the list names switches but can't be read, the build stops: a build with
 * every switch quietly off is the failure this exists to prevent.
 */
function expandSwitchList(): void {
  if (process.env.VITEST || !process.env.SWITCHES_ON?.trim()) return;
  const load = createRequire(join(process.cwd(), "package.json"));
  const { buildSwitchLine, expandSwitches, isBuiltInSwitch, SWITCH_LINE_PRINTED } = load("./src/lib/switches/expand.mjs") as typeof import("./src/lib/switches/expand.mjs");
  const { switches } = load("./src/lib/switches/switches.json") as { switches: { name: string }[] };
  const names = new Set(switches.map((s) => s.name));
  // Only the switches built into the page; the server turns the rest on when it starts
  // (src/instrumentation.ts), as their RUNTIME-only entries did.
  const result = expandSwitches(process.env, [...names].filter(isBuiltInSwitch));
  // Say it once, in the first production process that loads this file: App Hosting's adapter loads
  // it before `next build`, and build workers load it again, all with the values already set.
  if (process.env[SWITCH_LINE_PRINTED] || process.env.NODE_ENV !== "production") return;
  const line = buildSwitchLine(process.env, result, names);
  if (!line) return;
  process.env[SWITCH_LINE_PRINTED] = "1";
  console.log(line);
}

expandSwitchList();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Build values, not settings: see buildEnv. Next inlines them into any bundle that reads them.
  env: buildEnv(),
  experimental: {
    // Load each route when it is first asked for, not every route at start. Next 15 preloads
    // them all by default, which filled a 512 MiB instance within seconds of "Ready". Measured on
    // a production build with `next start`, 60 s after calling 5 routes: about 480 MiB with
    // preloading on and 164 MiB with it off (heapUsed about 380 against 115 MiB; 2,144 modules
    // loaded against 1,186). The cost: a route's first call is slower (an admin API took 330 to
    // 390 ms against 7 to 12 ms). Read at build time for the standalone server, so a change here
    // needs a new build.
    preloadEntriesOnStart: false,
  },
  // firebase-admin + the BigQuery client are server-only; never bundle them for
  // the browser. @google-cloud/bigquery is loaded lazily by the analytics layer
  // (only when ANALYTICS_BQ_ENABLED), but mark it external so the build never
  // tries to bundle its native/transitive deps.
  // wawoff2 unpacks WOFF2 brand fonts for the image renderer; its Emscripten build expects to be
  // loaded by Node as is.
  // @google-cloud/firestore (9.x, pipelines) is the brand search index's own client.
  serverExternalPackages: ["firebase-admin", "@google-cloud/firestore", "@google-cloud/bigquery", "wawoff2"],
  // The image renderer reads the bundled open-licence fonts from disk, and the legal pages read a
  // deployment's own legal/*.md; make sure every server bundle carries them.
  // Trace ALL of public/, not only the fonts. Tracing one folder of public/ makes Next create
  // .next/standalone/public holding just that folder, and older App Hosting Next.js adapters
  // (14.0.21 and before) skip copying public/ when it already exists there. Every other public
  // file (the share image, the logo, connector marks, the Sign in with Google button) then
  // answered 404 in production from 19 Oct 2026. Tracing the whole folder works with any adapter.
  outputFileTracingIncludes: { "/**": ["./public/**/*", "./legal/*.md"] },
  // Put every page's <title>, description, canonical and hreflang tags in <head> for
  // every visitor. By default Next streams them into <body> on dynamic pages unless the
  // user agent is on its short bot list, which misses AI crawlers (GPTBot, ClaudeBot,
  // PerplexityBot) and Googlebot itself.
  htmlLimitedBots: /.*/,
  // With SKIP_BUILD_CHECKS=true (apphosting.yaml sets it for builds only), `next build` skips its
  // own type check and lint. On 13 Dec 2026 the type check passed the 4 GB Node heap that App
  // Hosting's build machine (about 8 GB) can give it, and the dev build stopped with "JavaScript
  // heap out of memory". CI runs `npm run typecheck`, `npm run lint` and a full `next build` with
  // both checks on every pull request, so nothing reaches dev or main unchecked. Anywhere else
  // (your own machine, CI) the checks run as before.
  typescript: { ignoreBuildErrors: process.env.SKIP_BUILD_CHECKS === "true" },
  eslint: { ignoreDuringBuilds: process.env.SKIP_BUILD_CHECKS === "true" },
  // Security headers applied to every response. The public landing pages and
  // the admin portal both inherit these baseline protections.
  async headers() {
    const baseline = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // Keep the opener handle to popups we open so Firebase Auth's
      // signInWithPopup can poll popup.closed without the browser blocking the
      // call (the repeated "Cross-Origin-Opener-Policy would block the
      // window.closed call" console warnings). Ignored for iframed documents,
      // so it leaves the framable /embed widget unaffected.
      { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
      {
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      },
    ];
    // Permissions-Policy is per-surface: only the public waitlist pages, the
    // embeddable widget and the admin welcome page (Talk with Vizzy) may use the
    // microphone (Gemini Live voice). Everything else keeps it disabled. Sources
    // below are mutually exclusive so a single Permissions-Policy lands on every
    // route (no duplicate/conflicting header):
    // scripts/config/permissions-policy.test.ts checks it with Next's own matcher.
    const noDevices = {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    };
    const micSelf = {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(self), geolocation=()",
    };
    const lockedFrame = [
      { key: "X-Frame-Options", value: "DENY" },
      // Baseline CSP. A full nonce-based default-src/script-src policy lands in
      // Phase 1. No connect-src directive → the wss://generativelanguage.googleapis.com
      // Live connection is permitted; add connect-src for *.googleapis.com if a
      // stricter CSP is introduced — plus www.googletagmanager.com (script-src)
      // and *.google-analytics.com (connect-src) for Google Analytics.
      {
        key: "Content-Security-Policy",
        value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
      },
    ];
    return [
      {
        // Public hosted waitlist pages — mic enabled for the voice conversation.
        source: "/waitlist/:path*",
        headers: [...baseline, ...lockedFrame, micSelf],
      },
      {
        // Admin-only live preview for the Embed & Design builder. Same-origin
        // framable (the builder iframes it); X-Frame-Options SAMEORIGIN + CSP
        // frame-ancestors 'self'. Free-text branding params are safe here because
        // the route is admin-gated (requireAdminContext) — unlike the public
        // /embed route. Lives outside /admin so the frame is free of admin chrome.
        source: "/admin-preview/:campaignId",
        headers: [
          ...baseline,
          noDevices,
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
          },
        ],
      },
      {
        // The marketing homepage dogfoods its own same-origin /embed widget.
        // Permissions-Policy is hierarchical: microphone=() on this top-level doc
        // would disable the mic for the framed widget too, breaking the post-signup
        // voice conversation. microphone=(self) lets this origin delegate the mic to
        // its same-origin embed iframe (which carries allow="microphone" + its own
        // microphone=(self)). Still (self) — no third-party origin gains mic access.
        source: "/",
        headers: [...baseline, ...lockedFrame, micSelf],
      },
      {
        // Talk with Vizzy: the only admin page that may use the microphone. The
        // exact path only: the questions and Learned pages under it keep it off.
        // The page loads itself once when it arrives by a soft navigation, since
        // the header belongs to the document (WelcomeScreen.tsx).
        source: "/admin/welcome",
        headers: [...baseline, ...lockedFrame, micSelf],
      },
      {
        // Every route EXCEPT the embed widget, the waitlist pages, the admin
        // preview frame, the welcome page and the homepage (all handled above).
        // The negative lookahead also skips /embed.js; `admin/welcome/?$` skips
        // that exact page only (Next also matches it with a trailing slash); the
        // trailing `.+` (not `.*`) excludes the bare homepage `/`, which has its
        // own mic-enabled rule above.
        source: "/((?!embed|waitlist|admin-preview/[^/]+|admin/welcome/?$).+)",
        headers: [...baseline, ...lockedFrame, noDevices],
      },
      {
        // The embeddable widget must be framable on any customer site. It only
        // exposes what is already public on /waitlist/<id>, and the write path
        // is guarded by reCAPTCHA + double opt-in. X-Frame-Options is dropped
        // (it cannot express an allow-any), leaving CSP frame-ancestors to do
        // the work.
        // TODO(later, gated on real third-party tenants): replace `*` with a
        // per-tenant embed allowlist. NOT tenant.allowedOrigins (those are the
        // tenant's own Host-routing domains) — needs a dedicated field + Node
        // middleware (this headers() block is static). See DECISIONS.md "Open
        // items carried forward" and docs/self-host.md ("Embed the waitlist on another site").
        source: "/embed/:path*",
        headers: [
          ...baseline,
          // microphone=(self) so the post-signup Gemini Live voice conversation
          // works inside the framed widget. (self) permits only the embed's own
          // origin — the parent still has to delegate via the iframe `allow`
          // attribute in /embed.js, and the customer's host page must itself
          // permit the mic. Server-side the conversation stays feature-gated on
          // campaign.aiConversation.enabled (conversation/token route).
          micSelf,
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors *; object-src 'none'; base-uri 'self'",
          },
        ],
      },
      {
        // A link only list's page (an investor updates list, RAISE_UPDATES_ENABLED: id "ul-" and 20
        // letters and digits): kept out of search by header as well as by its page tag, and sends
        // no Referer, so its private address never leaks to the sites it links to.
        source: "/waitlist/:id(ul-[a-z0-9]{20})/:rest*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // Invite links (/invite/<signed token>, nav v2 phase 4) redirect to the
        // customer's product: send no Referer at all. Listed last so it overrides
        // the catch-all's Referrer-Policy (the last matching rule wins per key).
        source: "/invite/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // A sign-up link's page (/start/<token>, SIGNUP_LINKS_ENABLED): its address lets somebody new
        // in, so it is kept out of search, and a Referer names this site alone. Some is needed: people
        // sign in to Google here, and a Firebase browser key kept to a site's own address refuses none.
        source: "/start/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "strict-origin" },
        ],
      },
      {
        // An investor's data room page (/room/r-..., RAISE_ROOM_LINKS_ENABLED): its address is the
        // only key, so it is kept out of search, sends no Referer to the files it links to and runs no
        // script. The route sets the same headers; listed after the catch-all so these win.
        source: "/room/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          // No script, its own inline style, images from this site only (the brand's logo), a form only
          // back to this site (Ask the room's question box), never framed.
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
          },
        ],
      },
      {
        // The email web fonts (public/email-fonts/). Fonts are fetched in CORS
        // mode, from inboxes and from the Email style page's sandboxed preview (an
        // opaque origin), so any origin may load them. Every filename carries a
        // version, so a file never changes under its name.
        source: "/email-fonts/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default nextConfig;
