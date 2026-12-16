import { z } from "zod";

/**
 * A page address proven by a tag (SITES_TAG_VERIFY_ENABLED, Work task 34): an address a brand
 * can't add DNS records to, such as an app on a builder's own domain (`https://fernhill.base44.app`),
 * proven by a meta tag in the head of that address's home page. Kept on the brand's record, written
 * only by src/lib/tenant/pageTags.ts, which keeps `pageTagOrigins` (the proven ones) in step.
 *
 * - `pending`: added, the tag not seen yet;
 * - `proven`: the tag was seen, so pages on the address take sign-ups and visits;
 * - `dropped`: proven once, then the tag went (two weekly checks in a row) or another brand holds
 *   the address. Kept so the panel can say why, until a person checks again or removes it.
 */

/** The meta tag's name. */
export const TAG_NAME = "yougrow-site-verification";

/** Addresses a brand may have pending or proven at once. */
export const MAX_TAG_ADDRESSES = 10;
/** Claims kept in all, dropped ones included: the oldest dropped go first. */
export const MAX_TAG_CLAIMS_KEPT = 20;
/** Weekly checks in a row that may miss the tag before a proven address is dropped. */
export const TAG_MISSES_TO_DROP = 2;

/**
 * How long a proven address counts after a check last found its tag. The weekly check keeps it
 * fresh, so this is two checks and two days of slack: an address whose checks stopped (the switch off
 * for a while, or the lane behind) lapses by itself rather than taking sign-ups on an old proof.
 */
export const TAG_FRESH_MS = 16 * 24 * 60 * 60_000;

/** An https origin with no port, in lower case, as `new URL(...).origin` writes it. */
export const TAG_ORIGIN_RE = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
/** The token in the tag: 32 hex characters. Not a secret: it sits on a public page. */
export const TAG_TOKEN_RE = /^[a-f0-9]{32}$/;

/**
 * What a check of the home page found: the tag in the head, the tag somewhere else on the page
 * (not counted), no tag, the page couldn't be read, or another brand already holds the address.
 */
export const TAG_RESULTS = ["found", "not_in_head", "missing", "unreachable", "taken"] as const;
export type TagResult = (typeof TAG_RESULTS)[number];

export const TAG_DROP_REASONS = ["tag_gone", "unreachable", "taken"] as const;
export type TagDropReason = (typeof TAG_DROP_REASONS)[number];

export const PageTagClaimSchema = z.object({
  origin: z.string().max(270).regex(TAG_ORIGIN_RE),
  token: z.string().regex(TAG_TOKEN_RE),
  state: z.enum(["pending", "proven", "dropped"]),
  addedAt: z.string().max(40),
  /** The member who added it (a user id, never an address). */
  addedBy: z.string().max(128).optional(),
  provenAt: z.string().max(40).optional(),
  lastCheckAt: z.string().max(40).optional(),
  /** When a check last found the tag: what keeps a proof fresh (TAG_FRESH_MS). A miss never moves it. */
  lastFoundAt: z.string().max(40).optional(),
  lastResult: z.enum(TAG_RESULTS).optional(),
  /** Checks in a row that missed the tag since it was last seen. */
  misses: z.number().int().min(0).max(100).optional(),
  droppedAt: z.string().max(40).optional(),
  droppedWhy: z.enum(TAG_DROP_REASONS).optional(),
});
export type PageTagClaim = z.infer<typeof PageTagClaimSchema>;

/** The valid claims in a stored value. A damaged entry is left out rather than failing the rest. */
export function parsePageTagClaims(value: unknown): PageTagClaim[] {
  if (!Array.isArray(value)) return [];
  const out: PageTagClaim[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, MAX_TAG_CLAIMS_KEPT * 2)) {
    const parsed = PageTagClaimSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.origin)) continue;
    seen.add(parsed.data.origin);
    out.push(parsed.data);
  }
  return out;
}

/** The proven origins among some claims, in the order they were added. */
export function provenTagOrigins(claims: readonly PageTagClaim[]): string[] {
  return claims.filter((c) => c.state === "proven").map((c) => c.origin);
}

/** When a claim was last seen with its tag: the last check that found it, else when it was proven. */
function lastSeenMs(claim: PageTagClaim): number {
  const at = Date.parse(claim.lastFoundAt ?? claim.provenAt ?? "");
  return Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
}

/** Whether a claim is proven and its proof is fresh at `nowMs` (TAG_FRESH_MS). */
export function isLiveClaim(claim: PageTagClaim, nowMs: number): boolean {
  return claim.state === "proven" && nowMs - lastSeenMs(claim) <= TAG_FRESH_MS;
}

/**
 * The origins a brand's pages may use by tag at `nowMs`: on `pageTagOrigins` and held by a proven,
 * fresh claim. Both stored values come from the brand's record as they are; anything damaged counts
 * as nothing.
 */
export function liveTagOrigins(stored: { pageTagOrigins?: readonly unknown[] | null; pageTagClaims?: unknown }, nowMs: number): string[] {
  const listed = new Set((stored.pageTagOrigins ?? []).filter((o): o is string => typeof o === "string"));
  return parsePageTagClaims(stored.pageTagClaims).filter((c) => listed.has(c.origin) && isLiveClaim(c, nowMs)).map((c) => c.origin);
}
