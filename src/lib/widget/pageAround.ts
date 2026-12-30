/**
 * The page an embedded form sits on, as it is sent with a visit and a sign-up. Inside its frame the
 * browser says only which site that is (its referrer policy drops the rest), so the loader
 * (/embed.js) puts the page's address, without its query, on the frame's own.
 *
 * Runs in the visitor's browser. It is a claim, like the referrer is: what reads it keeps a path only
 * on the brand's verified domains (src/lib/sites/visits.ts).
 */
export function pageAround(): string | undefined {
  const site = document.referrer || undefined;
  const from = addressOf(site);
  const page = addressOf(new URLSearchParams(window.location.search).get("page"));
  // On another site than the address names, the browser's word goes first. This form's own address isn't
  // one: a change of language opens the frame again from itself.
  if (!page || (from && from.origin !== page.origin && from.origin !== window.location.origin)) return site;
  return `${page.origin}${page.pathname}`;
}

function addressOf(value: string | null | undefined): URL | null {
  if (!value) return null;
  // Not URL.canParse: visitors' browsers can be older than it.
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}
