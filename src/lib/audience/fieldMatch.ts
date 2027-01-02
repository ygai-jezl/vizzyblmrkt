import { liveOptions, type FieldOption, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";

/**
 * The look-alike check (PASTE_KEEP_ALL_ENABLED): one rule for every place a field is made (Paste a
 * list, Settings › Data model › Add field, Set up for raising), so a brand's data model never holds
 * two fields that mean the same thing. Pure and client safe: the Add field box runs it as the
 * label is typed, the paste runs it on the server.
 *
 * A candidate (a pasted column, a label being typed) is checked against the live fields of the
 * list it would land on, and the best match wins, in this order:
 *
 * 1. same: the same name, ignoring case, spaces, accents and a plural s. A ready-made board field
 *    (a `preset`, such as the investor board's Stage) matches only its exact label, never a plural,
 *    a synonym or a near name. A same name on a field with options, where most pasted values aren't
 *    its options, is only close (`same_name_other_options`): "Stages" of a fund's rounds is not a
 *    company's own Stage.
 * 2. meaning: a known synonym (HQ, Headquarters and Based in; Sector, Industry and Focus), or most
 *    of the candidate's values are already options of the field. Used, with the reason shown.
 * 3. close: the names share a word, or are a letter or two apart, or values partly overlap, or
 *    Vizzy's meaning check (advice only, src/lib/crm/paste/meaning.ts) thinks so. Asked, with the
 *    existing field as the default.
 * 4. none: a new field may be made. Its own name goes through the same check.
 *
 * Options get the same treatment (matchOption): case, spaces, hyphens, "&" and a few known
 * variants (FinTech is Fintech, Pre-seed is Preseed) name the same option.
 */

export type MatchKind = "same" | "meaning" | "close" | "none";
export type MatchReason = "same_name" | "same_name_other_options" | "synonym" | "options" | "some_options" | "shared_word" | "typo" | "vizzy" | "made_before";

export interface MatchCandidate {
  label: string;
  /** The type it would have, when known: a field of a type that can't hold it is never a twin. */
  type?: FieldType | null;
  /** Its distinct values, when known (a pasted column's cells): compared with a field's options. */
  values?: readonly string[];
}

export interface FieldMatch {
  kind: MatchKind;
  field: RecordField | null;
  reason: MatchReason | null;
  /** For `options` and `some_options`: how many distinct values are options, of how many. */
  overlap?: { matched: number; of: number };
  /** For `shared_word`: the word both names hold. For `synonym`: the meaning both share. */
  word?: string;
}

/** The surer a match, the higher. */
export const MATCH_RANK: Readonly<Record<MatchKind, number>> = { same: 3, meaning: 2, close: 1, none: 0 };
const NONE: FieldMatch = { kind: "none", field: null, reason: null };

/** A name as written: letters and digits only, lower case, accents off. */
export function plainName(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** A name as compared: plainName with a trailing plural taken off ("Sectors" is "sector", "Cities" is "city"). */
export function nameKey(label: string): string {
  const p = plainName(label);
  if (p.length > 4 && p.endsWith("ies")) return `${p.slice(0, -3)}y`;
  return p.length > 3 && p.endsWith("s") && !p.endsWith("ss") ? p.slice(0, -1) : p;
}

/** Words that never say what a field holds: left out of every comparison. */
const LIGHT_FILLER = new Set(["a", "an", "the", "of", "and", "or", "for", "in", "on", "at", "to", "by", "per", "our", "your", "my", "their", "its", "s", "number", "total", "no", "count"]);
/**
 * Words that name the record rather than the fact ("Fund HQ" is where it is based): left out when
 * the name means nothing without them, never first. "Company size" and "Fund size" keep them, so
 * they stay apart.
 */
const OBJECT_FILLER = new Set(["investor", "company", "firm", "fund", "organisation", "organization", "business", "url", "link", "page", "profile"]);
/** Words too general to make two names close on their own ("Start date" and "End date"). */
const GENERIC_WORDS = new Set(["date", "name", "first", "last", "start", "end", "id", "type", "time", "day", "year", "month", "code", "value", "status", "info", "detail", "other", "note", "size", "amount"]);

/** A word as compared: lower case, accents off, a plural s taken off. */
function wordKey(w: string): string {
  return nameKey(w);
}

/** A name's words, lower case, accents off, plurals off, with the words that never say anything left out. */
export function lightWords(label: string): string[] {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]s\b/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(wordKey)
    .filter((w) => !LIGHT_FILLER.has(w));
}

/** The words of a name that say what it holds, in order: the record's own words left out too. */
export function contentWords(label: string): string[] {
  return lightWords(label).filter((w) => !OBJECT_FILLER.has(w));
}

/**
 * A cheque as investor lists write it. Only ones that say so for any business: a restaurant's Average
 * check, a hotel's First check-in, a venue's Average ticket and a franchise's Minimum investment are
 * none of them a cheque.
 */
const CHEQUES = ["cheque", "cheque size", "check size", "ticket size"];
/** A firm's first cheque isn't surely its usual one, so it is asked about. The least and the most of either are the same fact. */
const FIRST_CHEQUES = CHEQUES.flatMap((c) => [`first ${c}`, `initial ${c}`]);
/** Names with a word before or after them: "Min check size", "First cheque minimum". */
const withWord = (names: readonly string[], ...words: string[]) => names.flatMap((n) => words.flatMap((w) => [`${w} ${n}`, `${n} ${w}`]));

/**
 * Names that mean the same thing, by meaning, written as people write them: each is read through
 * contentWords, so a plural or a filler word ("at", "of") doesn't matter. A meaning's words are
 * what the reason names.
 */
export const SYNONYMS: ReadonlyArray<{ meaning: string; names: readonly string[] }> = [
  { meaning: "where it is based", names: ["hq", "headquarters", "head office", "main office", "based", "based in", "location", "located", ...["hq", "headquarters"].flatMap((w) => [`${w} city`, `${w} location`]), "office location", "fund hq", "company hq", "firm hq", "global hq", "global headquarters", "headquartered in"] },
  { meaning: "a city", names: ["city", "town", "town/city", "city/town"] },
  { meaning: "a country", names: ["country", "nation", "country/region"] },
  { meaning: "a region", names: ["state", "region", "province", "county", "state/region", "state/province"] },
  {
    meaning: "the places it covers",
    names: [
      ...["geography", "country", "region", "location"].flatMap((p) => [`${p} focus`, `investment ${p}`, `${p} of investment`, `${p} invested in`]),
      ...["geography", "geographic focus", "geographical focus", "regional focus", "geo focus", "where it invests", "where they invest", "invests where"],
    ],
  },
  { meaning: "a sector", names: ["sector", "industry", "focus", "vertical", "category", "sector focus", "industry focus", "investment focus", "focus area", "investment sector"] },
  { meaning: "a job title", names: ["title", "job title", "role", "position", "job", "designation"] },
  {
    meaning: "the rounds it invests in",
    names: [
      ...["stages", "round", "rounds", "investment stage", "invests at", "stage focus", "funding stage", "investment round", "preferred stage"],
      ...["stage of investment", "stage invested in", "stages they invest in", "round focus", "round of investment"],
    ],
  },
  { meaning: "a web address", names: ["website", "site", "web", "homepage", "web address"] },
  { meaning: "a LinkedIn page", names: ["linkedin", "linkedin profile"] },
  { meaning: "an X account", names: ["twitter", "x", "twitter handle", "x handle", "twitter account", "x account"] },
  { meaning: "how many people work there", names: ["company size", "team size", "employees", "employee count", "headcount", "staff", "number of employees"] },
  { meaning: "a cheque size", names: ["check", "ticket", "investment size", "typical check", "average cheque", "average cheque size", ...CHEQUES, ...withWord(CHEQUES, "typical", "range")] },
  { meaning: "its first cheque", names: FIRST_CHEQUES },
  { meaning: "its smallest cheque", names: withWord(["check", "ticket", ...CHEQUES, ...FIRST_CHEQUES], "smallest", "minimum", "min", "lowest") },
  { meaning: "its largest cheque", names: withWord(["check", "ticket", ...CHEQUES, ...FIRST_CHEQUES], "largest", "maximum", "max", "highest", "biggest") },
  { meaning: "the money it manages", names: ["aum", "assets under management", "fund size", "size of fund"] },
  { meaning: "how many investments it made", names: ["investments", "investments made", "portfolio size", "portfolio count", "deals", "deal count", "deals made", "number of investments", "total investments"] },
  { meaning: "its recent investments", names: ["recent investments", "latest investments", "recent deals", "portfolio companies", "recent portfolio companies"] },
  { meaning: "its notable investments", names: withWord(["investments", "portfolio companies"], "notable", "selected", "key", "example") },
  { meaning: "a description", names: ["description", "about", "bio", "summary", "overview"] },
  { meaning: "when it started", names: ["founded", "year founded", "founding year", "established", "year established"] },
];

/** Each synonym's words, plurals and filler off ("Invests at" is "invest"), so names compare as they are written. */
const MEANING_OF = new Map<string, string>(SYNONYMS.flatMap((g) => g.names.map((n) => [lightWords(n).join(" "), g.meaning] as const).filter(([k]) => !!k)));

/** "Invests in" names sectors or places, never the rounds of "Invests at": the one name a small word changes. */
const WHAT_IT_INVESTS_IN = "what it invests in";
const INVESTS_IN = /^(what )?(it |they )?invest(s|ing)? in$/;

/**
 * Two meanings that can be one fact given two ways, so names of theirs that share a word are asked
 * about: a bare Country can be where a firm is based or where it invests. Any other two known
 * meanings are two facts, whatever words or letters their names share: Stage focus and Sector focus,
 * State and Stage.
 */
const MAY_BE_ONE = new Set(
  (
    [
      ["where it is based", "a city"],
      ["where it is based", "a country"],
      ["where it is based", "a region"],
      ["the places it covers", "a country"],
      ["the places it covers", "a region"],
      ["the places it covers", WHAT_IT_INVESTS_IN],
      ["how many investments it made", "its recent investments"],
      ["how many investments it made", "its notable investments"],
      ["its recent investments", "its notable investments"],
      ["how many investments it made", "a cheque size"],
      ["its first cheque", "a cheque size"],
      ["its first cheque", "its smallest cheque"],
      ["its first cheque", "its largest cheque"],
      ["a city", "a region"],
      ["a country", "a region"],
    ] as const
  ).flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]),
);

