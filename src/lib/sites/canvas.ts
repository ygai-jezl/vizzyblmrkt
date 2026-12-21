/**
 * Where the page canvas lives (SITES_CANVAS_ENABLED), and where its ✕ and Escape go back to. Pure,
 * so the server route, the page card and Vizzy's cards in the browser all agree.
 */

/** The longest way back the canvas keeps; a longer one goes back to the idea's page. */
const BACK_MAX = 512;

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
