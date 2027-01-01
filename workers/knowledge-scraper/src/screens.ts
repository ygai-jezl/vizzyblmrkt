/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { BrowserContext, Page } from "playwright";
import { closeBrowser, IDLE_TIMEOUT_MS, NAV_TIMEOUT_MS, openWindow } from "./render";
import { assertPublicUrl } from "./ssrf";

/**
 * "Paste a link" under Show Vizzy your product (JOB_KIND=screens): a picture of one public page, as
 * people first see it, at a computer's size and a phone's. It is told the page and a one-time address
 * for each file, and not whose they are: it opens no database, and has no access to the bucket.
 * src/lib/tenant/waitingScreens.ts in the app makes the addresses and reads what is put there.
 *
 * The page is a stranger's, so it is opened like every other one: public https hosts only, through the
 * gate (render.ts), with its pictures, fonts and styles this time.
 */

/** Keep the densities in step with SCREEN_DENSITY in the app. */
const SIZES = {
  computer: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
} as const;
type Size = keyof typeof SIZES;

/** Sound and film never show in a picture, and can take for ever to load. */
const LEFT_OUT = new Set(["media"]);
/** Fonts and the last of its pictures, once the page has gone quiet. */
const SETTLE_MS = 1_500;
const PICTURE_TIMEOUT_MS = 20_000;
/**
 * However long each step may take, a page gets this long in all. One whose scripts never stop answers
 * nothing, not even to be closed, and somebody is waiting to be told. Well within ANSWERS_WITHIN_MS in the app.
 */
const PAGE_TIMEOUT_MS = 75_000;
const CLOSE_TIMEOUT_MS = 5_000;
const within = <T>(ms: number, what: Promise<T>, otherwise: T): Promise<T> => Promise.race([what, sleep(ms, otherwise, { ref: false })]);
const PUT_TIMEOUT_MS = 30_000;

const Address = z.string().url();
const PutAtSchema = z.object({ computer: Address, phone: Address, result: Address });
export type PutAt = z.infer<typeof PutAtSchema>;

/** Why there is no picture: the page couldn't be opened, or its site answered no. */
export type Problem = "cant_open" | "refused";

export function readScreensEnv(env: NodeJS.ProcessEnv = process.env): { url: string; putAt: PutAt } {
  return { url: z.string().min(1).parse(env.PAGE_URL), putAt: PutAtSchema.parse(JSON.parse(env.PUT_AT ?? "null")) };
}

export async function runScreens({ url, putAt }: { url: string; putAt: PutAt } = readScreensEnv(), put: typeof putFile = putFile): Promise<void> {
  const sizes = Object.keys(SIZES) as Size[];
  const taken = await assertPublicUrl(url)
    .then(({ href }) => Promise.all(sizes.map((size) => within<Taken>(PAGE_TIMEOUT_MS, take(href, size), { problem: "cant_open" }))))
    .catch((err: unknown) => {
      console.warn("[knowledge-scraper] no picture:", err instanceof Error ? err.message.slice(0, 300) : err);
      return [] as Taken[];
    })
    .finally(() => within(CLOSE_TIMEOUT_MS, closeBrowser(), undefined));
  let title = "";
  let problem: Problem | null = "cant_open";
  for (const [i, one] of taken.entries()) {
    if ("problem" in one) {
      if (problem) problem = one.problem === "refused" ? "refused" : problem;
      continue;
    }
    try {
      await put(putAt[sizes[i]!], one.picture, "image/png");
      title ||= one.title;
      problem = null;
    } catch (err) {
      console.warn(`[knowledge-scraper] the picture at a ${sizes[i]}'s size wasn't put away:`, err instanceof Error ? err.message.slice(0, 300) : err);
    }
  }
  // Last, as the app takes the answer to mean that every picture there will be is in.
  await put(putAt.result, JSON.stringify({ title: title.slice(0, 300), ...(problem ? { problem } : {}) }), "application/json");
}

type Taken = { picture: Buffer; title: string } | { problem: Problem };

