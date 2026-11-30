import { stripTokens, tokenRe } from "./text";
import type { MetricBlock, ServerMeaning, Slide } from "./types";
import { CHECK_WORDS, CLAIM_WORDS } from "./words";

/**
 * Words never claim more than the number behind them: the claim_beyond_number check, and the size
 * and trend of a number the model is told instead of its figure. A slide's words may say only what
 * its blocks count: their noun, their scope (one launch or all of them) and their period; growth only
 * when a block shows growth; no strength words beside a number; and who the people are (teams,
 * customers) only when a block counts that. An English heuristic, since decks are English: it reads
 * the headline, the points and the compare cells, never the notes, and never blocks anything. Pure
 * and client safe.
 */

/** A base this small makes a percent or a trend say more than it holds. */
export const SMALL_BASE = 10;

export type Band = "under_10" | "tens" | "hundreds" | "thousands";
export type Trend = "rising" | "falling" | "flat" | "too_few";

/** How big a figure is, for the model and the checks: never the figure itself. */
export function bandOf(value: number | null | undefined): Band | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const v = Math.abs(value);
  if (v < 10) return "under_10";
  if (v < 100) return "tens";
  if (v < 1000) return "hundreds";
  return "thousands";
}

/**
 * Whether a run of counts rises, falls or holds: the second half against the first, past 10% either
 * way. Too few when the first half is under 10, or there are fewer than 2 points. With an odd count
 * the middle point sits in neither half.
 */
export function trendOf(values: readonly number[]): Trend {
  const half = Math.floor(values.length / 2);
  if (half < 1) return "too_few";
  const sum = (xs: readonly number[]) => xs.reduce((n, x) => n + x, 0);
  const first = sum(values.slice(0, half));
  const second = sum(values.slice(values.length - half));
  if (first < SMALL_BASE) return "too_few";
  const change = (second - first) / first;
  if (change > 0.1) return "rising";
  if (change < -0.1) return "falling";
  return "flat";
}

// ----- What each block counts ---------------------------------------------------------------------

export type ClaimScope = "brand" | "launch" | "product" | "typed";

interface Counts {
  /** The word that goes right after its figure, and the other honest spellings of it. */
  nouns: readonly string[];
  scope: ClaimScope;
}

/** Per meaning: what a block counts. A percent or money block has no noun after its figure. */
const COUNTS: Partial<Record<MetricBlock["meaning"], Counts>> = {
  waitlistSignups: { nouns: ["sign-ups", "sign-up", "signups", "signup"], scope: "brand" },
  launchSignups: { nouns: ["people", "person"], scope: "launch" },
  signupGrowth: { nouns: [], scope: "brand" },
};

const scopeOf = (b: MetricBlock): ClaimScope => (b.meaning === "typed" ? "typed" : (COUNTS[b.meaning]?.scope ?? "brand"));

/** Words that say what was counted. One of these after a figure must be the block's own noun. */
const COUNT_NOUNS = new Set(
  [
    "people", "person", "persons", "sign-ups", "sign-up", "signups", "signup", "teams", "team", "companies", "company",
    "customers", "customer", "clients", "client", "users", "user", "members", "member", "subscribers", "subscriber",
    "businesses", "business", "shops", "shop", "brands", "brand", "visitors", "visitor", "visits", "visit", "buyers",
    "buyer", "shoppers", "shopper", "accounts", "account", "organisations", "organizations", "startups", "founders",
    "marketers", "fans", "followers", "leads", "families", "households", "students", "patients", "orders", "sales",
    "downloads", "installs",
  ],
);

/** Words that can sit between a figure and its noun without changing what is counted. */
const BETWEEN = new Set(["new", "more", "different", "unique", "active", "real", "paying", "happy", "early", "verified", "loyal", "regular", "returning", "engaged", "eager", "interested", "keen"]);

