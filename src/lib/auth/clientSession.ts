"use client";

import { signOut, type User } from "firebase/auth";
import type { Region } from "@/lib/types/tenant";
import { getClientAuth } from "./firebaseClient";

/**
 * Browser-side session-cookie lifecycle. The server's session cookie is a
 * Firebase session cookie with a hard 5-day expiry that cannot be extended in
 * place — the only keep-alive is re-minting a fresh cookie from the client's
 * persisted Google sign-in (IndexedDB), which survives far beyond 5 days.
 *
 * Two layers use these helpers (wired up by SessionKeeper in the admin shell):
 *  - PROACTIVE: re-mint whenever the last mint is older than REMINT_AFTER_MS,
 *    so an active operator's session slides and never hits the 5-day cliff,
 *    and neither does the brand they switched to, which goes with it.
 *  - REACTIVE: a fetch interceptor catches a 401 from an admin API, re-mints
 *    silently, and replays the rejected call — a stale tab self-heals without
 *    losing canvas state. Only when the silent path fails (no persisted user,
 *    allowlist removal) does the user see a re-auth prompt.
 */

/** Re-mint when the session cookie is older than this (≪ the 5-day TTL). */
export const REMINT_AFTER_MS = 12 * 60 * 60 * 1000;

/** Fired on window when a 401 could not be healed silently. */
export const SESSION_EXPIRED_EVENT = "vzb:session-expired";

const MINT_STAMP_KEY = "vzb.sessionMintedAt";

/**
 * What the door (/api/auth/session) said about this sign-in.
 * - "not_set_up": the account is allowed, but the deployment has no workspace for first-time admins yet.
 * - "email_not_verified": a password account that hasn't typed its emailed code yet.
 * - "google_only": the address gets in only through the domain list, which is Google only.
 * - "sign_in_again": the door removed an account it couldn't trust; sign out, then sign in again.
 * - "address_updated": the door moved a renamed Google admin to their new address, which revoked
 *   this sign-in; sign out, then sign in with Google again.
 * - "brand_stopped": the account's own brand is stopped. /login says so, with its name
 *   (takeStoppedBrand).
 * - "brand_unreadable": the door couldn't check that brand; try again in a minute.
 * - "name_your_brand": a newcomer with a sign-up link that is open. They aren't signed in until they
 *   have made their brand, on the link's own page (goToStartPage).
 * - "link_closed": a newcomer whose link isn't open.
 * - "link_unreadable": the door couldn't check their link; try again in a minute.
 */
export type MintResult =
  | "ok"
  | "forbidden"
  | "not_set_up"
  | "email_not_verified"
  | "google_only"
  | "sign_in_again"
  | "address_updated"
  | "brand_stopped"
  | "brand_unreadable"
  | "name_your_brand"
  | "link_closed"
  | "link_unreadable"
  | "error";

const STOPPED_BRAND_KEY = "vzb.stoppedBrand";
/** The same name in this page's memory, for a browser that keeps no storage. */
let stoppedBrandHere: string | null = null;

/**
 * Keep the name of the stopped brand the door just named, for the next /login in this tab. Never in
 * the address, where a made-up link could put any words on our sign-in page.
 */
function keepStoppedBrand(name: string): void {
  stoppedBrandHere = name;
  try {
    window.sessionStorage.setItem(STOPPED_BRAND_KEY, name);
  } catch {
    // Storage unavailable: the name lasts as long as this page.
  }
}

/** The stopped brand to tell this person about, once: after that, /login is the sign-in page again. */
export function takeStoppedBrand(): string | null {
  let name = stoppedBrandHere;
  stoppedBrandHere = null;
  try {
    name = window.sessionStorage.getItem(STOPPED_BRAND_KEY) ?? name;
    window.sessionStorage.removeItem(STOPPED_BRAND_KEY);
  } catch {
    // Storage unavailable: only this page's own name is left.
  }
  return name;
}

const SIGNUP_LINK_KEY = "vzb.signupLink";
/** The same in this page's memory, for a browser that keeps no storage. */
let signupLinkHere: string | null = null;

/**
 * Remember the sign-up link somebody opened (what its address ends with), so signing in on /login or
 * from the emailed link still finds it when they stopped half way. It goes with every sign-in until
 * they are in, and means nothing to the door for anybody who has a brand.
 */
export function rememberSignupLink(token: string): void {
  signupLinkHere = token;
  try {
    window.localStorage.setItem(SIGNUP_LINK_KEY, token);
  } catch {
    // Storage unavailable: it lasts as long as this page.
  }
}

/** The sign-up link this page came with, else the last one this browser opened, or null. */
export function rememberedSignupLink(): string | null {
  try {
    return signupLinkHere || window.localStorage.getItem(SIGNUP_LINK_KEY);
  } catch {
    return signupLinkHere;
  }
}