async function take(url: string, size: Size): Promise<Taken> {
  let context: BrowserContext | undefined;
  try {
    context = await openWindow({ ...SIZES[size], colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: false }, LEFT_OUT);
    const page = await context.newPage();
    const answer = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    if (answer && answer.status() >= 400) return { problem: "refused" };
    await page.waitForLoadState("networkidle", { timeout: IDLE_TIMEOUT_MS }).catch(() => {});
    await page.waitForTimeout(SETTLE_MS);
    // Its scripts may have led it somewhere the gate refused.
    if (!page.url().startsWith("https:")) return { problem: "cant_open" };
    await hideCookieNotice(page).catch(() => {});
    const picture = await page.screenshot({ type: "png", animations: "disabled", caret: "hide", timeout: PICTURE_TIMEOUT_MS });
    return { picture, title: await page.title().catch(() => "") };
  } catch (err) {
    console.warn(`[knowledge-scraper] no picture at a ${size}'s size:`, err instanceof Error ? err.message.slice(0, 300) : err);
    return { problem: "cant_open" };
  } finally {
    await context?.close().catch(() => {});
  }
}

/**
 * Leaves a notice about cookies out of the picture. It is found by what it says, by the button it has to
 * answer it, and by lying over the page, so a bakery's own menu of cookies stays. An app can lie over its
 * own page too, all of it: what leaves nothing to read when it goes isn't a notice, and is put back.
 * Nothing is pressed: nobody here can agree to anything.
 */
function hideCookieNotice(page: Page): Promise<void> {
  return page.evaluate(() => {
    const asks = /\b(accept|agree|allow|consent|reject|decline|manage|got it|ok|okay|akzeptieren|ablehnen|accepter|refuser|aceptar|rechazar|accetta|rifiuta|aceitar|accepteren)\b/i;
    const makers = "#onetrust-consent-sdk, #CybotCookiebotDialog, #usercentrics-root, #usercentrics-cmp-ui, #didomi-host, #axeptio_overlay, #iubenda-cs-banner, [id^='sp_message_container']";
    const isNotice = (box: HTMLElement) => {
      const words = box.innerText ?? "";
      if (words.length >= 3_000 || !/\b(cookies?|RGPD|GDPR|DSGVO)\b/i.test(words)) return false;
      return [...box.querySelectorAll<HTMLElement>("button, [role=button], a, input[type=button], input[type=submit]")].some((one) => {
        const label = one.innerText?.trim() || (one as HTMLInputElement).value || one.getAttribute("aria-label") || "";
        return label.length < 60 && asks.test(label);
      });
    };
    const hide = (box: HTMLElement) => {
      const before = [box.style.getPropertyValue("display"), box.style.getPropertyPriority("display")] as const;
      box.style.setProperty("display", "none", "important");
      if (!document.body.innerText.trim()) box.style.setProperty("display", ...before);
    };
    for (const box of document.querySelectorAll<HTMLElement>(makers)) hide(box);
    const over = [...document.querySelectorAll<HTMLElement>("body *")].filter((box) => /fixed|sticky/.test(getComputedStyle(box).position) && !box.matches("header, nav") && !box.querySelector("nav") && isNotice(box));
    // From the inside out, as a notice can lie on a shade of its own, or in an app that stays.
    for (const box of over.reverse()) if (!box.innerText.trim() || isNotice(box)) hide(box);
  });
}

/** Puts a file at its one-time address in Google Cloud Storage. */
export async function putFile(address: string, file: Buffer | string, type: string): Promise<void> {
  const to = new URL(address);
  // Only ever one of Google's: nothing else has a reason to be handed a file here.
  if (to.protocol !== "https:" || !to.hostname.endsWith(".googleapis.com")) throw new Error("not an address to put a file at");
  const res = await fetch(to, { method: "PUT", headers: { "content-type": type }, body: typeof file === "string" ? file : new Uint8Array(file), redirect: "error", signal: AbortSignal.timeout(PUT_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`the file wasn't taken: ${res.status}`);
}
