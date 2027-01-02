import { comparableFields, lightWords, meaningOf } from "@/lib/audience/fieldMatch";
import { valueText } from "@/lib/audience/fields";
import { saysNothing } from "@/lib/crm/paste/columns";
import type { SectorKey } from "@/lib/types/raiseBrief";
import { optionIdsOf, optionLabel, type FieldValue, type FieldValues, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { chequeOf, chequeOfMinor, readCheque, type Cheque } from "./cheques";
import { cutWords, saysAnything, wordsIn, type Said, type Verdict } from "./phrases";
import { readPlaces, type PlaceOptions } from "./places";
import { readRounds, type SaidRounds } from "./rounds";
import { readSectors } from "./sectors";

/**
 * What a brand's own fields say about an investor (RAISE_BRIEF_ENABLED): the rounds and sectors it
 * backs, where it invests, where it is based and the cheques it writes. The fields are the brand's,
 * made by a pasted list, a tool or by hand, so each is found by its name: by the names below, then by
 * the meanings Paste a list knows (src/lib/audience/fieldMatch.ts). These names are only ever read on
 * a firm known to be an investor, so they can be wider than the paste's: a gym's Minimum investment
 * is no cheque, and an investor's is. Reads only. Pure.
 */

/** What a field can say. `either`: sectors or places, whichever its words are ("Invests in"). */
export type FactKey = "rounds" | "sectors" | "invests" | "based" | "either" | "smallest" | "largest" | "size" | "fund" | "kind";

const BY_MEANING: Readonly<Record<string, FactKey>> = {
  "the rounds it invests in": "rounds",
  "a sector": "sectors",
  "the places it covers": "invests",
  "where it is based": "based",
  "a city": "based",
  "a country": "based",
  "a region": "based",
  "what it invests in": "either",
  "a cheque size": "size",
  "its smallest cheque": "smallest",
  "its largest cheque": "largest",
  "the money it manages": "fund",
};

const each = (befores: readonly string[], words: readonly string[]) => befores.flatMap((b) => words.map((w) => `${b} ${w}`));
const WANTED = ["target", "preferred"];
const MONEY_IN = ["investment", "cheque", "check", "ticket", "cheque size", "check size", "ticket size", "investment size", "investment amount"];

const NAMES: Readonly<Partial<Record<FactKey, readonly string[]>>> = {
  rounds: [
    ...each([...WANTED, "typical", "entry"], ["stage", "round"]),
    ...["funding round", "stage preference", "round preference", "stages they back", "rounds they back", "stages backed", "company stage", "startup stage", "stage of company", "stage round"],
  ],
  sectors: [
    ...each(WANTED, ["sector", "industry", "vertical"]),
    ...["sector preference", "industry preference", "sectors of interest", "industries of interest", "area of interest", "interests", "sectors they back", "thesis", "investment thesis", "theme", "vertical focus", "specialism", "specialty", "speciality"],
  ],
  invests: [
    ...each(WANTED, ["country", "region", "geography", "location"]),
    ...["country preference", "region preference", "geography preference", "geographic preference", "location preference", "countries they invest in", "regions they invest in", "coverage", "geographic coverage", "areas covered"],
  ],
  either: ["market", "target market"],
  smallest: [...each(["min", "minimum", "smallest", "lowest"], MONEY_IN), ...MONEY_IN.flatMap((m) => [`${m} min`, `${m} minimum`, `${m} from`])],
  largest: [...each(["max", "maximum", "largest", "biggest", "highest"], MONEY_IN), ...MONEY_IN.flatMap((m) => [`${m} max`, `${m} maximum`, `${m} up to`])],
  size: [...each(["average", "typical", "usual", "first", "initial"], MONEY_IN), ...MONEY_IN.map((m) => `${m} range`), "investment amount", "amount invested", "how much they invest", "sweet spot"],
  fund: ["current fund size", "latest fund size", "last fund size", "fund value", "fund amount", "assets"],
  kind: ["type", "investor type", "type of investor", "firm type", "fund type", "organisation type", "organization type", "investor category", "kind", "kind of investor"],
};

const key = (name: string) => lightWords(name).join(" ");
const BY_NAME = new Map(Object.entries(NAMES).flatMap(([fact, names]) => names.map((n) => [key(n), fact as FactKey] as const)));

/** Where a firm is, as many lists head it: "HQ country". */
const HQ = /^hq\s+(?=(country|city|town|state|region|province|county|location)$)/i;
const INVESTORS = /^investor['’]?s?\s+/i;
/** Several places are where a firm invests ("Countries"). One is where it is ("Country"). */
const SEVERAL = /^(countries|cities|towns|states|regions|provinces|counties|locations)$/i;
const STATE = /^(state|region|province|county)s?$/i;
const COUNTRY = /^(country|countries)$/i;

/** A name without the money it is in, or a number after it to keep it apart: "Min cheque £k", "Sector 2". */
const withoutMoney = (label: string) =>
  label
    .replace(/[$£€₹]\s*(k|mm?|mn|bn)?\b/gi, " ")
    .replace(/\b(GBP|USD|EUR|CAD|AUD|NZD|INR|SGD|CHF|SEK|NOK|DKK|AED|JPY)\b/g, " ")
    .replace(/\s\d{1,2}\s*$/, " ")
    .replace(/\s+/g, " ")
    .trim();
/** And without what is in brackets: "Invests at (multi select)", "Cheque size (thousands)". */
const withoutBrackets = (name: string) => name.replace(/\([^)]*\)?/g, " ").replace(/\s+/g, " ").trim();

function factOfName(name: string): FactKey | null {
  if (SEVERAL.test(name.replace(INVESTORS, ""))) return "invests";
  if (HQ.test(name)) return "based";
  const meaning = meaningOf(name);
  return BY_NAME.get(key(name)) ?? (meaning ? (BY_MEANING[meaning] ?? null) : null);
}

/** What a field with this name says about an investor, or null. What is in brackets counts first: "Check size (min)" is the smallest. */
export function factOf(label: string): FactKey | null {
  const name = withoutMoney(label);
  return factOfName(name) ?? factOfName(withoutBrackets(name));
}

/** A place's name by itself: "HQ state" is state. */
const placeWord = (label: string) => withoutBrackets(withoutMoney(label)).replace(INVESTORS, "").replace(HQ, "");

export interface FactField {
  fact: FactKey;
  field: RecordField;
}

const READ_TYPES: ReadonlySet<RecordField["type"]> = new Set(["text", "select", "multi_select", "status", "number", "currency"]);

/** The brand's fields on one list that say something about an investor, in the list's order. A person's say only where they are. */
export function factFields(fields: readonly RecordField[], object: RecordFieldObject): FactField[] {
  return comparableFields(fields, object).flatMap((field) => {
    const fact = READ_TYPES.has(field.type) ? factOf(field.label) : null;
    return fact && (object === "company" || fact === "based") ? [{ fact, field }] : [];
  });
}

/** What a firm's record says about it as an investor. */
export interface InvestorSays {
  rounds: SaidRounds;
  sectors: Said<SectorKey>;
  /** The countries it invests in, and those it is based in. */
  invests: Said<string>;
  based: Said<string>;
  /** Where the people there are, when its own record doesn't say. Someone can live where their firm isn't, so it only ever adds a fit (brief/read.ts). */
  basedByPeople?: ReadonlySet<string>;
  cheque: Cheque | null;
  /** Its record says how big its fund is, whatever it says. */
  fund: boolean;
  /** What kind of investor it is, and the city, headquarters or country it is in, in the list's own words. */
  kind: string | null;
  where: string | null;
}

const nothing = <K extends string>(): Said<K> => ({ yes: new Map<K, string>(), maybe: new Set<K>(), doubt: new Set<K>(), any: null, not: new Set<K>(), less: null, unread: [] });

/** Two that say the same kind of thing, as one: all that either names, less what either leaves out. */
function both<K extends string>(a: Said<K>, b: Said<K>): Said<K> {
  const not = new Set([...a.not, ...b.not]);
  const kept = (k: K) => !not.has(k);
  return {
    yes: new Map([...b.yes, ...a.yes].filter(([k]) => kept(k))),
    maybe: new Set([...a.maybe, ...b.maybe].filter(kept)),
    doubt: new Set([...a.doubt, ...b.doubt].filter(kept)),
    any: a.any ?? b.any,
    not,
    less: [a.less, b.less].filter(Boolean).join(", ") || null,
    unread: [...a.unread, ...b.unread],
  };
}

const eitherIdea = (a: Verdict, b: Verdict): Verdict => (a === "fits" || b === "fits" ? "fits" : a === "out" || b === "out" ? "out" : "unknown");

/** What a field holds in the list's own words, or null when it holds none, or only a dash or N/A. A multi select's choices are kept in the order the list has them. */
export function wordsOf(field: RecordField, value: FieldValue | null | undefined): string | null {
  if (value === undefined || value === null || value === "") return null;
  const said = field.type === "multi_select" ? optionIdsOf(value).flatMap((id) => optionLabel(field, id) ?? []) : [valueText(field, value)];
  return said.filter((w) => !saysNothing(w)).join(", ") || null;
}

/** Before a list's amounts were kept whole, a paste cut "$1,000,000" into "$1" and "000". Nobody can put those back. */
const CUT_UP = /(^|, )000(?!\d)/;

function chequeIn(field: RecordField, value: FieldValue | null | undefined): Cheque | null {
  if (field.type === "currency") return typeof value === "number" ? chequeOfMinor(value, field.currency) : null;
  const words = wordsOf(field, value);
  return words && !(field.type === "multi_select" && CUT_UP.test(words)) ? readCheque(words, field.label) : null;
}

/** Which of a firm's places its line shows: its city, else its headquarters, its country, its region. */
function placeOrder(label: string): number {
  const word = placeWord(label);
  return /^(city|town)$/i.test(word) ? 0 : /^country$/i.test(word) ? 2 : STATE.test(word) ? 3 : 1;
}

const CHARS_SHOWN = 60;
/** A value on one line. */
const oneLine = (words: string): string => cutWords(words.replace(/\s+/g, " ").trim(), CHARS_SHOWN);

/** What one firm's values say, by the fields they are in. */
export function investorSays(facts: readonly FactField[], values: FieldValues | null | undefined): InvestorSays {
  const says: InvestorSays = { rounds: { ...nothing(), idea: "unknown", wantsSales: false, named: new Set() }, sectors: nothing(), invests: nothing(), based: nothing(), cheque: null, fund: false, kind: null, where: null };
  const cheques: Partial<Record<"smallest" | "largest" | "size", Cheque>> = {};
  const others: string[] = [];
  let shown = Infinity;
  for (const { fact, field } of facts) {
    const value = values?.[field.key];
    const words = wordsOf(field, value);
    if (!words) continue;
    if (fact === "smallest" || fact === "largest" || fact === "size") cheques[fact] ??= chequeIn(field, value) ?? undefined;
    if (fact === "fund") says.fund = true;
    // A plain number says none of the rest.
    if (field.type === "number" || field.type === "currency") continue;
    if (fact === "kind") says.kind ??= oneLine(words);
    if (fact === "rounds") {
      const rounds = readRounds(words);
      const { idea, wantsSales, named } = says.rounds;
      says.rounds = { ...both(says.rounds, rounds), idea: eitherIdea(idea, rounds.idea), wantsSales: wantsSales || rounds.wantsSales, named: new Set([...named, ...rounds.named]) };
      others.push(...rounds.unread);
    }
    if (fact === "sectors") says.sectors = both(says.sectors, readSectors(words));
    if (fact === "either") {
      const [sectors, places] = [readSectors(words), readPlaces(words)];
      // What is neither is unread in both, so neither can rule the firm out.
      const unread = sectors.unread.filter((w) => places.unread.includes(w));
      says.sectors = both(says.sectors, { ...sectors, unread });
      says.invests = both(says.invests, { ...places, unread });
    }
    if (fact === "invests" || fact === "based") {
      const place = placeWord(field.label);
      const heading: PlaceOptions["heading"] = STATE.test(place) ? "state" : COUNTRY.test(place) ? "country" : null;
      says[fact] = both(says[fact], readPlaces(words, { heading, one: fact === "based" }));
    }
    if (fact === "based" && placeOrder(field.label) < shown) {
      shown = placeOrder(field.label);
      says.where = oneLine(words);
    }
  }
  // Paste a list once read "Invests in" as "Invests at", so a rounds field can hold sectors and places
  // too. They fill a gap and can only add a fit: Research is a stage of a brand's own as often as Science.
  if (others.length) {
    const [sectors, places] = [readSectors(others.join(", ")), readPlaces(others.join(", "))];
    if (!saysAnything(says.sectors) && saysAnything(sectors)) says.sectors = { ...nothing(), yes: sectors.yes, any: sectors.any, unread: others };
    if (!saysAnything(says.invests) && saysAnything(places)) says.invests = { ...nothing(), yes: places.yes, any: places.any, unread: others };
  }
  return { ...says, cheque: chequeOf(cheques) };
}

/** A cheque's name that nothing else has: a sale is a Ticket, and a customer can pay by Check, for a total or an amount. */
const CHEQUE_NAME = /^(?!.*\b(?:total|amount|number|no|date)\b).*\bche(?:que|ck)s?\b/i;

/**
 * Only an investor's record says it: the cheques it writes, the money it manages, two rounds by name or any of them.
 * A single round proves nothing, as a business has one of its own and a customer's record can say it.
 *
 * Only names Paste a list knows for any business count here, never the wider ones above, so a
 * customer is never shown as an investor for what the brand called a field of its own.
 */
export function provesInvestor(facts: readonly FactField[], values: FieldValues | null | undefined): boolean {
  return facts.some(({ field }) => {
    const value = values?.[field.key];
    const words = wordsOf(field, value);
    if (!words) return false;
    const name = withoutMoney(field.label);
    const fact = BY_MEANING[meaningOf(name) ?? meaningOf(withoutBrackets(name)) ?? ""];
    if (fact === "fund") return /[1-9]/.test(words);
    if (fact === "smallest" || fact === "largest" || fact === "size") return CHEQUE_NAME.test(name) && wordsIn(name).length > 1 && !!chequeIn(field, value)?.currency;
    if (fact !== "rounds" || field.type === "number" || field.type === "currency") return false;
    const { named, any } = readRounds(words);
    return named.size > 1 || (!!any && wordsIn(any).length > 1);
  });
}