function forgetSignupLink(): void {
  signupLinkHere = null;
  try {
    window.localStorage.removeItem(SIGNUP_LINK_KEY);
  } catch {
    // Storage unavailable: there is nothing to forget there.
  }
}

/**
 * Leave for the page of the sign-up link this browser came with, where somebody the door told to name
 * their brand does. A whole page load: that address lets people in, and Google Analytics, which runs
 * on /login, would send it on if the page only changed under it.
 */
export function goToStartPage(): void {
  const token = rememberedSignupLink();
  window.location.assign(token ? `/start/${encodeURIComponent(token)}` : "/login");
}

/** Record a successful mint (localStorage, shared across tabs). */
export function stampSessionMinted(now = Date.now()): void {
  try {
    window.localStorage.setItem(MINT_STAMP_KEY, String(now));
  } catch {
    // Storage unavailable (SSR, private mode) — proactive refresh degrades to
    // "always stale", which is safe: re-minting is idempotent.
  }
}

/** Milliseconds since the last recorded mint, or null when unknown. */
export function msSinceSessionMint(now = Date.now()): number | null {
  try {
    const at = Number(window.localStorage.getItem(MINT_STAMP_KEY) ?? NaN);
    return Number.isFinite(at) ? Math.max(0, now - at) : null;
  } catch {
    return null;
  }
}

/**
 * Exchange the signed-in user's ID token for a fresh session cookie,
 * handling the first-sign-in claims bootstrap (needsRefresh → force-refresh
 * the token so it carries tenant_id/region, then POST again). `late` aborts
 * once nobody waits for the answer: nothing more is asked, kept or forgotten.
 */
export async function mintSession(user: User, late?: AbortSignal): Promise<MintResult> {
  return (await mint(user, late)).result;
}

/**
 * `brandClosed`: they are signed in, and the brand this browser had switched to was stopped or deleted.
 * `startedOver`: this browser had no session left, nor a brand switched to, so they are in their own.
 */
async function mint(user: User, late?: AbortSignal): Promise<{ result: MintResult; brandClosed?: boolean; startedOver?: boolean }> {
  let r = await postIdToken(await user.getIdToken(), late);
  if (r.needsRefresh) r = await postIdToken(await user.getIdToken(true), late);
  if (r.ok) {
    stampSessionMinted();
    forgetSignupLink();
    return { result: "ok", brandClosed: r.brandClosed, startedOver: r.startedOver };
  }
  return { result: r.nameYourBrand ? "name_your_brand" : refusalOf(r) };
}

/** Open a brand of theirs in this browser: the answer's status, or 0 when none came, and the brand's name when it is stopped. */
export async function openBrand(tenantId: string, ask: typeof fetch = fetch): Promise<{ status: number; brand?: string }> {
  const res = await ask("/api/admin/tenants/switch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenantId }),
  }).catch(() => null);
  const { brand } = answerOf((await res?.json().catch(() => null)) ?? {});
  return { status: res?.status ?? 0, brand };
}

/** Sign this browser out: our session, and its own sign-in. Neither half waits for the other to work. */
export async function signOutHere(): Promise<void> {
  await Promise.allSettled([fetch("/api/auth/session", { method: "DELETE" }), (async () => signOut(getClientAuth()))()]);
}

/**
 * Sign somebody back in over a page left open in a brand. They may pick another account, and what the
 * page saves next goes to whichever brand is open: so the page's own is opened again, and where that
 * account can't open it ("other_brand") nobody is left signed in. Nor is one the door didn't let in: the
 * page's own check (silentRefresh) would go on with that account later, and never ask whose page it is.
 */
export async function signBackInTo(tenantId: string, user: User): Promise<MintResult | "other_brand"> {
  const { result, brandClosed } = await mint(user).catch(() => ({ result: "error" as const, brandClosed: false }));
  if (result === "ok") return openPageBrand(tenantId, brandClosed === true);
  if (result !== "brand_stopped") await signOut(getClientAuth()).catch(() => undefined);
  return result;
}

/**
 * Open the brand a page is in, for somebody who has just signed in over it. Asked whatever became of the
 * one this browser had switched to, which another tab may have picked. "brand_stopped" is for /login to
 * say, with the brand's name.
 */
async function openPageBrand(tenantId: string, brandClosed: boolean): Promise<"ok" | "brand_stopped" | "other_brand" | "error"> {
  const { status, brand } = await openBrand(tenantId, plainFetch ?? undefined);
  pageShut = status !== 200;
  if (status === 200) return "ok";
  // The one it had switched to is stopped or deleted, and nothing is answered in it: /login reads that
  // from the switch, and takes them to their own without signing in again.
  if (brandClosed && (status === 403 || status === 409)) return "brand_stopped";
  await signOutHere();
  if (status !== 409) return status === 403 ? "other_brand" : "error";
  keepStoppedBrand(brand ?? "");
  return "brand_stopped";
}