const normalNoun = (w: string) => w.toLowerCase().replace(/[\s-]+/g, "-");
const WORD = "(sign[\\s-]?ups?|[a-z]+)";
/** The first two words right after a figure: "sign ups" and "sign-ups" are one word. */
const AFTER_RE = new RegExp(`^\\s+${WORD}(?:\\s+${WORD})?`, "i");

/** The noun right after a figure, past one word like "new" or "paying"; null when none follows. */
function nounAfter(rest: string): string | null {
  const m = AFTER_RE.exec(stripTokens(rest));
  if (!m) return null;
  const first = normalNoun(m[1]!);
  if (COUNT_NOUNS.has(first)) return first;
  const second = m[2] ? normalNoun(m[2]) : "";
  return BETWEEN.has(first) && COUNT_NOUNS.has(second) ? second : null;
}

// ----- The rules --------------------------------------------------------------------------------

export const CLAIM_RULES = ["noun", "grain", "scope", "strength", "growth", "scale"] as const;
export type ClaimRule = (typeof CLAIM_RULES)[number];

export interface Claim {
  rule: ClaimRule;
  /** The words the slide says, as found, in lower case. */
  said: string;
  message: string;
}

/** The Checks tab shows at most this many claim messages a slide; the fix pass gets every one. */
export const CLAIMS_SHOWN = 2;

const WEEK_RE = /\b(weekly|a week|each week|per week)\b/i;
const MONTH_RE = /\b(monthly|a month|each month|per month)\b/i;
const SCOPE_RE = /\b(?:(total|all|every|overall)\s+(?:(?:of|the|our|your|its)\s+)*(sign[\s-]?ups?|signups?|people|persons?)|(sign[\s-]?ups?|signups?|people)\s+(in total|overall))\b/i;
const STRENGTH_RE = /\b(strong|stronger|strongest|rapid|rapidly|fast|faster|fastest|huge|massive|explosive|impressive|significant|significantly)\b/i;
const GROWTH_RE = /\b(grew|grown|growing|doubled|doubling|rising|rose|accelerating|climbing|climbed)\b/i;
const SCALE_RE = /\b(dozens|hundreds|thousands|millions)\b/i;

const BAND_RANK: Record<Band, number> = { under_10: 0, tens: 1, hundreds: 2, thousands: 3 };
/** The smallest figure each scale word needs: a figure in that band or above. */
const SCALE_NEEDS: Record<string, (v: number) => boolean> = {
  dozens: (v) => BAND_RANK[bandOf(v)!] >= BAND_RANK.tens,
  hundreds: (v) => BAND_RANK[bandOf(v)!] >= BAND_RANK.hundreds,
  thousands: (v) => BAND_RANK[bandOf(v)!] >= BAND_RANK.thousands,
  millions: (v) => Math.abs(v) >= 1_000_000,
};

const hasSeries = (b: MetricBlock) => (b.series?.length ?? 0) > 0;

/** Whether a block shows this grain: a series week by week or month by month, or a typed amount a month. */
function showsGrain(b: MetricBlock, grain: "week" | "month"): boolean {
  if (b.grain === grain && hasSeries(b)) return true;
  return grain === "month" && b.meaning === "typed" && b.per === "month";
}

/** Only ever goes up, over 4 or more points (checks.ts reads a typed one as a running total). */
export function onlyRises(b: Pick<MetricBlock, "series">): boolean {
  const v = (b.series ?? []).map((p) => p.value);
  if (v.length < 4) return false;
  for (let i = 1; i < v.length; i += 1) if (v[i]! < v[i - 1]!) return false;
  return v[v.length - 1]! > v[0]!;
}

/** Whether a block shows growth: a growth figure above 0, or a series that rises. */
function showsGrowth(b: MetricBlock): boolean {
  if (b.meaning === "signupGrowth") return b.value !== null && b.value > 0;
  return hasSeries(b) && (trendOf(b.series!.map((p) => p.value)) === "rising" || onlyRises(b));
}

