import { bandOf, measureOf, monthOnly, trendOf, type Band, type MeasureKey } from "@/lib/metrics/measures";
import { stripTokens, tokenRe } from "./text";
import type { MetricBlock, Slide } from "./types";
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

/** Size and trend live with the measure registry, so the reader works them out the same way. */
export { SMALL_BASE, bandOf, trendOf, type Band, type Trend } from "@/lib/metrics/measures";

// ----- What each block counts ---------------------------------------------------------------------

export type ClaimScope = "brand" | "launch" | "product" | "site" | "typed";

interface Counts {
  /** The word that goes right after its figure, and the other honest spellings of it. */
  nouns: readonly string[];
  scope: ClaimScope;
}

/**
 * What a block counts, from the measure registry: its noun and other honest words, and its scope.
 * A share, a change or an amount of money has no noun after its figure.
 */
function countsOf(key: MeasureKey): Counts {
  const e = measureOf(key);
  const nouns = e.unit === "count" && e.noun ? [e.noun, ...(e.nouns ?? [])] : [];
  return { nouns, scope: e.scope };
}

const scopeOf = (b: MetricBlock): ClaimScope => (b.meaning === "typed" ? "typed" : countsOf(b.meaning).scope);

/** Numbers that are a month's by what they are: "monthly recurring revenue" over one is honest. */
const MONTHLY: ReadonlySet<MeasureKey> = new Set(["mrr", "monthlyRevenue", "customerChurn", "netBurn", "debtRepayments", "cashFlowForecast", "salesForecast"]);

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

/**
 * Words between a figure and its noun that claim something about the people: honest only over the
 * number that counts it (active over active people, paying over paying customers, returning or loyal
 * over the share still using it). No number here counts the rest. Words like "new", "more" or
 * "different" claim nothing, so they may sit there.
 */
const QUALIFIERS: Readonly<Record<string, readonly MeasureKey[]>> = {
  active: ["activeProductUsers"],
  paying: ["payingCustomers"],
  returning: ["retainedShare"],
  loyal: ["retainedShare"],
  retained: ["retainedShare"],
  engaged: [],
  verified: [],
  real: [],
  happy: [],
  regular: [],
  eager: [],
  keen: [],
};
const isQualifier = (w: string) => Object.prototype.hasOwnProperty.call(QUALIFIERS, w);

/** Who the people are: said anywhere on a slide with a count, only when a number there counts that. */
const WHO_RE = /\b(teams|companies|customers|clients|businesses)\b/gi;

/** How many words past a figure its noun is looked for: "6 marketing teams", "6 active users". */
const LOOK_AHEAD = 3;

const normalNoun = (w: string) => w.toLowerCase().replace(/[\s-]+/g, "-");

/**
 * What the words right after a figure say it counts: the first count noun within three words ("sign
 * ups" and "sign-ups" are one word), with a claiming word like "active" before it. Null when no count
 * noun comes before a mark, a digit or another number.
 */
function nounAfter(rest: string): { noun: string; qualifier: string | null } | null {
  const head = /^[^{}.,;:!?()\d\n]*/.exec(rest)![0];
  const words = [...head.matchAll(/sign[\s-]?ups?|[a-z]+(?:-[a-z]+)*/gi)].slice(0, LOOK_AHEAD).map((m) => normalNoun(m[0]));
  let qualifier: string | null = null;
  for (const w of words) {
    if (COUNT_NOUNS.has(w)) return { noun: w, qualifier };
    if (isQualifier(w)) qualifier ??= w;
  }
  return null;
}