/** What a newcomer says on Name your brand. */
export interface NewBrand {
  name: string;
  /** Their website, or "" for none yet. */
  website: string;
  region: Region;
  /** The sentence they typed about what they are making, where they are asked for one. */
  making?: string;
}

/**
 * Make the brand a newcomer named with a sign-up link, then sign them in to it. "ok" once they are.
 * Anything else can be pressed again: a brand that was made already is the one they get.
 */
export async function startBrand(user: User, signupLink: string, brand: NewBrand, late?: AbortSignal): Promise<MintResult | "invalid_website" | "shared_website" | "rate_limited" | "not_made"> {
  const res = await fetch("/api/start/brand", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: await user.getIdToken(), signupLink, ...brand }),
    signal: late,
  });
  if (res.ok) return mintSession(user, late);
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; brand?: unknown };
  switch (body.error) {
    case "invalid_website":
    case "shared_website":
      return body.error;
    case "rate_limited":
      return "rate_limited";
    case "brand_not_made":
      return "not_made";
    default:
      return refusalOf({ status: res.status, ...answerOf(body) });
  }
}

/** The error and the brand's name in an answer, when they are words. */
function answerOf(body: { error?: unknown; brand?: unknown }): { error?: string; brand?: string } {
  return { ...(typeof body.error === "string" ? { error: body.error } : {}), ...(typeof body.brand === "string" ? { brand: body.brand } : {}) };
}

function refusalOf(r: { status: number; error?: string; brand?: string }): MintResult {
  if (r.status === 409 && r.error === "sign_in_again") return "sign_in_again";
  if (r.status === 409 && r.error === "address_updated") return "address_updated";
  if (r.status === 503 && r.error === "brand_unreadable") return "brand_unreadable";
  if (r.status === 503 && r.error === "link_unreadable") return "link_unreadable";
  if (r.status === 403) {
    switch (r.error) {
      case "brand_stopped":
        keepStoppedBrand(r.brand ?? "");
        return "brand_stopped";
      case "workspace_not_set_up":
        return "not_set_up";
      case "email_not_verified":
        return "email_not_verified";
      case "google_only":
        return "google_only";
      case "link_closed":
        return "link_closed";
      default:
        return "forbidden";
    }
  }
  return "error";
}

/** The door's answers after which the browser's Firebase sign-in can't be used again: sign out. */
export function mustSignOut(result: MintResult | "other_brand"): boolean {
  return result === "sign_in_again" || result === "address_updated";
}

async function postIdToken(
  idToken: string,
  late?: AbortSignal,
): Promise<{ ok: boolean; brandClosed: boolean; startedOver: boolean; needsRefresh: boolean; nameYourBrand: boolean; status: number; error?: string; brand?: string }> {
  const signupLink = rememberedSignupLink();
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken, ...(signupLink ? { signupLink } : {}) }),
    signal: late,
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    brandClosed?: boolean;
    startedOver?: boolean;
    needsRefresh?: boolean;
    nameYourBrand?: boolean;
    error?: unknown;
    brand?: unknown;
  };
  return {
    ok: body.ok === true,
    brandClosed: body.brandClosed === true,
    startedOver: body.startedOver === true,
    needsRefresh: body.needsRefresh === true,
    nameYourBrand: body.nameYourBrand === true,
    status: res.status,
    ...answerOf(body),
  };
}

/** When this page set off for /login because its brand is closed, and how long that may take. */
let leftAt = 0;
const LEAVING_MS = 5_000;
const isLeaving = () => Date.now() - leftAt < LEAVING_MS;

/**
 * Leave for /login, which says the brand is closed. A full page load, so nothing on the page left
 * open asks the door again. On the way, and only then, a 401 neither asks nor shows the sign back in
 * prompt; someone who chooses to stay for their unsaved words is told again after that.
 */
export function goToStoppedPage(): void {
  leftAt = Date.now();
  window.location.assign("/login");
}

/** The brand the page on screen is in, or null outside the admin portal. */
let pageBrand: string | null = null;

/**
 * That brand couldn't be opened again, until somebody signs in over the page who can. Its calls stop here
 * meanwhile, whatever became of the sign-out, which needs the network too.
 */
let pageShut = false;

/** Said by the admin layout as it is drawn, for a session that starts over under the page (silentRefresh). */
export function setPageBrand(tenantId: string | null): void {
  pageBrand = tenantId;
  pageShut = false;
}

