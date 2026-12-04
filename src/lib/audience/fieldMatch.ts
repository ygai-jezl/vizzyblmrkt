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
export type MatchReason = "same_name" | "same_name_other_options" | "synonym" | "options" | "some_options" | "shared_word" | "typo" | "vizzy";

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

const RANK: Record<MatchKind, number> = { same: 3, meaning: 2, close: 1, none: 0 };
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

/** Words that say little about what a field holds: left out when names are compared. */
const FILLER = new Set([
  "a",
  "an",
  "the",
  "of",
  "and",
  "or",
  "for",
  "in",
  "on",
  "at",
  "to",
  "by",
  "per",
  "our",
  "your",
  "my",
  "their",
  "its",
  "s",
  "number",
  "total",
  "no",
  "count",
  "investor",
  "company",
  "firm",
  "fund",
  "organisation",
  "organization",
  "business",
  "url",
  "link",
  "page",
  "profile",
]);

/** A word as compared: lower case, accents off, a plural s taken off. */
function wordKey(w: string): string {
  return nameKey(w);
}

/** The words of a name that say what it holds, in order. */
export function contentWords(label: string): string[] {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(wordKey)
    .filter((w) => !FILLER.has(w));
}

/**
 * Names that mean the same thing, by meaning, written as people write them: each is read through
 * contentWords, so a plural or a filler word ("at", "of") doesn't matter. A meaning's words are
 * what the reason names.
 */
export const SYNONYMS: ReadonlyArray<{ meaning: string; names: readonly string[] }> = [
  { meaning: "where it is based", names: ["hq", "headquarter", "head office", "based", "based in", "location", "located", "hq city", "hq location", "office", "office location", "city", "town"] },
  { meaning: "a country", names: ["country", "nation", "country of origin"] },
  { meaning: "a region", names: ["state", "region", "province", "county"] },
  { meaning: "a sector", names: ["sector", "industry", "focus", "vertical", "category", "market", "space", "theme", "sector focus", "industry focus"] },
  { meaning: "a job title", names: ["title", "job title", "role", "position", "job", "designation"] },
  { meaning: "the rounds it invests in", names: ["stage", "round", "investment stage", "invests at", "stage focus", "funding stage", "investment round", "preferred stage"] },
  { meaning: "a web address", names: ["website", "site", "web", "homepage", "domain", "web address"] },
  { meaning: "a LinkedIn page", names: ["linkedin", "linkedin profile"] },
  { meaning: "an X account", names: ["twitter", "x", "twitter handle", "x handle"] },
  { meaning: "how many people work there", names: ["size", "employee", "headcount", "team size", "staff", "people"] },
  { meaning: "a cheque size", names: ["cheque", "check", "check size", "cheque size", "ticket", "ticket size", "investment size", "typical check", "typical cheque"] },
  { meaning: "the money it manages", names: ["aum", "assets under management", "size of fund"] },
  { meaning: "how many investments it made", names: ["investment", "investments made", "investment made", "portfolio size", "portfolio count", "deal", "deal count", "deals made"] },
  { meaning: "its recent investments", names: ["recent investment", "latest investment", "recent deal", "portfolio company", "recent portfolio company"] },
  { meaning: "a description", names: ["description", "about", "bio", "summary", "overview"] },
  { meaning: "when it started", names: ["founded", "year founded", "founding year", "established", "year established"] },
];

/** Each synonym's words as contentWords gives them ("Invests at" is "invest"), so names compare as they are written. */
const MEANING_OF = new Map<string, string>(SYNONYMS.flatMap((g) => g.names.map((n) => [contentWords(n).join(" "), g.meaning] as const).filter(([k]) => !!k)));

/** The meaning a name has in SYNONYMS, or null. */
export function meaningOf(label: string): string | null {
  const words = contentWords(label);
  if (!words.length) return null;
  return MEANING_OF.get(words.join(" ")) ?? null;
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

  // Most values are its options: the same thing, whatever it is called.
  if (enough && overlap!.matched / overlap!.of >= 0.6) return { kind: "meaning", field: f, reason: "options", overlap: overlap! };

  const meaning = meaningOf(c.label);
  if (meaning && meaning === meaningOf(f.label)) {
    // A synonym whose values are mostly not the field's options is asked, not used.
    const otherValues = enough && overlap!.matched / overlap!.of < 0.3;
    return fits && !otherValues ? { kind: "meaning", field: f, reason: "synonym", word: meaning } : { kind: "close", field: f, reason: "synonym", word: meaning };
  }

  if (enough && overlap!.matched / overlap!.of >= 0.3) return { kind: "close", field: f, reason: "some_options", overlap: overlap! };

  const a = contentWords(c.label);
  const b = contentWords(f.label);
  const shared = a.find((w) => w.length >= 3 && b.includes(w));
  if (shared) return { kind: "close", field: f, reason: "shared_word", word: shared };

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
 * The best match for a candidate among a list's fields: the highest rank, the first in the list on
 * a tie. `exclude`: field ids already taken by another column of the same paste.
 */
export function matchField(c: MatchCandidate, fields: readonly RecordField[], opts: { exclude?: ReadonlySet<string> } = {}): FieldMatch {
  if (!plainName(c.label)) return NONE;
  let best: FieldMatch = NONE;
  for (const f of comparableFields(fields)) {
    if (opts.exclude?.has(f.key)) continue;
    const m = matchOne(c, f);
    if (RANK[m.kind] > RANK[best.kind]) best = m;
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
} as const;