/** Names of amounts, and of places: two of a kind can share every value and still be two facts. */
const AMOUNTS: ReadonlySet<string> = new Set(["a cheque size", "its smallest cheque", "its largest cheque", "the money it manages"]);
/** What it invested in, and in how many. */
const INVESTMENTS: ReadonlySet<string> = new Set(["how many investments it made", "its recent investments", "its notable investments"]);
const HOW_MANY = /\b(size|count|number|no|total|made)\b|#/i;
const PLACES: ReadonlySet<string> = new Set(["where it is based", "a city", "a country", "a region", "the places it covers"]);

/**
 * The meaning a name has in SYNONYMS, or null: by its words as written first ("Fund size" is the
 * money a fund manages, "Company size" how many people work there), and only then without the
 * record's own words ("Fund HQ" is where it is based). A word alone that could mean either, such
 * as "Size", means nothing here. `type`: what it holds, as a Latest investment of dates is when, not in what.
 */
export function meaningOf(label: string, type?: FieldType | null): string | null {
  // Someone checks in to a hotel or a gym: "in" is left out of a name's words, and Check alone is a cheque.
  if (/\bcheck(ed)?[\s-]*(in|out)s?\b/i.test(label)) return null;
  if (INVESTS_IN.test(label.toLowerCase().replace(/[^a-z]+/g, " ").trim())) return WHAT_IT_INVESTS_IN;
  // Investments to date are how many it made, and Deals to date no Deal date. Only these two: Jobs to date is no job title.
  const light = lightWords(label.replace(/\b(investments|deals) to date\b/i, "$1"));
  if (!light.length) return null;
  const bare = light.filter((w) => !OBJECT_FILLER.has(w));
  const meaning = MEANING_OF.get(light.join(" ")) ?? (bare.length ? MEANING_OF.get(bare.join(" ")) : null) ?? null;
  if (type === "date" && (INVESTMENTS.has(meaning ?? "") || /^\W*(date of )?last investments?( date)?\W*$/i.test(label))) return "when it last invested";
  // How many locations it has isn't where it is.
  return meaning && PLACES.has(meaning) && /\b(number|no|total|count)\b/i.test(label) ? null : meaning;
}

