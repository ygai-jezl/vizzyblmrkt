import { setTimeout as sleep } from "node:timers/promises";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from "playwright";
import { openGate, type Gate } from "./gate";
import { isHostPublic } from "./ssrf";
import { scraperUserAgent } from "./config";

/**
 * Headless rendering for JavaScript-rendered (SPA) sites — the static fetch path in
 * sources/web.ts only sees server HTML, so a client-rendered page yields nothing.
 * Used as a FALLBACK when static extraction is thin. One Chromium instance is reused
 * across a crawl (launched lazily, closed in web.ts's finally).
 *
 * SECURITY (SSRF): a browser would otherwise load whatever a page asks for, including a
 * planted request to an internal address or the cloud's metadata server. Two screens, https
 * only and public hosts only, both by the rules in ssrf.ts:
 * - the route handler below, which also drops the asset types that never hold text (a big
 *   speed-up). It is a first look only: Playwright never asks it about the next hop of a
 *   redirect or a socket;
 * - the gate (gate.ts), the browser's proxy and its only way out, which does see them.
 * Runs --no-sandbox (Cloud Run has no user namespaces), which these compensate for.
 */

// Asset types that never contribute text — block them (SSRF surface + load speed).
const BLOCKED_TYPES = new Set(["image", "media", "font", "stylesheet"]);
export const NAV_TIMEOUT_MS = 20_000;
export const IDLE_TIMEOUT_MS = 8_000;
const HYDRATE_SETTLE_MS = 600;
/** Reading the page back waits for its scripts, and one that never stops would hold it for good. */
const READ_TIMEOUT_MS = 10_000;

interface Launched {
  browser: Browser;
  gate: Gate;
}

let launched: Promise<Launched> | null = null;

async function launch(): Promise<Launched> {
  const gate = await openGate();
  try {
    const browser = await chromium.launch({
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        // Calls between browsers (WebRTC) go out over UDP, past any proxy, unless they are told not to.
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
      // Chromium goes straight to this machine and to 169.254.0.0/16, proxy or not, without that bypass rule.
      proxy: { server: gate.url, bypass: "<-loopback>" },
    });
    return { browser, gate };
  } catch (err) {
    await gate.close();
    throw err;
  }
}

function getBrowser(): Promise<Launched> {
  launched ??= launch().catch((err: unknown) => {
    // Once a crawl, not once a page: every page its scripts write is missing from here on.
    console.warn("[knowledge-scraper] no headless browser, so pages written by scripts are skipped:", err instanceof Error ? err.message.slice(0, 300) : err);
    throw err;
  });
  return launched;
}

/** Close the shared browser and its gate (call in the crawl's finally). Safe to call when unused. */
export async function closeBrowser(): Promise<void> {
  if (!launched) return;
  const p = launched;
  launched = null;
  const up = await p.catch(() => null);
  if (!up) return;
  await up.browser.close().catch(() => {});
  await up.gate.close();
}

/**
 * A browser window of its own for one page, which screens everything the page goes on to ask for.
 * Throws when there is no browser.
 */
export async function openWindow(options: BrowserContextOptions = {}, leftOut: ReadonlySet<string> = BLOCKED_TYPES): Promise<BrowserContext> {
  const { browser } = await getBrowser();
  const context = await browser.newContext({ userAgent: scraperUserAgent(), javaScriptEnabled: true, ...options });
  await context.route("**/*", async (route) => {
    const req = route.request();
    if (leftOut.has(req.resourceType())) return route.abort();
    try {
      const u = new URL(req.url());
      if (u.protocol !== "https:") return route.abort();
      if (!(await isHostPublic(u.hostname))) return route.abort();
      return route.continue();
    } catch {
      return route.abort();
    }
  });
  return context;
}

/**
 * Render `url` with a headless browser (executes JS) and return the fully-rendered
 * HTML, or null on timeout/failure. The caller has already SSRF-screened `url`; this
 * additionally screens everything the page goes on to ask for.
 */
export async function renderPage(url: string): Promise<string | null> {
  let context;
  try {
    context = await openWindow();
  } catch {
    return null; // browser failed to launch (e.g. missing chromium) — degrade to static
  }
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    // Best-effort wait for the SPA to fetch + render, then a short hydration settle.
    await page.waitForLoadState("networkidle", { timeout: IDLE_TIMEOUT_MS }).catch(() => {});
    await page.waitForTimeout(HYDRATE_SETTLE_MS);
    // Its scripts may have led it somewhere the gate refused: that is no page, not an empty one.
    if (!page.url().startsWith("https:")) return null;
    return await Promise.race([page.content(), sleep(READ_TIMEOUT_MS, null, { ref: false })]);
  } catch {
    return null;
  } finally {
    await context.close().catch(() => {});
  }
}