/** What a block is, for the grain message: "a count as of now", "a total over 12 weeks". */
function isWords(b: MetricBlock): string {
  if (b.meaning === "typed") return CLAIM_WORDS.is.typed;
  if (b.meaning === "signupGrowth") return CLAIM_WORDS.is.change;
  if (b.meaning === "waitlistSignups") return CLAIM_WORDS.is.total(b.weeks ?? 12);
  return CLAIM_WORDS.is.level;
}

/** The parts of a slide a viewer reads that carry claims: headline, points and compare cells, as stored. */
function claimParts(slide: Pick<Slide, "headline" | "points" | "compare">): string[] {
  return [slide.headline, ...slide.points, ...(slide.compare ? slide.compare.rows.flatMap((r) => [r.left, r.right]) : [])];
}

/** Every claim a slide's words make beyond its numbers, at most one a rule, in rule order. */
export function claimsIn(slide: Pick<Slide, "headline" | "points" | "compare" | "blocks">): Claim[] {
  const found = new Map<ClaimRule, Claim>();
  const add = (rule: ClaimRule, said: string, message: string) => {
    if (!found.has(rule)) found.set(rule, { rule, said, message });
  };
  const parts = claimParts(slide);
  const plain = parts.map(stripTokens).join("\n");
  const blocks = slide.blocks;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const valued = blocks.filter((b) => b.value !== null);

  if (blocks.length) {
    // Noun: the word right after a figure is what its block counts, never teams over people.
    for (const text of parts) {
      for (const m of text.matchAll(tokenRe())) {
        if (m[2]) continue;
        const b = byId.get(m[1]!);
        const counts = b && b.meaning !== "typed" && b.unit === "count" ? COUNTS[b.meaning] : undefined;
        if (!b || !counts?.nouns.length) continue;
        const said = nounAfter(text.slice((m.index ?? 0) + m[0].length));
        if (said && !counts.nouns.includes(said)) add("noun", said, CHECK_WORDS.claim_beyond_number.noun(said, CLAIM_WORDS.counts[b.meaning as ServerMeaning], counts.nouns[0]!));
      }
    }

    // Grain: weekly or monthly only over a block that shows it.
    for (const [re, grain] of [[WEEK_RE, "week"], [MONTH_RE, "month"]] as const) {
      const m = re.exec(plain);
      if (m && !blocks.some((b) => showsGrain(b, grain))) add("grain", m[1]!.toLowerCase(), CHECK_WORDS.claim_beyond_number.grain(m[1]!.toLowerCase(), isWords(blocks[0]!)));
    }

    // Scope: total or all sign-ups over one launch's or one product's people only.
    const scope = SCOPE_RE.exec(plain);
    const scopes = new Set(blocks.map(scopeOf));
    const narrow = [...scopes].find((s): s is "launch" | "product" => s === "launch" || s === "product");
    if (scope && narrow && !scopes.has("brand") && !scopes.has("typed")) {
      const said = scope[0].toLowerCase().replace(/\s+/g, " ");
      add("scope", said, CHECK_WORDS.claim_beyond_number.scope(said, CLAIM_WORDS.scope[narrow]));
    }

    const strength = STRENGTH_RE.exec(plain);
    if (strength) add("strength", strength[1]!.toLowerCase(), CHECK_WORDS.claim_beyond_number.strength(strength[1]!.toLowerCase()));

    const growth = GROWTH_RE.exec(plain);
    if (growth && !blocks.some(showsGrowth)) add("growth", growth[1]!.toLowerCase(), CHECK_WORDS.claim_beyond_number.growth(growth[1]!.toLowerCase()));
  }

  // Scale: dozens, hundreds, thousands or millions as words, which no figure on the slide reaches.
  const scale = SCALE_RE.exec(plain);
  if (scale) {
    const word = scale[1]!.toLowerCase();
    if (!valued.some((b) => (b.unit === "count" || b.unit === "money") && SCALE_NEEDS[word]!(b.value!))) add("scale", word, CHECK_WORDS.claim_beyond_number.scale(word));
  }

  return CLAIM_RULES.flatMap((r) => (found.has(r) ? [found.get(r)!] : []));
}