/** The words a block makes honest: its number's noun and other words, or, typed, what it says it is and its name's words. */
function honestWords(b: MetricBlock): string[] {
  const e = b.meaning === "typed" ? (b.about ? measureOf(b.about) : null) : measureOf(b.meaning);
  const own = e ? [e.noun ?? "", ...(e.nouns ?? [])] : [];
  const named = b.meaning === "typed" ? b.name.toLowerCase().split(/[^a-z-]+/) : [];
  return [...own, ...named].filter(Boolean);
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

const WEEK_RE = /\b(weekly|a week|each week|per week|every week|week on week|week over week)\b/i;
const MONTH_RE = /\b(monthly|a month|each month|per month|every month|month on month|month over month)\b/i;
const SCOPE_RE = /\b(?:(total|all|every|overall)\s+(?:(?:of|the|our|your|its)\s+)*(sign[\s-]?ups?|signups?|people|persons?)|(sign[\s-]?ups?|signups?|people)\s+(in total|overall))\b/i;
const STRENGTH_RE =
  /\b(strong|stronger|strongest|rapid|rapidly|fast|faster|fastest|huge|massive|explosive|impressive|significant|significantly|solid|remarkable|exceptional|booming|incredible|phenomenal)\b/i;
/** Words that say a number went up. The bare "grow" and "increase" are left out: "to grow" is a plan, not a claim. */
const GROWTH_RE = /\b(grew|grown|grows|growing|doubled|doubling|rising|rose|accelerating|climbing|climbed|increased|increases|increasing|surged|surging|soared|soaring)\b/i;
/** "Growth" as a noun claims growth only beside one of YouGrow's numbers: "raising for growth" over a typed amount is a plan. */
const GROWTH_NOUN_RE = /\b(growth)\b/i;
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

/**
 * Whether a block shows this grain: a series week by week or month by month; for a month, also a
 * typed amount a month or for a month (`period`), or a number that is a month's by what it is (MRR).
 */
function showsGrain(b: MetricBlock, grain: "week" | "month"): boolean {
  if (b.grain === grain && hasSeries(b)) return true;
  if (grain !== "month") return false;
  if (b.meaning === "typed") return b.per === "month" || Boolean(b.period) || (b.about !== undefined && MONTHLY.has(b.about));
  return MONTHLY.has(b.meaning);
}

/** Only ever goes up, over 4 or more points (checks.ts reads a typed one as a running total). */
export function onlyRises(b: Pick<MetricBlock, "series">): boolean {
  const v = (b.series ?? []).map((p) => p.value);
  if (v.length < 4) return false;
  for (let i = 1; i < v.length; i += 1) if (v[i]! < v[i - 1]!) return false;
  return v[v.length - 1]! > v[0]!;
}

/** Whether a block shows growth: a growth figure above 0, net revenue retention above 100 (last year's customers pay more now), or a series that rises. */
function showsGrowth(b: MetricBlock): boolean {
  if (b.meaning === "netRevenueRetention") return b.value !== null && b.value > 100;
  if (b.meaning !== "typed" && measureOf(b.meaning).unit === "change") return b.value !== null && b.value > 0;
  return hasSeries(b) && (trendOf(b.series!.map((p) => p.value)) === "rising" || onlyRises(b));
}

/** What a block is, for the grain message: "a count as of now", "a total over 12 weeks". */
function isWords(b: MetricBlock): string {
  if (b.meaning === "typed") return CLAIM_WORDS.is.typed;
  if (b.meaning === "signupGrowth") return CLAIM_WORDS.is.change;
  if (monthOnly(measureOf(b.meaning))) return b.meaning === "netRevenueRetention" ? CLAIM_WORDS.is.year : CLAIM_WORDS.is.month;
  // A level's months are a chart of how it stood at each month's end, never a total over them.
  if (b.months !== undefined && measureOf(b.meaning).kind === "level") {
    if (b.grain === "month") return CLAIM_WORDS.is.levelMonths(b.months);
  } else if (b.months !== undefined) return CLAIM_WORDS.is.totalMonths(b.months);
  if (b.days !== undefined) return CLAIM_WORDS.is.totalDays(b.days);
  if (b.meaning === "waitlistSignups" || b.weeks !== undefined) return CLAIM_WORDS.is.total(b.weeks ?? 12);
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
    // Noun: the words right after a figure say what its block counts, never teams over people, and
    // never active or paying over people who aren't counted as that.
    for (const text of parts) {
      for (const m of text.matchAll(tokenRe())) {
        if (m[2]) continue;
        const b = byId.get(m[1]!);
        const counts = b && b.meaning !== "typed" && b.unit === "count" ? countsOf(b.meaning) : undefined;
        if (!b || b.meaning === "typed" || !counts?.nouns.length) continue;
        const after = nounAfter(text.slice((m.index ?? 0) + m[0].length));
        if (!after) continue;
        const qualified = after.qualifier === null || QUALIFIERS[after.qualifier]!.includes(b.meaning);
        if (counts.nouns.includes(after.noun) && qualified) continue;
        const said = qualified ? after.noun : `${after.qualifier} ${after.noun}`;
        add("noun", said, CHECK_WORDS.claim_beyond_number.noun(said, CLAIM_WORDS.counts[b.meaning], counts.nouns[0]!));
      }
    }
    // Who the people are, anywhere on a slide with a count: "demand from marketing teams" over people.
    const counted = blocks.find((b) => b.meaning !== "typed" && b.unit === "count" && countsOf(b.meaning).nouns.length);
    if (counted && counted.meaning !== "typed") {
      const honest = new Set(blocks.flatMap(honestWords));
      const who = [...plain.matchAll(WHO_RE)].map((m) => m[1]!.toLowerCase()).find((w) => !honest.has(w));
      if (who) add("noun", who, CHECK_WORDS.claim_beyond_number.noun(who, CLAIM_WORDS.counts[counted.meaning], countsOf(counted.meaning).nouns[0]!));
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

    // "Growth" as a noun only beside one of YouGrow's numbers, and never beside a change, whose name it is.
    const isChange = (b: MetricBlock) => b.meaning !== "typed" && measureOf(b.meaning).unit === "change";
    const growth = GROWTH_RE.exec(plain) ?? (blocks.some((b) => b.meaning !== "typed") && !blocks.some(isChange) ? GROWTH_NOUN_RE.exec(plain) : null);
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
