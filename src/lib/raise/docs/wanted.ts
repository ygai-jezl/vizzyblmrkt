/**
 * The tool a person says a missing number lives in ("Not listed? Say which tool" on the pick card,
 * or Vizzy's tool_wanted), kept on the deck's Need as `wanted` (RAISE_NUMBERS_ENABLED). The team
 * that runs this copy reads one log line a time, `raise_tool_wanted`, with the evidence key and a
 * slug from a fixed list, never the person's words or who they are. Words that look like a key
 * are refused, so a key pasted by mistake is never kept or logged. Pure, except the log line.
 */

export const WANTED_SLUGS = ["stripe", "paddle", "chargebee", "lemon_squeezy", "gocardless", "shopify", "square", "sumup", "xero", "quickbooks", "sage", "freeagent"] as const;
export type WantedSlug = (typeof WANTED_SLUGS)[number] | "other";

const SLUG_WORDS: Readonly<Record<(typeof WANTED_SLUGS)[number], RegExp>> = {
  stripe: /\bstripe\b/i,
  paddle: /\bpaddle\b/i,
  chargebee: /\bcharge\s*bee\b/i,
  lemon_squeezy: /\blemon\s*squeezy\b/i,
  gocardless: /\bgo\s*cardless\b/i,
  shopify: /\bshopify\b/i,
  square: /\bsquare\b/i,
  sumup: /\bsum\s*up\b/i,
  xero: /\bxero\b/i,
  quickbooks: /\bquick\s*books\b/i,
  sage: /\bsage\b/i,
  freeagent: /\bfree\s*agent\b/i,
};

/** A payments or accounts key ("sk_", "rk_", "pk_"), or a run of 24 or more characters with no space. */
export function looksLikeKey(text: string): boolean {
  if (/(^|[^a-z])(sk|rk|pk)_/i.test(text)) return true;
  return text.split(/\s+/).some((w) => w.length >= 24);
}

/** The first tool on the fixed list the words name, else "other". */
export function wantedSlug(text: string): WantedSlug {
  return WANTED_SLUGS.find((s) => SLUG_WORDS[s].test(text)) ?? "other";
}

export type WantedLog = (line: Record<string, unknown>) => void;

/** One line for the team that runs this copy: which number, and which tool from the list. */
export function logToolWanted(evidence: string, tool: string, log: WantedLog = (l) => console.info(JSON.stringify(l))): void {
  log({ severity: "INFO", message: "[raise] a tool someone wants", event: "raise_tool_wanted", evidence, tool: wantedSlug(tool) });
}