// --- Options -------------------------------------------------------------------------------------

/** Known ways of writing one option, by their plain form. */
const OPTION_VARIANTS: Readonly<Record<string, string>> = {
  artificialintelligence: "ai",
  softwareasaservice: "saas",
  businesstobusiness: "b2b",
  businesstoconsumer: "b2c",
  healthtech: "healthtech",
  healthcaretechnology: "healthtech",
  financialtechnology: "fintech",
  preseedround: "preseed",
  seedround: "seed",
};

/** An option's label as compared: letters and digits only, "&" as "and", lower case, known variants as one. */
export function optionKey(label: string): string {
  const p = plainName(label.replace(/&/g, " and "));
  return OPTION_VARIANTS[p] ?? p;
}

/** The live option a value names, ignoring case, spacing, hyphens and known variants, or null. */
export function matchOption(value: string, options: readonly FieldOption[]): FieldOption | null {
  const k = optionKey(value);
  if (!k) return null;
  return options.find((o) => !o.archivedAt && optionKey(o.label) === k) ?? null;
}

/** How many of the distinct values name a live option of the field. */
export function optionOverlap(values: readonly string[], field: RecordField): { matched: number; of: number } {
  const distinct = [...new Set(values.map(optionKey).filter(Boolean))];
  const keys = new Set(liveOptions(field).map((o) => optionKey(o.label)));
  return { matched: distinct.filter((k) => keys.has(k)).length, of: distinct.length };
}

