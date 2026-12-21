import { isPageLookKey, type PageLookKey } from "@/lib/looks/keys";

/**
 * Where the page canvas lives (SITES_CANVAS_ENABLED), and where its ✕ and Escape go back to. Pure,
 * so the server route, the page card and Vizzy's cards in the browser all agree.
 */

/** The longest way back the canvas keeps; a longer one goes back to the idea's page. */
const BACK_MAX = 512;
/** The most looks the canvas compares: as many as a plan deals. */
export const LOOKS_MAX = 3;

/** An idea's page view, where the canvas goes back to when it wasn't told where it came from. */
export function ideaPageHref(campaignId: string): string {
  return `/admin/launches/${encodeURIComponent(campaignId)}/page`;
}

/**
 * The way back as given, when it is a page of this admin portal and not a canvas: a path that
 * starts with /admin, with no other site, no backslash, no space or control character, and never
 * two slashes in a row. Anything else is null, so ✕ never leads off this site.
 */
export function safeBack(from: unknown): string | null {
  if (typeof from !== "string" || from.length === 0 || from.length > BACK_MAX) return null;
  if (!/^\/admin(?:[/?#]|$)/.test(from)) return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(from) || from.includes("//")) return null;
  const path = from.split(/[?#]/, 1)[0]!;
  if (/^\/admin\/launches\/[^/]+\/canvas(?:\/|$)/.test(path)) return null;
  return from;
}

/** The canvas for an idea's page, coming from `from`, so its ✕ goes back there. */
export function canvasHref(campaignId: string, from?: string | null): string {
  const base = `/admin/launches/${encodeURIComponent(campaignId)}/canvas`;
  const back = safeBack(from);
  return back ? `${base}?from=${encodeURIComponent(back)}` : base;
}

/** Where ✕ and Escape go: where the canvas was opened from, else the idea's page. */
export function canvasBack(campaignId: string, from: unknown): string {
  return safeBack(Array.isArray(from) ? from[0] : from) ?? ideaPageHref(campaignId);
}

/** Whether a path is an idea's canvas, so a link made there keeps the canvas's own way back. */
function isCanvasPath(path: string): boolean {
  return /^\/admin\/launches\/[^/]+\/canvas(?:\/|$)/.test(path.split(/[?#]/, 1)[0]!);
}

/**
 * Where a link made on this page comes back to: the page itself, or on a canvas, that canvas's own
 * way back (its `from`), since a canvas is never a way back.
 */
export function backFrom(pathname: string | null, canvasFrom: string | null): string | null {
  if (!pathname) return null;
  return isCanvasPath(pathname) ? safeBack(canvasFrom) : pathname;
}

/** The looks to compare from `?looks=`: known keys only, each once, in the order given, at most three. */
export function looksOf(value: unknown): PageLookKey[] {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== "string" || first.length > 200) return [];
  const keys = first.split(",").map((k) => k.trim()).filter(isPageLookKey);
  return [...new Set(keys)].slice(0, LOOKS_MAX);
}

/**
 * The canvas comparing the looks a page plan dealt (VIZZY_SITES_ENABLED), with the page's words as
 * they are now, coming from `from`. With no known look it is the page canvas.
 */
export function looksHref(campaignId: string, looks: readonly string[], from?: string | null): string {
  const keys = looksOf(looks.join(","));
  const base = canvasHref(campaignId, from);
  if (!keys.length) return base;
  return `${base}${base.includes("?") ? "&" : "?"}looks=${keys.join(",")}`;
}
