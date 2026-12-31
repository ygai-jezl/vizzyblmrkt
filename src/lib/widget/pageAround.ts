/**
 * The page an embedded form sits on, as it is sent with a visit and a sign-up. Inside its frame the
 * browser says only which site that is (its referrer policy drops the rest), so the loader
 * (/embed.js) puts the page's address, without its query, on the frame's own.
 *
 * Runs in the visitor's browser. It is a claim, like the referrer is: a visit and a sign-up keep its path
 * only on the brand's verified domains, and its site alone anywhere else (`keptAddress`,
 * src/lib/sites/origins.ts).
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

/**
 * The site somebody came to YouGrow's own page from. Most browsers say no more than that; a few sites have
 * them say the whole address, which can hold a person's details and reads like a page with the form on it.
 */
export function siteBefore(): string | undefined {
  const from = addressOf(document.referrer);
  // An app says its name in place of an address, as Gmail does on Android.
  return from ? `${from.origin}/` : document.referrer || undefined;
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