// --- Types -----------------------------------------------------------------------------------------

const OPTION_FIELD_TYPES: ReadonlySet<FieldType> = new Set(["select", "multi_select", "status"]);

/** Whether a field of type `field` can hold a candidate of type `candidate`. Text holds anything. */
export function typeFits(candidate: FieldType | null | undefined, field: FieldType): boolean {
  if (field === "team_member" || field === "email" || field === "phone") return candidate === field;
  if (!candidate || field === "text") return true;
  if (candidate === field) return true;
  if (OPTION_FIELD_TYPES.has(candidate) && OPTION_FIELD_TYPES.has(field)) return true;
  if ((candidate === "number" || candidate === "currency") && (field === "number" || field === "currency")) return true;
  // A short text column fits a select when its values are the field's options (checked by overlap).
  return candidate === "text" && OPTION_FIELD_TYPES.has(field);
}

/** Letters apart, by the usual edit distance, stopping early past `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

// --- The check -------------------------------------------------------------------------------------

/** Distinct values at least this many before values count as evidence. */
const MIN_VALUES = 3;

/** The first word two names share that says what either holds, or undefined: not size, in Team size and Grant size. */
export function sharedWord(a: string, b: string): string | undefined {
  const words = contentWords(b);
  return contentWords(a).find((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && words.includes(w));
}

/** One field against one candidate. */
function matchOne(c: MatchCandidate, f: RecordField): FieldMatch {
  const values = c.values?.filter((v) => v.trim()) ?? [];
  const hasOpts = OPTION_FIELD_TYPES.has(f.type);
  const overlap = hasOpts && values.length ? optionOverlap(values, f) : null;
  const enough = !!overlap && overlap.of >= MIN_VALUES;
  const fits = typeFits(c.type ?? null, f.type);

  // A ready-made board field: only its exact label.
  if (f.preset) {
    if (plainName(f.label) !== plainName(c.label)) return NONE;
    if (enough && overlap!.matched / overlap!.of < 0.3) return { kind: "close", field: f, reason: "same_name_other_options", overlap: overlap! };
    return { kind: "same", field: f, reason: "same_name" };
  }

  if (nameKey(f.label) && nameKey(f.label) === nameKey(c.label)) {
    if (enough && overlap!.matched / overlap!.of < 0.3) return { kind: "close", field: f, reason: "same_name_other_options", overlap: overlap! };
    if (!fits) return { kind: "close", field: f, reason: "same_name" };
    return { kind: "same", field: f, reason: "same_name" };
  }

  const meaning = meaningOf(c.label, c.type);
  const other = meaningOf(f.label, f.type);
  const known = !!meaning && !!other;
  const two = known && meaning !== other && !MAY_BE_ONE.has(`${meaning}|${other}`);
  // The same amounts can be options of the smallest and the largest cheque, and the same countries of where a firm is and where it invests.
  if (two && [AMOUNTS, PLACES].some((kind) => kind.has(meaning) && kind.has(other))) return NONE;

  // Most values are its options: the same thing, whatever it is called.
  if (enough && overlap!.matched / overlap!.of >= 0.6) return { kind: "meaning", field: f, reason: "options", overlap: overlap! };

  if (meaning && meaning === other) {
    // A synonym whose values are mostly not the field's options is asked, not used.
    const otherValues = enough && overlap!.matched / overlap!.of < 0.3;
    return fits && !otherValues ? { kind: "meaning", field: f, reason: "synonym", word: meaning } : { kind: "close", field: f, reason: "synonym", word: meaning };
  }

  if (enough && overlap!.matched / overlap!.of >= 0.3) return { kind: "close", field: f, reason: "some_options", overlap: overlap! };

  const shared = sharedWord(c.label, f.label);
  // One in dates and one in words can be the same thing: Latest investment, where a cell says None yet, and Recent investment. Recent investments are their names.
  if (two && [c, f].every((x) => /\b(last|latest|recent) investment\b/i.test(x.label))) return { kind: "close", field: f, reason: "synonym", word: meaning };
  // Two known facts are two, whatever word their names share.
  if (two) return NONE;

  // A Portfolio of names is most likely its Recent investments, and one of how many is how many it made.
  const many = [c, f].map((x) => x.type === "number" || HOW_MANY.test(x.label));
  if (known && [meaning, other].every((m) => INVESTMENTS.has(m)) && many[0] === many[1]) return { kind: "close", field: f, reason: "synonym", word: "its investments" };
  // A first cheque is asked about a cheque, however either is spelt.
  if (known && [meaning, other].every((m) => m === "a cheque size" || m === "its first cheque")) return { kind: "close", field: f, reason: "synonym", word: "a cheque size" };

  if (shared) return { kind: "close", field: f, reason: "shared_word", word: shared };

  // Both spelt right, so neither is the other misspelt: State and Status.
  if ([[c.label, meaning], [f.label, other]].every(([name, m]) => m || GENERIC_WORDS.has(plainName(name!)))) return NONE;
  const ka = nameKey(c.label);
  const kb = nameKey(f.label);
  if (ka.length >= 5 && kb.length >= 5 && editDistance(ka, kb, 2) <= 2) return { kind: "close", field: f, reason: "typo" };
  if (ka.length >= 4 && kb.length >= 4 && editDistance(ka, kb, 1) <= 1) return { kind: "close", field: f, reason: "typo" };
  return NONE;
}

/** The fields a candidate is checked against: in use, on the list, never an email, phone or team member field. */
export function comparableFields(fields: readonly RecordField[], object?: RecordFieldObject): RecordField[] {
  return fields.filter((f) => !f.archivedAt && !f.erasingSince && (!object || f.object === object) && f.type !== "team_member" && f.type !== "email" && f.type !== "phone");
}

/**
 * The field in use with the same name, ignoring case, spaces, accents and a plural s, or null: a
 * new field never takes the name of one there already (the guard's first step).
 */
export function sameNameField(label: string, fields: readonly RecordField[], object?: RecordFieldObject): RecordField | null {
  const k = nameKey(label);
  if (!k) return null;
  return fields.find((f) => !f.archivedAt && !f.erasingSince && (!object || f.object === object) && nameKey(f.label) === k) ?? null;
}

/**
 * The best match for a candidate among a list's fields: the highest rank, the first in the list on
 * a tie. `exclude`: field ids already taken by another column of the same paste.
 */
export function matchField(c: MatchCandidate, fields: readonly RecordField[], opts: { exclude?: ReadonlySet<string> } = {}): FieldMatch {
  if (!plainName(c.label)) return NONE;
  let best: FieldMatch = NONE;
  for (const f of comparableFields(fields)) {
    if (opts.exclude?.has(f.key)) continue;
    const m = matchOne(c, f);
    if (MATCH_RANK[m.kind] > MATCH_RANK[best.kind]) best = m;
    if (best.kind === "same") break;
  }
  return best;
}

/** A pair of fields a brand already has that look like the same thing (Settings › Data model). */
export interface LookalikePair {
  a: RecordField;
  b: RecordField;
  kind: Exclude<MatchKind, "none">;
  reason: MatchReason;
  word?: string;
}

/**
 * The look-alike pairs on one list: fields in use whose names match by the same rules (values
 * aren't known here, only options). Board fields are left out: they are made by Set up for raising
 * on purpose. Each field is in at most a handful of pairs; the list is in field order.
 */
export function lookalikePairs(fields: readonly RecordField[]): LookalikePair[] {
  const live = comparableFields(fields).filter((f) => !f.preset);
  const out: LookalikePair[] = [];
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      if (a.object !== b.object) continue;
      const values = OPTION_FIELD_TYPES.has(a.type) ? liveOptions(a).map((o) => o.label) : undefined;
      const m = matchOne({ label: a.label, type: a.type, values }, b);
      if (m.kind !== "none" && m.reason) out.push({ a, b, kind: m.kind, reason: m.reason, ...(m.word ? { word: m.word } : {}) });
    }
  }
  return out;
}