/**
 * The browser's own fetch, once the page's is wrapped (installSessionFetchInterceptor), for what a renewal
 * asks itself. A 401 there waits for the renewal under way, so by the page's it would wait for itself.
 */
let plainFetch: typeof fetch | null = null;

let inflightRefresh: Promise<boolean> | null = null;

/**
 * Silently re-mint the session cookie from the persisted Google user.
 * Single-flight: concurrent 401s (or a 401 racing the proactive timer) share
 * one mint. Resolves false when there is no persisted user, the mint was
 * rejected, or the page's own brand couldn't be opened again — the caller
 * decides whether to surface a re-auth prompt.
 */
export function refreshSession(): Promise<boolean> {
  inflightRefresh ??= silentRefresh().finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

async function silentRefresh(): Promise<boolean> {
  if (isLeaving() || pageShut) return false;
  try {
    const auth = getClientAuth();
    if (!auth.currentUser) await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) return false;
    const { result, brandClosed, startedOver } = await mint(user);
    // The door removed this account, or moved it to a renamed Google address (which revoked this
    // sign-in): the persisted sign-in can't be used again, so drop it.
    if (mustSignOut(result)) await signOut(auth).catch(() => undefined);
    let opened: MintResult | "other_brand" = result;
    // Left open for longer than a session lasts, with the switch to its brand gone too: what the page
    // saves next would go to their own. Only then, since another tab may have switched since.
    if (result === "ok" && startedOver && pageBrand) {
      opened = await openPageBrand(pageBrand, false);
      // It can't be, and they are signed in to nothing now: said at once, not at the next thing they press.
      if (opened === "other_brand" || opened === "error") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    // Their brand was stopped while this page was open, or the one they had switched to was closed.
    if (opened === "brand_stopped" || brandClosed) goToStoppedPage();
    return opened === "ok" && !brandClosed;
  } catch {
    return false; // missing client config / network failure — not silently healable
  }
}

/**
 * Should a 401 from this URL trigger the silent re-mint? Only same-origin API
 * calls, and never the mint endpoint itself (its 401 means "bad ID token" —
 * re-minting from it would recurse).
 */
export function shouldInterceptApi(url: string, origin: string): boolean {
  try {
    const u = new URL(url, origin);
    return (
      u.origin === origin &&
      u.pathname.startsWith("/api/") &&
      u.pathname !== "/api/auth/session"
    );
  } catch {
    return false;
  }
}

/** Characters a browser drops or reads as a slash inside a URL: backslash, whitespace, controls. */
const UNSAFE_PATH_CHARS = /[\\\s\u0000-\u001f\u007f]/;

/**
 * Validate a post-login return path: internal absolute paths only, so a
 * crafted link can never bounce a fresh sign-in to another origin. A browser
 * reads "/\evil.test" (one backslash) and "/<tab>/evil.test" as "//evil.test", so backslashes,
 * whitespace and control characters are refused too, and the path must still
 * resolve to this origin. /login itself is rejected to avoid a redirect loop.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login") || UNSAFE_PATH_CHARS.test(raw)) {
    return null;
  }
  const base = "https://next-path.invalid";
  try {
    if (new URL(raw, base).origin !== base) return null;
  } catch {
    return null;
  }
  return raw;
}

declare global {
  interface Window {
    __vzbSessionFetchInstalled?: boolean;
  }
}

/**
 * Patch window.fetch once so EVERY admin surface — ~50 components use bare
 * fetch — heals from session expiry without per-call-site changes. On a 401
 * from an admin API: re-mint silently, then replay the rejected call once.
 * The replay cannot double-apply work: admin routes authenticate before doing
 * anything, so the 401'd attempt had no effect. When the silent re-mint fails,
 * dispatch SESSION_EXPIRED_EVENT (SessionKeeper shows the re-auth prompt) and
 * return the original 401 to the caller's normal error handling. When it fails
 * because the brand is stopped, the page is leaving for /login: no prompt.
 */
export function installSessionFetchInterceptor(): void {
  if (typeof window === "undefined" || window.__vzbSessionFetchInstalled) return;
  window.__vzbSessionFetchInstalled = true;
  const origFetch = window.fetch.bind(window);
  plainFetch = origFetch;
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const ours = shouldInterceptApi(url, window.location.origin);
    const res = ours && pageShut ? new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }) : await origFetch(input, init);
    if (!ours || res.status !== 401) return res;
    if (!(await refreshSession())) {
      if (!isLeaving()) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      return res;
    }
    // Request objects and stream bodies are one-shot — can't be replayed. The
    // admin codebase always calls fetch(url, init) with string/FormData bodies,
    // so in practice every call is replayable.
    if (input instanceof Request || init?.body instanceof ReadableStream) return res;
    return origFetch(input, init);
  }) as typeof window.fetch;
}