// --- Words -----------------------------------------------------------------------------------------

/** Why a candidate matched a field, in a sentence (the sheet, the Add field box and the look-alike list). */
export function matchReasonWords(m: Pick<FieldMatch, "reason" | "overlap" | "word">, candidate: string, field: string): string {
  switch (m.reason) {
    case "same_name":
      return `Same name as your field ${field}.`;
    case "same_name_other_options":
      return `Same name as ${field}, but most values aren't its options.`;
    case "synonym":
      return `${candidate} and ${field} both name ${m.word ?? "the same thing"}.`;
    case "options":
    case "some_options":
      return `${m.overlap?.matched ?? 0} of ${m.overlap?.of ?? 0} values are already options of ${field}.`;
    case "shared_word":
      return `Both names share the word "${m.word ?? ""}".`;
    case "typo":
      return `${candidate} is a letter or two from ${field}.`;
    case "vizzy":
      return `Vizzy thinks ${candidate} may mean the same as ${field}.`;
    case "made_before":
      return `${field} was made for ${candidate} by an earlier paste.`;
    default:
      return "";
  }
}

/** The Add field box's warning when a label being typed looks like a field the brand has. */
export function addFieldWarning(field: Pick<RecordField, "label" | "object">): string {
  return `You have ${field.label} on ${field.object === "person" ? "People" : "Companies"}, which looks like the same thing.`;
}

/** The words of the look-alike check, for the help page and the house style test. */
export const MATCH_WORDS = {
  keepExisting: (label: string) => `Use ${label}`,
  createAnyway: (label: string) => `Create ${label} anyway`,
  lookalikesTitle: "Look-alike fields",
  lookalikesLead: "These pairs look like the same thing. Rename or archive one if they are. Merging two fields comes later.",
  lookalikesNone: "No look-alike fields.",
  sameNameHint: "A new field needs a name of its own. Use this one, or pick another name.",
} as const;
