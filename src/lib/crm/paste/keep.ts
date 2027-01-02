import { NAME_MAX, parseNewPerson } from "@/lib/audience/newPerson";
import { isLinkedInCompanyPage, linkedinKey, linkedinProfile, type LinkedInProfile } from "@/lib/audience/linkedin";
import { comparableFields, contentWords, lightWords, MATCH_RANK, matchField, matchOption, meaningOf, nameKey, optionKey, optionOverlap, plainName, sameNameField, sharedWord, type FieldMatch, type MatchReason } from "@/lib/audience/fieldMatch";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { FIELD_LIMITS, FIELD_TYPE_LABEL, isCalendarDay, liveOptions, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { convertValue, firmNameRank, headerKey, isFirmNameHeader, isPersonOnlyHeader, isProfileHeader, isNameHeader, plainNumber, saysNothing, STANDARD_COLUMNS, STANDARD_HEADERS, STANDARD_WORDS, type StandardColumn } from "./columns";
import { calledShort, calledSo, firmNames, siteFit, type NameCell } from "./firmName";
import { firmDomain } from "./rows";
import { PASTE_LIMITS, type Sheet, type SheetRow } from "./parse";
import type { LeftReason } from "./rows";

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): where every pasted column goes, and what each
 * row becomes. Pure; batch.ts stores what it reads on one card and apply.ts adds it.
 *
 * Columns:
 * - The standard ones (email, phone, names, the firm's name and web address) as before.
 * - The firm's name under another heading (Investor, Client, or Name), on the rows whose Company
 *   column doesn't give it, judged by the web address on each and by who is on the row (firmName.ts).
 *   Of two, each row takes the one that is its address, then one under a heading that says whose it is,
 *   Client before Name, then the one that fits better. The person on a row keeps the Name they go by.
 *   The column fills a field too when the brand has one under that heading, or when it says something
 *   else on some rows. A Name that is no firm's and nobody's isn't kept: the card says how many firms
 *   that leaves with none, and lists the column as left out when no row keeps it.
 * - A person's LinkedIn profile column is their way to reach them (linkedin.ts). A firm's LinkedIn
 *   page, and any other profile link, is a link field like any other column.
 * - City, State, Country and Location (with or without "Investor" before them) say where a person is
 *   on a row with someone to reach: one People field, Location, when two or more are there ("Austin,
 *   TX, United States"). On a row with a firm and nobody to reach they say where the firm is, so they
 *   go to Companies, each to a field of its own like any other column. A contact's own ("Contact City")
 *   never does, nor any of them when the firm has a column for one itself ("Company City" beside "City").
 * - Every other column is about a person (Title, Role) and goes to People; otherwise it goes to
 *   Companies when the list names firms, else to People.
 *
 * Fields: a column goes to the field with its name, or one an earlier paste made of it ("Exits
 * (number)"). Without one that can hold it, it goes to the best by the look-alike check
 * (src/lib/audience/fieldMatch.ts) of those that no other column has the name of: one that means the
 * same is filled, and one that is only close, or less near than another column's, is asked about.
 * Nothing close: a new field under the column's own name, with a type worked out from the values,
 * ticked unless fewer than 1 row in 10 has one. Columns share a field when they have one name (Sector
 * and Sectors) and don't hold two things (a firm's Status, and its contact's), or when one that finds
 * none only repeats another that means the same (AUM and Fund size) and the field can take all that both
 * say. Otherwise each has its own, so nothing in either is lost. What the records on the rows hold
 * already says which of two columns keeps a field, where a column went the last time, and where a
 * question starts.
 *
 * Rows: an email, a phone, or a LinkedIn profile makes a person; a firm's web address makes a
 * company; a row with both makes both, the person linked to the firm. Someone, or a firm, on several
 * rows is one record, each row filling what the ones above it left empty unless it says something else:
 * of someone, in any column of the list, as two can share a mailbox.
 * A row that calls the firm something else, such as its next fund, a branch or another campaign, is about
 * that one: what a firm's first row says is the firm's, and such a later row gives it a name at most.
 */

export type PlanItemKind = "existing" | "new" | "ask";

export interface PlanItem {
  /** "c0", "c1", …: how a choice names it. */
  id: string;
  /** The columns it reads, as written (several for Location). */
  headers: string[];
  object: RecordFieldObject;
  kind: PlanItemKind;
  /** The field the brand has (existing, and the default of ask). */
  fieldKey: string | null;
  fieldLabel: string | null;
  reason: MatchReason | null;
  overlap?: { matched: number; of: number };
  word?: string;
  /** The new field it would make (new, and the other choice of ask). */
  label: string;
  type: FieldType;
  /** A new select or multi select's options, in the order found. */
  options: string[];
  /**
   * Whether a new text field starts ticked "Vizzy can read this field" on the sheet, where the admin
   * can change it before Add: a People one does. A firm's does only when its name says something
   * about the firm itself (firmMeaning: where it is based, its sector, the rounds it invests in and
   * the like) and no row of the paste carries a person; generic free text (Notes, Comments, Other)
   * starts unticked. Stored on a firm's field only while Vizzy reads company fields and text fields
   * (VIZZY_COMPANY_FIELDS_ENABLED, AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED, at Add).
   */
  vizzyReads: boolean;
  /** A new field is made unless unticked; an ask uses the field the brand has unless "new" is chosen. */
  ticked: boolean;
  /** Rows with a value in it. */
  filled: number;
  /** A person's column with values, all on rows with nobody to reach, so nobody keeps them. */
  nobody?: true;
  /** The first value, as pasted, at most 80 characters. Never a person's address or phone. */
  example: string | null;
  /**
   * For an ask: what Add does unless the admin chooses. "new" when the field the brand has can't
   * hold most of the values (a number field for names, a date field for years), has something else for
   * the records here, or is most likely another thing (Country for a Country focus).
   */
  defaultUse?: "existing" | "new";
  /** Rows where two columns of this item held different values: the first is kept, the rest counted. */
  conflicts?: number;
  /**
   * Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED): the list the field the brand has is on,
   * when it isn't `object`. A firm's column that a People field already means is asked: the firm
   * (a new field, `object`) by default, or that People field (`fieldKey`), whose values then go on
   * the people of each row.
   */
  fieldObject?: RecordFieldObject;
  /**
   * A place on a list with both kinds of row, the ones this item takes: "people", the rows with
   * someone to reach, or "firms", the rows with a firm and nobody to reach.
   */
  rows?: "people" | "firms";
}

/** One way an item gets its value: a column, or a place's columns joined in this order ("Leeds, United Kingdom"). */
export interface ItemWay {
  columns: number[];
  /** Read only from rows with a firm and nobody to reach: a place, which is the firm's there. */
  alone?: boolean;
}

/** Where an item's values come from: on each row the first way with a value, or all of them together for lists of choices. */
export interface ItemSource {
  ways: ItemWay[];
  together?: boolean;
}

export type ColumnDest =
  | { kind: "standard"; column: StandardColumn }
  | { kind: "linkedin" }
  /** Read by an item, or by two for a place on a list with both kinds of row (`ColumnPlan.from`). */
  | { kind: "item" }
  | { kind: "left" };

export interface ColumnPlan {
  dest: ColumnDest[];
  items: PlanItem[];
  /** The columns each item reads, in the items' order. */
  from: ItemSource[];
  /**
   * The columns that name the firm on each row where no Company column does, the one it takes first, or null
   * first when they only name a thing of the firm's (a campaign). The same column can be a person's Name too, or
   * a fact of its own on other rows.
   */
  firmName?: ReadonlyMap<number, readonly (number | null)[]>;
  /** Each row is a campaign, a grant or the like of its firm's, under Name. */
  things?: boolean;
  /** Rows with a firm whose Name could be a person's or a campaign's and is nobody's there, so it isn't kept. */
  namesLeft?: ReadonlySet<number>;
  /**
   * How the header was read, header names (the sheet's chips). With the column check on, the firm's
   * name and web address carry an example too, never a person's details.
   */
  read: Array<{ header: string; as: string; example?: string }>;
  left: string[];
  /** A column of people's LinkedIn profiles was read. */
  linkedin: boolean;
  isHeader: boolean;
  /**
   * With the column check on: columns with values but no name (1 based, as the sheet counts them),
   * each with an example, left out until the sheet names them.
   */
  unnamed?: Array<{ column: number; example: string | null }>;
  /** With the column check on: rows had more cells than the header has names. */
  wider?: { names: number; cells: number };
}

/** The firm, the place and the people words that make a header about a firm, not a person. */
const FIRM_WORDS = /\b(company|firm|fund|organi[sz]ation|business|brand|page)\b/i;
/** The names of the office a firm is run from. */
const HEAD_OFFICE = /\b(hq|headquarter(s|ed)?|(head|main) office)\b/i;
/** The parts of a place, in the order Location joins them. */
const PLACE_PART: ReadonlyMap<string, number> = new Map([["location", 0], ["city", 1], ["town", 1], ["state", 2], ["region", 2], ["province", 2], ["county", 2], ["country", 3]]);

const STANDARD_BY_KEY = new Map<string, StandardColumn>(STANDARD_COLUMNS.flatMap((c) => STANDARD_HEADERS[c].map((h) => [headerKey(h), c] as const)));
/** Whether a heading could name the firm: Company and Shop, or Investor and Client. */
const couldNameFirm = (header: string): boolean => isFirmNameHeader(header) || STANDARD_BY_KEY.get(headerKey(header)) === "company_name";

/** A place header's part (City 1, State 2, Country 3), with or without "Investor" before it, or null. */
function placePart(header: string): number | null {
  const words = header
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean)
    .filter((w) => w !== "investor" && w !== "investors" && w !== "person" && w !== "contact");
  return words.length === 1 ? (PLACE_PART.get(nameKey(words[0]!)) ?? null) : null;
}

/** The meanings (fieldMatch's SYNONYMS) of where a firm is, and of where it invests or works. */
const WHERE_BASED = "where it is based";
const PLACES_COVERED = "the places it covers";

/** What a new field's name has after its column's when a field in use has that one: "Exits (number)", "Exits (number) 2". */
const MADE_AFTER = new RegExp(` \\((new|${Object.values(FIELD_TYPE_LABEL).join("|")})\\)( \\d+)?$`, "i");

/** A column's name as a field's, with what goes after it: the name is cut so both fit. */
const nameWith = (name: string, after = "") => `${name.replace(/\s+/g, " ").trim().slice(0, FIELD_LIMITS.labelChars - after.length).trim()}${after}`;

/** Whether a field has a column's very name, as much of it as a field's can have. */
const isCalled = (field: RecordField, name: string) => plainName(field.label) === plainName(nameWith(name));

/** A name without "Investor" before it: Investor type is Type. Not one with a meaning of its own (Investor stage is the rounds it backs). */
const withoutInvestor = (name: string) => (meaningOf(name) ? name : name.replace(/^\s*investor(['’]s|s)?\s+(?=\S)/i, ""));

/** A name's words, each said one way: HQ and Head office are Headquarters, and a check a cheque. */
const wordsOf = (name: string) => lightWords(name.replace(HEAD_OFFICE, "headquarters")).map((w) => (w === "check" ? "cheque" : w));

/** A place that is a person's in so many words: never where their firm is. */
const CONTACT_HEADER = /\b(contact|person)/i;

/** The names of a place's parts, with one that only comes beside another (Country/Territory/Region): alone it is a sales one. */
const PLACE_NAMES: ReadonlyMap<string, number> = new Map([...PLACE_PART, ["territory", 2]]);
/** Words beside those that only say whose it is, that it is a name, or join two of them: Company City, City (HQ), Country Name, Town or City. */
const BESIDE_PLACES = [
  ...["company", "firm", "fund", "organisation", "organization", "business", "investor", "contact", "person"],
  ...["hq", "headquarters", "headquartered", "head", "main", "primary", "office", "base", "based", "name", "of", "in", "or", "and"],
];

/**
 * What names say about places. `read`: the headings read as who is on a list, so Supplier Country is the
 * firm's own where Supplier names it, and somebody else's where Company does. Not where it invests or gives
 * grants, for Investment Country beside Investment Firm.
 */
function placeReader(read: readonly string[] = []) {
  const theirs = read.flatMap((h) => h.split(/[^A-Za-z]+/)).filter(couldNameFirm);
  const beside = new Set([...BESIDE_PLACES, ...theirs].map(nameKey));

  /** The parts of a place a name says when it says nothing else, as written: country and region, for HQ Country/Region. */
  const words = (name: string): string[] => {
    const said = name.toLowerCase().replace(/['’]s\b/g, "").split(/[^a-z]+/).filter((w) => w && !beside.has(nameKey(w)));
    return said.every((w) => PLACE_NAMES.has(nameKey(w))) && said.some((w) => PLACE_PART.has(nameKey(w))) ? said : [];
  };

  /** Which part of a place a column of the firm's own says: the country, for HQ Country/Region, or all of it (0), for HQ and for City, State. */
  const part = (name: string): number => {
    const parts = words(name).map((w) => PLACE_NAMES.get(nameKey(w))!);
    return parts.includes(1) && parts.some((p) => p > 1) ? 0 : Math.max(0, ...parts);
  };

  /**
   * What a name says about a place on Companies: where the firm is ("one": HQ, Country, State/Region),
   * where it works or invests ("many": Countries, Geography), or where its contact is ("contact":
   * Contact City).
   */
  const kind = (name: string): "one" | "many" | "contact" | null => {
    const places = words(name);
    if (places.length) return CONTACT_HEADER.test(name) ? "contact" : places.some((w) => w.endsWith("s")) ? "many" : "one";
    const m = meaningOf(name);
    return m === WHERE_BASED ? "one" : m === PLACES_COVERED ? "many" : null;
  };

  /** Whether two names on Companies say two things about a firm's places, so they are never one fact, however close: Country, Countries and Contact Country. */
  const apart = (a: string, b: string): boolean => {
    const [x, y] = [kind(a), kind(b)];
    return !!x && !!y && x !== y;
  };

  return { part, kind, apart };
}

export const placesApart = placeReader().apart;

// --- Types -------------------------------------------------------------------------------------------

const LINK = /^(https?:\/\/|www\.)\S+$/i;
/** The types that aren't words. */
const NOT_WORDS: ReadonlySet<FieldType> = new Set(["number", "date", "link", "checkbox"]);
const YES_NO = new Set(["yes", "no", "true", "false", "y", "n"]);

/** A comma between two sizes, the first and the last of which can be open ended: 0-100,100-250 and 50-249,250+. */
const BETWEEN_SIZES = /(?:(?<!\d)(0|[1-9]\d{0,2})\s?[-\u2013]|[<\u2264]|\b(?:under|below|less than|fewer than|up to))\s?(\d{1,3}),(?=[1-9]\d\d\s?(?:[-\u2013]\s?\d|\+))/gi;

/** The parts of a multi value: split on commas, semicolons and bars, but never on an amount's own commas ($1,000,000, ₹2,00,00,000, £1,500-2,500+). */
export function partsOf(v: string): string[] {
  return v
    .replace(BETWEEN_SIZES, (said: string, from: string | undefined, to: string) => (from && Number(from) >= Number(to) ? said : `${said.slice(0, -1)};`))
    .split(/[;|]|(?<!\d),|,(?!(?:\d\d,)*\d{3}(?!\d))/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Headers that name a place: a place's own commas ("San Francisco, CA") never make a list. */
const PLACE_HEADER = /\b(hq|headquarters?|head\s*office|city|cities|town|location|located|based|address|country|countries|state|region|province|county|office)\b/i;

/**
 * The type a new field takes from its values (and its header):
 * - a link, a date or a box when every value is one; a number when every value is a plain number
 *   with no leading zero (0123 is a code, kept as text);
 * - a place's column (HQ, City, Location, Address) and a column about a person (Title, Role) stay
 *   text: their values are each their own;
 * - a multi select only on 4 rows or more, when lists are common, most choices come back on other
 *   rows, and choices aren't fragments such as two-letter codes;
 * - a select only on 8 rows or more, with at most 12 choices each used about 3 times or more, or on
 *   any number of rows when its field has to be one (`choices`), never a multi select;
 * - text otherwise. Options in the order found, variants as one.
 */
export function inferType(values: readonly string[], header = "", choices = false): { type: FieldType; options: string[] } {
  const vals = values.map((v) => v.trim()).filter(Boolean);
  if (!vals.length) return { type: "text", options: [] };
  if (vals.every((v) => LINK.test(v))) return { type: "link", options: [] };
  if (vals.every((v) => plainNumber(v) !== null) && !vals.some((v) => /^[+-]?0\d/.test(v.replace(/\s+/g, "")))) return { type: "number", options: [] };
  if (vals.every((v) => isCalendarDay(v))) return { type: "date", options: [] };
  if (vals.length >= 2 && vals.every((v) => YES_NO.has(v.toLowerCase()))) return { type: "checkbox", options: [] };
  if (PLACE_HEADER.test(header) || (header && isPersonOnlyHeader(header))) return { type: "text", options: [] };
  const distinct = (list: string[]) => {
    const seen = new Map<string, string>();
    for (const v of list) if (!seen.has(optionKey(v))) seen.set(optionKey(v), v);
    return [...seen.values()];
  };
  const lists = vals.map(partsOf);
  const multiCells = lists.filter((l) => l.length >= 2).length;
  const allParts = lists.flat();
  const opts = distinct(allParts);
  // How many rows each choice is on: a list's choices come back on other rows.
  const rowsOf = new Map<string, number>();
  for (const l of lists) for (const k of new Set(l.map(optionKey))) rowsOf.set(k, (rowsOf.get(k) ?? 0) + 1);
  const repeating = [...rowsOf.values()].filter((n) => n >= 2).length;
  const fragments = allParts.filter((p) => p.replace(/[^A-Za-z0-9]/g, "").length <= 2).length;
  if (
    !choices &&
    vals.length >= 4 &&
    multiCells / vals.length >= 0.3 &&
    allParts.every((p) => p.length <= 40) &&
    opts.length <= FIELD_LIMITS.options &&
    lists.every((l) => l.length <= FIELD_LIMITS.multiSelect) &&
    opts.length <= allParts.length * 0.6 &&
    repeating >= opts.length / 2 &&
    fragments <= allParts.length * 0.3
  ) {
    return { type: "multi_select", options: opts };
  }
  const single = distinct(vals);
  if ((choices || (vals.length >= 8 && single.length * 3 <= vals.length)) && single.length <= 12 && vals.every((v) => v.length <= 40)) {
    return { type: "select", options: single };
  }
  return { type: "text", options: [] };
}

/** An example that is never a person's address or phone, cut to 80 characters. A day (2026-11-11) only looks like a phone. */
function exampleOf(values: readonly string[]): string | null {
  const v = values.find((x) => x.trim() && !x.includes("@") && (isCalendarDay(x.trim()) || !/\+?\d[\d ().-]{6,}/.test(x)));
  return v ? v.trim().slice(0, 80) : null;
}

// --- The plan ------------------------------------------------------------------------------------------

/**
 * How much of a column a field the brand has can hold: for a field with options, the share of
 * values that already are its options (raw text is never turned into options by default); for any
 * other field, the share it stores as they are.
 */
export function fitRatio(values: readonly string[], field: RecordField): number {
  const vals = values.map((v) => v.trim()).filter(Boolean);
  if (!vals.length) return 1;
  if (field.type === "select" || field.type === "multi_select" || field.type === "status") {
    const o = optionOverlap(field.type === "multi_select" ? vals.flatMap(partsOf) : vals, field);
    return o.of ? o.matched / o.of : 1;
  }
  return vals.filter((v) => storedValue(field, v) !== null).length / vals.length;
}

/** Whether a field can be the default for a column: half its values already options, or 8 in 10 stored as they are. */
export function fitsField(values: readonly string[], field: RecordField): boolean {
  const optioned = field.type === "select" || field.type === "multi_select" || field.type === "status";
  return fitRatio(values, field) >= (optioned ? 0.5 : 0.8);
}

export interface PlanLists {
  person: readonly RecordField[];
  company: readonly RecordField[];
}

/** A field's name without what newName put after it: Exits, for "Exits (number)" and "Exits (number) 2". */
export function bareLabel(field: RecordField): string {
  return field.label.trim().replace(MADE_AFTER, "");
}

/** Whether newName made a field's name from a column's. */
function isMadeFrom(field: RecordField, name: string): boolean {
  const after = MADE_AFTER.exec(field.label.trim())?.[0];
  return !!after && nameWith(name, after).toLowerCase() === field.label.trim().toLowerCase();
}

/** A row's first filled cell among some columns: undefined when they are all empty, null when it was too long to read. */
function firstOf(cells: SheetRow["cells"], cols: readonly number[]): string | null | undefined {
  for (const i of cols) if (cells[i] !== "") return cells[i] ?? null;
  return undefined;
}

/** A name, or a way to reach someone, on a row, as firstOf reads it: a dash or N/A is none. */
const nameIn = (cells: SheetRow["cells"], cols: readonly number[]) => firstOf(cells, cols.filter((i) => cells[i] === null || !saysNothing(cells[i] ?? "")));

const EMAIL_MAX = 320;
const PHONE_MAX = 40;

/** The columns read as one of the standard ones. */
const standardColumns = (dest: readonly ColumnDest[], column: StandardColumn) => dest.flatMap((d, i) => (d.kind === "standard" && d.column === column ? [i] : []));

/**
 * The columns everyone's lists have: the standard ones (a field of the brand's own named Shop or Store
 * wins over the firm's name), and the first one of people's LinkedIn profiles. A firm's page is a field.
 */
function standardDest(sheet: Sheet, lists: PlanLists): ColumnDest[] {
  const dest: ColumnDest[] = sheet.header.map((h) => {
    const key = headerKey(h);
    const column = key && !isProfileHeader(h) ? STANDARD_BY_KEY.get(key) : undefined;
    const named = (key === "shop" || key === "store") && [...lists.person, ...lists.company].some((f) => !f.archivedAt && headerKey(f.label) === key);
    return column && !named ? { kind: "standard", column } : { kind: "left" };
  });
  const linkedin = sheet.header.findIndex((h, i) => {
    if (dest[i]!.kind !== "left" || !/linked\s*in/i.test(h) || FIRM_WORDS.test(h)) return false;
    const values = columnValues(sheet, i);
    return values.filter(isLinkedInCompanyPage).length <= values.filter((v) => linkedinProfile(v)).length;
  });
  if (linkedin >= 0) dest[linkedin] = { kind: "linkedin" };
  return dest;
}

/** The person and the firm on each row, by the keys their records are kept under. `profile`: the person's, when there is nothing else to reach them by. */
export function rowKeys(sheet: Sheet, lists: PlanLists): Array<{ cells: SheetRow["cells"]; person: string | null; profile: LinkedInProfile | null; company: string | null }> {
  const { on } = rowReader(sheet, standardDest(sheet, lists));
  return sheet.rows.map(({ cells }) => {
    const { person, reach, profile, domain } = on(cells);
    return { cells, person, profile: person && !reach.email && !reach.phone ? profile : null, company: domain };
  });
}

/** What the records on a sheet's rows hold already, by row: the values of its person's fields and its firm's, by field key; nothing for one that isn't here. */
export type HeldOnRows = ReadonlyMap<SheetRow["cells"], Partial<Record<RecordFieldObject, Readonly<Record<string, unknown>>>>>;

/** Who and what a row carries. */
interface OnRow {
  email: string | null | undefined;
  phone: string | null | undefined;
  profile: LinkedInProfile | null;
  site: string | null | undefined;
  /** Its firm's web address. */
  domain: string | null;
  /** Someone to reach, by the key they are kept under: an email, a phone or a LinkedIn profile, whatever else the row says about them. */
  person: string | null;
  reach: { email: string | null; phone: string | null };
  /** Its email or phone can't be read, so the whole row is left out. */
  left: "bad_email" | "bad_phone" | null;
}

/** How each row is read, the same for the plan and for what the rows become. */
function rowReader(sheet: Sheet, dest: readonly ColumnDest[]) {
  const at = { email: standardColumns(dest, "email"), phone: standardColumns(dest, "phone"), site: standardColumns(dest, "website"), first: standardColumns(dest, "first_name"), last: standardColumns(dest, "last_name"), full: standardColumns(dest, "full_name") };
  const liCol = dest.findIndex((d) => d.kind === "linkedin");
  const known = new Map<SheetRow["cells"], OnRow>();
  const look = (cells: SheetRow["cells"]): OnRow => {
    const email = nameIn(cells, at.email);
    const phone = nameIn(cells, at.phone);
    const liCell = liCol >= 0 ? cells[liCol] : undefined;
    const profile = typeof liCell === "string" ? linkedinProfile(liCell) : null;
    const site = nameIn(cells, at.site);
    const found = contactOf(email, phone);
    const left = typeof found === "string" ? found : null;
    const reach = found && typeof found !== "string" ? found : { email: null, phone: null };
    const person = left ? null : reach.email || reach.phone?.trim() || (profile ? linkedinKey(profile) : null);
    return { email, phone, profile, site, domain: !left && typeof site === "string" ? firmDomain(site) : null, person, reach, left };
  };
  const on = (cells: SheetRow["cells"]): OnRow => {
    if (!known.has(cells)) known.set(cells, look(cells));
    return known.get(cells)!;
  };
  /**
   * The column that names the person on a row with no First Name or Last Name, or null: the first with a
   * name, passing over one that names firms or campaigns on this list (`firms`) while another has theirs.
   * But where that is only the start of one passed over, which names no firm here, it is that one: Kim
   * Sample, before Kim.
   */
  const nameOn = ({ row, cells }: SheetRow, firms: Pick<ColumnPlan, "firmName" | "things">): number | null => {
    if (nameIn(cells, [...at.first, ...at.last]) !== undefined) return null;
    const filled = at.full.filter((i) => nameIn(cells, [i]) !== undefined);
    const named = new Set([...(firms.firmName?.values() ?? [])].flat());
    const theirs = filled.find((i) => !named.has(i) && !(firms.things && isNameHeader(sheet.header[i]!))) ?? filled[0];
    if (theirs === undefined) return null;
    const start = `${(cells[theirs] ?? "").trim().toLowerCase()} `;
    return filled.slice(0, filled.indexOf(theirs)).find((i) => !firms.firmName?.get(row)?.includes(i) && cells[i]?.trim().toLowerCase().startsWith(start)) ?? theirs;
  };
  /** Whether a place on a row is its firm's: there is a firm, and nobody to reach. */
  const placesFirm = (cells: SheetRow["cells"]): boolean => !on(cells).person && !!on(cells).domain;
  return { at, on, nameOn, placesFirm };
}

/** A row's email and phone, checked as New person checks them; why the row is left out when they can't be read; or null with neither. */
function contactOf(email: string | null | undefined, phone: string | null | undefined): { email: string | null; phone: string | null } | "bad_email" | "bad_phone" | null {
  const address = email?.replace(/^mailto:/i, "");
  if (email === null || (address && address.length > EMAIL_MAX)) return "bad_email";
  if (phone === null || (phone && phone.length > PHONE_MAX)) return "bad_phone";
  if (email === undefined && phone === undefined) return null;
  const parsed = parseNewPerson({ ...(address ? { email: address } : {}), ...(phone ? { phone } : {}) });
  if (!parsed.ok) return parsed.error === "invalid_phone" ? "bad_phone" : "bad_email";
  return { email: parsed.value.email ? normalizeEmail(parsed.value.email) : null, phone: parsed.value.phone };
}

/** How two values are compared: letters and digits, or as written when there are none (a name in another script). */
const saidKey = (v: string) => optionKey(v) || v.trim().toLowerCase();

/** What a column says on a row, or a place's columns joined, each part once. `keys`: what it is compared by, the whole and each part. */
function wayOn(cells: SheetRow["cells"], columns: readonly number[]): { value: string; keys: string[]; cut: boolean } {
  const parts = new Map<string, string>();
  for (const i of columns) {
    const v = cells[i]?.trim();
    if (v && !parts.has(v.toLowerCase())) parts.set(v.toLowerCase(), v);
  }
  const value = [...parts.values()].join(", ");
  return { value, keys: value ? [...new Set([value, ...parts.values()].map(saidKey))] : [], cut: columns.some((i) => cells[i] === null) };
}

/**
 * What an item's columns say on a row: the first way with a value, or lists of choices put
 * together. `clash`: another says something else, which isn't kept.
 */
function saidOn(cells: SheetRow["cells"], ways: readonly ItemWay[], together = false): { value: string; clash: boolean; cut: boolean } {
  let value = "";
  let keys: string[] = [];
  let clash = false;
  let cut = false;
  for (const w of ways) {
    const on = wayOn(cells, w.columns);
    if (on.cut) cut = true;
    if (!on.value) continue;
    if (!value) [value, keys] = [on.value, on.keys];
    else if (together) {
      const seen = new Set(partsOf(value).map(saidKey));
      value = [value, ...partsOf(on.value).filter((x) => !seen.has(saidKey(x)))].join(", ");
    } else if (!on.keys.some((k) => keys.includes(k))) clash = true;
  }
  return { value, clash, cut };
}

/** Every column's values in a sheet, trimmed, empty ones left out. */
function columnValues(sheet: { rows: readonly SheetRow[] }, i: number): string[] {
  return sheet.rows.map((r) => r.cells[i]).filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim());
}

/** A round, as lists name them, anywhere in a cell. */
const ROUND = /\b(pre[\s-]?seed|seed|series[\s-]?[a-h])\b/i;

/** A cell that says nothing but rounds, with Growth and Early stage too, as an investor can also say you are too early. */
const ONLY_ROUNDS = /^([\s,;|/&+-]*(pre[\s-]?seed|seed|series|early|late|growth|angel|bridge|friends (and|&) family|venture|buyout|equity|(pre|post)[\s-]?revenue|idea|mvp|prototype|(pre[\s-]?)?[a-h]|stage|round|and|to)\b)+\s*$/i;

/** What a heading says of its numbers, not of what they are: GBP, $M, (£000s), 2026. But not the M of M&A. */
const UNIT = /\w*[$£€]\w*|\b(gbp|usd|eur|chf|cad|aud|nzd|inr|sgd|k|mm?|mn|bn|1?000s?|(thousand|million|billion)s?|20\d\d)\b(?!&)/gi;
const unitless = (name: string) => name.replace(UNIT, " ");

/** A heading that says how many: Number of partners, # of exits. But not Account #, which is its number. */
const COUNTS = /\b((number|no\.?) of|count)\b|^\s*#/i;

/** A cell that says how many: 40+, 100 to 150 and About 30. Not Oak Lane (2021). */
const HOW_MANY = /^\W*((about|around|over|under|up to|at least|circa|c|approx|(more|less) than)\b\W*)?\d/i;

/** Whether a name is for how many investments a firm made, or for them: Portfolio size, Deals and Investments. */
const counted = (name: string) => meaningOf(name) === meaningOf("Investments made");

/** Words that make two names two things, whatever else they share. */
const OPPOSITES = [[["first", "next"], ["last"]], [["start"], ["end"]], [["min", "minimum"], ["max", "maximum"]]] as const;

/** The guard's meanings (fieldMatch's SYNONYMS) that are about a firm itself, never a person. */
const FIRM_MEANINGS = new Set([
  "where it is based",
  "a city",
  "a country",
  "a region",
  "a sector",
  "the rounds it invests in",
  "the places it covers",
  "what it invests in",
  "how many people work there",
  "a cheque size",
  "its smallest cheque",
  "its largest cheque",
  "the money it manages",
  "how many investments it made",
  "its recent investments",
  "when it started",
]);

/**
 * Whether a column's name says something about the firm itself, by the guard's meanings: where it
 * is based, its sector, the rounds it invests in, its size, its investments and when it started. A
 * description only when the name says whose ("Fund description"); a bare Description, About or Bio
 * could be about anyone. Notes, Comments, Other and names it doesn't know are not.
 */
export function firmMeaning(header: string): boolean {
  const meaning = meaningOf(header);
  if (!meaning) return false;
  if (meaning === "a description") return contentWords(header).length < lightWords(header).length;
  return FIRM_MEANINGS.has(meaning);
}

/** A column on its way to a field, or a place's columns joined into one value. */
interface Want extends ItemWay {
  object: RecordFieldObject;
  /** Its headings, in the list's order. */
  headers: string[];
  /** What it goes by, and a new field of it: its heading, or Location for a person's joined place. */
  name: string;
  /** The rows that can keep it. */
  from: ReadonlySet<SheetRow>;
  /** Which rows it takes, on a list with both kinds. */
  rows?: PlanItem["rows"];
  /** What it means (fieldMatch's SYNONYMS). */
  meaning: string | null;
  /** The fields the brand has under its name, the nearest first. */
  own: RecordField[];
  /** What its values are: numbers, dates, links or boxes, else words; null when it has none. */
  shape: string | null;
}

/** The columns that say one thing, and what they hold: one field takes them all. */
interface Fact {
  id: number;
  object: RecordFieldObject;
  /** Its columns, the one whose value counts first. */
  wants: Want[];
  /** The fields the brand has under its name, the nearest first. */
  own: RecordField[];
  type: FieldType;
  options: string[];
  /** Lists of choices, put together on each row. */
  together: boolean;
  /** Each row's value, and of how many rows that can keep one. */
  values: string[];
  of: number;
  /** Its columns' values on every row, also where nobody can keep them. */
  all: string[];
}

/** The field a fact goes to, and why: filled, or asked about, starting at `use`. */
interface Settled {
  kind: "existing" | "ask";
  field: RecordField;
  match: FieldMatch;
  use: NonNullable<PlanItem["defaultUse"]>;
}

/**
 * Where each column of a sheet goes. `check` (PASTE_COLUMN_CHECK_ENABLED): the paste shows what goes
 * where (columns with no name kept and named on the card, examples for the firm's name and web
 * address, and a question where a firm's column or a person's place meets a People field). `held`:
 * what the records on the rows hold already.
 */
export function planColumns(sheet: Sheet, lists: PlanLists, opts: { check?: boolean; held?: HeldOnRows } = {}): ColumnPlan {
  const check = opts.check === true;
  const header = sheet.header;
  const rows = sheet.rows.length;
  const dest = standardDest(sheet, lists);
  const left: string[] = [];
  const shown = (h: string) => h.slice(0, PASTE_LIMITS.headerChars);
  const linkedin = dest.some((d) => d.kind === "linkedin");
  let known = dest.some((d) => d.kind !== "left");
  const read: ColumnPlan["read"] = header.flatMap((h, i) => {
    const d = dest[i]!;
    if (d.kind !== "standard") return [];
    // The firm's name and web address show an example; a person's details never do.
    const example = check && (d.column === "company_name" || d.column === "website") ? exampleOf(columnValues(sheet, i)) : null;
    return [{ header: shown(h), as: STANDARD_WORDS[d.column], ...(example ? { example } : {}) }];
  });
  header.forEach((h, i) => void (dest[i]!.kind === "linkedin" && read.push({ header: shown(h), as: "LinkedIn" })));

  // The rows with someone to reach, and those with a firm and nobody. A person's own column (their
  // title, their place) is read from the first only, since nobody on the others can keep it. A firm is
  // made from its web address: with none on the list, the other columns are about the people.
  const { at, on, nameOn, placesFirm } = rowReader(sheet, dest);
  const hasFirms = sheet.rows.some((r) => on(r.cells).domain);
  const peopleRows = sheet.rows.filter((r) => on(r.cells).person);
  const firmRows = sheet.rows.filter((r) => placesFirm(r.cells));
  const personRows = firmRows.length ? peopleRows : sheet.rows;

  const { firmName, things, namesLeft, peoples } = readFirmNames();
  const place = placeReader(read.map((r) => r.header));
  // Whether the rows carry a person: someone to reach, or a name that isn't the firm's.
  const peopleOnRows = peopleRows.length > 0 || sheet.rows.some((r) => nameIn(r.cells, [...at.first, ...at.last, ...at.full].filter((i) => !firmName?.get(r.row)?.includes(i))) !== undefined);

  // What the other columns say, the field each fact goes to, and an item for each.
  const worked = new Map<string, unknown>();
  let made = 0;
  const wants = wantsOf();
  const facts = factsOf(wants);
  const taken = { person: new Set<string>(), company: new Set<string>() };
  const settled = settle();
  const items: PlanItem[] = [];
  for (const f of facts) items.push(itemOf(f));
  askPeople();

  const from = facts.map((f): ItemSource => ({ ways: f.wants.map((w) => ({ columns: w.columns, ...(w.alone ? { alone: true } : {}) })), ...(f.together ? { together: true } : {}) }));
  header.forEach((h, i) => {
    from.forEach((s, at) => {
      if (!s.ways.some((w) => w.columns.includes(i))) return;
      const it = items[at]!;
      dest[i] = { kind: "item" };
      read.push({ header: shown(h), as: shown(it.kind === "existing" ? it.fieldLabel ?? it.label : it.label) });
      known = true;
    });
    if (dest[i]!.kind === "left" && h) left.push(shown(h));
  });
  const looksLikeData = (cell: string) => cell.includes("@") || /^https?:\/\//i.test(cell) || /^www\./i.test(cell) || /^\+?\d[\d ().-]{5,}$/.test(cell);
  // A column with values but no name: kept on the card with an example, never dropped without a word.
  const unnamed = check
    ? header.flatMap((h, i) => {
        if (h.trim() || dest[i]!.kind !== "left") return [];
        const values = columnValues(sheet, i);
        return values.length ? [{ column: i + 1, example: exampleOf(values) }] : [];
      })
    : [];
  return {
    dest,
    items,
    from,
    ...(firmName ? { firmName } : {}),
    ...(things ? { things } : {}),
    ...(namesLeft.size ? { namesLeft } : {}),
    read,
    left: left.slice(0, PASTE_LIMITS.columns),
    linkedin,
    isHeader: known && !header.some(looksLikeData),
    ...(unnamed.length ? { unnamed } : {}),
    // The note: the names written against the most cells a row has, whenever a column has no name.
    ...(check && (sheet.wider || unnamed.length) ? { wider: { names: header.filter((h) => h.trim()).length, cells: Math.max(sheet.wider?.cells ?? 0, header.length) } } : {}),
  };

  // --- The firm's name ---

  /**
   * The firm's name under another heading, on the rows with no Company column to give it. A column
   * that says nothing else becomes a firm's name column. A Name stays a person's too, on the rows
   * where they go by it. `peoples`: those that fill a People field too.
   */
  function readFirmNames(): Pick<ColumnPlan, "firmName" | "things"> & { namesLeft: ReadonlySet<number>; peoples: ReadonlySet<number> } {
    const given = standardColumns(dest, "company_name");
    // The rows a Company column names, and the firms, with how well the best of its names there fits the address.
    const done = new Set<number>();
    const named = new Map<string, number>();
    for (const { row, cells } of sheet.rows) {
      const [says, { domain }] = [nameIn(cells, given), on(cells)];
      if (says === undefined) continue;
      done.add(row);
      if (domain) named.set(domain, Math.max(named.get(domain) ?? 0, siteFit(says ?? "", domain)));
    }
    // Title, Role and the like, with a word in it: a row with one says something about a person.
    const jobs = header.flatMap((h, i) => (dest[i]!.kind === "left" && isPersonOnlyHeader(h) && !isFirmNameHeader(h) && placePart(h) === null ? [i] : []));
    const could = header.flatMap((h, column) => {
      const d = dest[column]!;
      // Name, or a heading that is nothing yet. Not a Shop or Store that is the brand's own field, as it can be a branch.
      const plain = d.kind === "standard" && d.column === "full_name" && isFirmNameHeader(h);
      if (!plain && !(d.kind === "left" && isFirmNameHeader(h))) return [];
      const says = sheet.rows.flatMap(({ row, cells: r }): NameCell[] => {
        const value = nameIn(r, [column])?.trim();
        const { domain, person, email, profile } = on(r);
        if (!value || (!domain && !person)) return [];
        const titled = jobs.some((i) => /\p{L}/u.test(r[i] ?? "") && !saysNothing(r[i]!));
        const said = (cols: readonly number[]) => nameIn(r, cols)?.trim() || null;
        const first = said(at.first);
        const others = at.full.filter((i) => i !== column);
        const someone = (!!person || titled) && !first;
        // A Name can be a project's or a grant's: it is only someone's where they are on the row and nothing else says who, and never with "for" in it.
        const name = someone ? said(others) : null;
        const full = said(others.filter((i) => !isFirmNameHeader(header[i]!))) ?? (/ for /i.test(name ?? "") ? null : name);
        return [{ row, value, domain, first, last: said(at.last), full, email: email ?? null, handle: profile?.handle ?? null, titled, unnamed: someone && !(full ?? name) }];
      });
      // One that Company names on another of its rows is named here only by what fits its web address as well, and by a Name only
      // when that is all of it: Fern Hill under Stockist, where Store has its branches.
      const open = ({ row, value, domain }: NameCell) => {
        const [best, fit] = [named.get(domain ?? ""), siteFit(value, domain ?? "")];
        return !done.has(row) && (best === undefined || (fit > 0 && (plain ? fit === 4 && !best : fit >= best)));
      };
      return [{ column, plain, says, cells: says.filter(open), done: says.filter((x) => !open(x)) }];
    });
    // Company has another name beside a Name: Fern Hill, for Fern Hill SEO.
    const another = sheet.rows.some(({ cells }) => could.some((c) => c.plain && differs(nameIn(cells, [c.column]), nameIn(cells, given))));
    const found = firmNames([...could].sort((a, b) => firmNameRank(header[a.column]!) - firmNameRank(header[b.column]!)), another);
    const firms = found ? { firmName: found.rows, things: found.things } : {};
    const peoples = new Set<number>();
    // The name each firm takes: its first.
    const names = new Map<string, string>();
    for (const { row, cells } of sheet.rows) {
      const { domain } = on(cells);
      const by = found?.rows.get(row)?.[0];
      const name = by === undefined ? nameIn(cells, given) : by === null ? null : cells[by];
      if (domain && name && !names.has(domain)) names.set(domain, saidKey(name));
    }

    for (const c of could) {
      const h = header[c.column]!;
      const fits = found?.examples.get(c.column);
      if (c.plain) {
        const goBy = sheet.rows.some((r) => on(r.cells).person && nameOn(r, firms) === c.column);
        // What it says is nobody's when no firm takes it either, unless it only repeats who is there, or the firm.
        const nobodys = fits === undefined && !goBy && c.says.some((x) => calledSo({ ...x, email: null, handle: null }) < 2 && !(x.domain && names.get(x.domain) === saidKey(x.value)));
        if (fits === undefined && !nobodys) continue;
        // It was read as a person's until now.
        const was = goBy ? -1 : read.findIndex((x) => x.header === shown(h));
        if (was >= 0) read.splice(was, 1);
        if (nobodys) {
          left.push(shown(h));
          continue;
        }
      } else {
        // What it says beside the names the firms take, wherever a field of it could keep that: on a row with nobody's firm, only a person's column.
        const says = sheet.rows.some(({ cells }) => {
          const value = nameIn(cells, [c.column]);
          const { domain, person } = on(cells);
          return !!value && (domain ? saidKey(value) !== names.get(domain) : !!person && isPersonOnlyHeader(h));
        });
        if (says ? fits === undefined : !c.cells.some((x) => x.domain)) continue;
        // A field the brand has under a heading is filled as before: a Companies one (an older paste made it), or a People one, for the store someone buys from.
        if (!says && !sameNameField(h, comparableFields(lists.company), "company")) {
          const field = countFilled([c.column], peopleRows) ? sameNameField(h, comparableFields(lists.person), "person") : null;
          if (field && fitsField(columnValues(sheet, c.column), field)) peoples.add(c.column);
          else dest[c.column] = { kind: "standard", column: "company_name" };
        }
      }
      const example = check ? exampleOf([fits ?? c.cells.find((x) => x.domain)!.value]) : null;
      read.push({ header: shown(h), as: STANDARD_WORDS.company_name, ...(example ? { example } : {}) });
    }

    // A Name that isn't the firm's, nor what someone on the row goes by, nor their whole name in other columns.
    const namesLeft = new Set<number>();
    for (const c of could) {
      for (const x of c.plain ? c.says : []) {
        if (!x.domain || done.has(x.row) || (found?.rows.get(x.row)?.[0] ?? null) !== null) continue;
        const r = sheet.rows.find((r) => r.row === x.row)!;
        if (!(on(r.cells).person && nameOn(r, firms) === c.column) && calledSo({ ...x, email: null, handle: null }) < 2) namesLeft.add(x.row);
      }
    }
    return { ...firms, namesLeft, peoples };
  }

  // --- The columns ---

  /** How many of some rows have a value in one of these columns. */
  function countFilled(cols: readonly number[], among: readonly SheetRow[]): number {
    return among.filter((r) => cols.some((i) => typeof r.cells[i] === "string" && r.cells[i]!.trim() !== "")).length;
  }

  /**
   * Every column that goes to a field, a person's joined place first. City, State, Country and
   * Location are the person's on a row with someone to reach, and the firm's on a row with nobody
   * (placesFirm). Where the firm has a column of its own for one of them (Company City beside City, HQ
   * beside Location), they are the person's on every row, though Countries still says where it works.
   */
  function wantsOf(): Want[] {
    const out: Want[] = [];
    const add = (cols: number[], object: RecordFieldObject, among: readonly SheetRow[], how: Partial<Want> = {}) => {
      const name = how.name ?? header[cols[0]!]!;
      const w: Want = { columns: cols, object, headers: cols.map((i) => header[i]!), from: new Set(among), meaning: null, own: fieldsNamed(name, object), shape: null, ...how, name };
      const { values } = saidBy([w]);
      const { type } = kindOf([w], values);
      out.push({ ...w, meaning: meaningOf(name), shape: !values.length ? null : NOT_WORDS.has(type) ? type : "words" });
    };
    const places = header.map((h, i) => (dest[i]!.kind === "left" ? placePart(h) : null));
    const placeCols = places.flatMap((p, i) => (p === null ? [] : [i]));
    const joined = placeCols.length >= 2;
    const kinds = header.map(place.kind);
    // The parts the firm has a column of its own for, and all of a place when those make one: Company City and Company Country.
    const own = header.filter((h, i) => dest[i]!.kind === "left" && places[i] === null && kinds[i] === "one" && columnValues(sheet, i).length);
    const firmsOwn = own.length ? [...own, own.join(" ")].map(place.part) : [];
    const theirs = peopleOnRows && placeCols.some((i) => kinds[i] === "one" && firmsOwn.includes(places[i]!));
    const firmPlaces = placeCols.filter((i) => kinds[i] !== "contact" && !(theirs && kinds[i] === "one") && (joined || isPersonOnlyHeader(header[i]!)));
    const onFirms = countFilled(firmPlaces, firmRows) > 0;
    const onPeople = !onFirms || countFilled(placeCols, peopleRows) > 0;
    // Which rows each takes is said only on a list with both kinds.
    const split = onFirms && peopleRows.length > 0;
    const forPeople: Partial<Want> = split ? { rows: "people" } : {};
    const forFirms: Partial<Want> = { alone: true, ...(split ? { rows: "firms" } : {}) };

    // On People, two or more are one Location.
    const personPlaces = !joined ? [] : onPeople ? placeCols : placeCols.filter((i) => !firmPlaces.includes(i));
    if (personPlaces.length) add(personPlaces, "person", personRows, { ...forPeople, columns: [...personPlaces].sort((a, b) => places[a]! - places[b]!), name: "Location" });

    header.forEach((h, i) => {
      if (dest[i]!.kind !== "left" || !plainName(h)) return;
      if (onFirms && firmPlaces.includes(i)) {
        if (onPeople && !joined) add([i], "person", personRows, forPeople);
        // On Companies each has a field of its own, like any other column. One no firm's row fills is only the people's.
        if (!onPeople || countFilled([i], firmRows)) add([i], "company", firmRows, forFirms);
        return;
      }
      if (personPlaces.includes(i)) return;
      // Investor name with nobody to reach beside it is a firm's.
      const persons = peoples.has(i) || (isPersonOnlyHeader(h) && !(isFirmNameHeader(h) && !countFilled([i], peopleRows)));
      // Without firms on the list, every column is about the people.
      add([i], persons || !hasFirms ? "person" : "company", persons ? personRows : sheet.rows);
    });
    // A field with another column's very name is that column's: Rounds isn't Round's own when both are here. And one made
    // for the second of two columns named Status isn't the first's.
    return out.map((w) => {
      const same = out.filter((o) => o.object === w.object && plainName(o.name) === plainName(w.name));
      const made = secondsOf(w);
      const laters = same.indexOf(w) < same.length - made.length ? made : [];
      return { ...w, own: w.own.filter((x) => !laters.includes(x) && (isCalled(x, w.name) || !out.some((o) => isCalled(x, o.name)))) };
    });
  }

  /**
   * The brand's fields with a column's name: as written first, then those an earlier paste made of it
   * (Exits (number) for Exits), then a plural s away (Exit), though never a board field's, nor where a
   * firm works for where it is.
   */
  function fieldsNamed(name: string, object: RecordFieldObject): RecordField[] {
    const list = comparableFields(lists[object], object);
    const as = [
      (x: RecordField) => isCalled(x, name),
      (x: RecordField) => isMadeFrom(x, name),
      (x: RecordField) => !x.preset && nameKey(x.label) === nameKey(name) && !(object === "company" && place.apart(name, x.label)),
    ];
    return [...new Set(as.flatMap((is) => list.filter(is)))];
  }

  // --- The facts ---

  /** Each column is a fact of its own, but those of one name (Sector and Sectors) are one, unless the brand has a field for each. */
  function factsOf(ws: readonly Want[]): Fact[] {
    const groups: Want[][] = [];
    for (const w of ws) {
      const g = groups.find((vs) => oneName(vs, w));
      if (g) g.push(w);
      else groups.push([w]);
    }
    // The column with the very name of the field the brand has counts first, then the list's order.
    return groups.map((vs) => factOf([...vs].sort((a, b) => Number(isNamed(b)) - Number(isNamed(a)))));
  }

  /**
   * The fields an earlier list made for the second of two columns of a name: Status (text), with no Status beside it. Not a
   * person's Stage or Cheque, whose type goes after its name when the investor board can't use it (newField).
   */
  function secondsOf(w: Want): RecordField[] {
    return onBoard(w) || isNamed(w) ? [] : w.own.filter((x) => isMadeFrom(x, w.name));
  }

  /** Whether it is a person's Stage or Cheque, which Set up for raising takes for the investor board. */
  function onBoard(w: Want): boolean {
    return w.object === "person" && ["stage", "cheque"].includes(nameKey(w.name));
  }

  /** Whether the brand has a field of a column's very name. */
  function isNamed(w: Want): boolean {
    return w.own.some((x) => isCalled(x, w.name));
  }

  /**
   * Whether a column has the name of others, but for a plural s: not when they hold numbers beside words
   * (Exit and Exits), nor when they say two things on a row and the brand has a field for each that could take them, or hardly any
   * of either's values is the other's (a firm's Status and its contact's, or a tracker's Stage and the Stages a
   * fund backs). A person's Stage and Stages are two as soon as they share no value. But a second Title, or any
   * column of a person's beside a second Email, is someone else's.
   */
  function oneName(vs: readonly Want[], w: Want): boolean {
    const shapes = new Set([...vs, w].flatMap((v) => v.shape ?? []));
    const each = vs.some((v) => v.own[0] && w.own[0] && v.own[0].key !== w.own[0].key);
    const twoPeople = w.object === "person" && (isPersonOnlyHeader(w.name) || at.email.length > 1);
    const twoThings = (v: Want) => {
      if (twoPeople) return false;
      const said = [v, w].map((x) => saidBy([x]).values);
      const [a, b] = said.map((x) => new Set(x.flatMap(partsOf).map(saidKey))) as [Set<string>, Set<string>];
      const both = [...a].filter((k) => b.has(k)).length;
      if (onBoard(w) && !both) return true;
      if (agree([v], [w]) !== null) return false;
      const fields = w.own.filter((x) => said.some((values) => fitsField(values, x)));
      return fields.some((x) => secondsOf(w).includes(x)) || fields.length > vs.length || (Math.max(a.size, b.size) >= 3 && both < 0.3 * Math.min(a.size, b.size));
    };
    return !each && shapes.size <= 1 && vs.some((v) => nameKey(v.name) === nameKey(w.name) && !neverOne(v, w) && !twoThings(v));
  }

  function factOf(ws: Want[]): Fact {
    // The field made for the second of two columns of one name isn't the first's, though the second has nothing in it on this list.
    const says = (w: Want) => saidBy([w]).values.length > 0;
    const own = [...new Set(ws.flatMap((w) => (says(w) || !ws.some(says) ? w.own : w.own.filter((x) => !secondsOf(w).includes(x)))))];
    // One list of choices is enough to put them together, unless the field takes one choice or none.
    const choices = ws.length > 1 && (!own[0] || own[0].type === "multi_select" || own[0].type === "text") && ws.some((w) => kindOf([w], saidBy([w]).values).type === "multi_select");
    const { values, of } = saidBy(ws, choices);
    const kind = kindOf(ws, values);
    const all = ws.flatMap((w) => w.columns).flatMap((i) => columnValues(sheet, i));
    return { id: (made += 1), object: ws[0]!.object, wants: ws, own: own.filter((x) => !ws.every((w) => onlyPlural(w.name, x, values))), ...kind, together: ws.length > 1 && (choices || kind.type === "multi_select"), values, of, all };
  }

  /** Whether a field has a name by a plural s alone and can't hold what a column says: Products, a number, isn't Product's own. */
  function onlyPlural(name: string, x: RecordField, values: readonly string[]): boolean {
    return !x.preset && nameKey(name) === nameKey(x.label) && !isCalled(x, name) && !fitsField(values, x);
  }

  /** Two that can't be one: on two lists, where a firm is and where it works, or a board field's column (its own name only). */
  function neverOne(v: Want, w: Want): boolean {
    return v.object !== w.object || (v.object === "company" && place.apart(v.name, w.name)) || ([v, w].some((x) => x.own[0]?.preset) && plainName(v.name) !== plainName(w.name));
  }

  /** Two whose names mean the same, or are the same but for "Investor" before one. */
  function meansTheSame(v: Want, w: Want): boolean {
    return (nameKey(withoutInvestor(v.name)) === nameKey(withoutInvestor(w.name)) || (v.meaning !== null && v.meaning === w.meaning)) && !neverOne(v, w);
  }

  /** On how many rows some columns and others both have a value, or null when one of those says two things (a part of a joined place will do). */
  function agree(ws: readonly Want[], us: readonly Want[]): number | null {
    let both = 0;
    for (const r of sheet.rows) {
      const [theirs, ours] = [ws, us].map((vs) => vs.filter((v) => v.from.has(r)).map((v) => wayOn(r.cells, v.columns).keys).filter((k) => k.length)) as [string[][], string[][]];
      if (!ours.length || !theirs.length) continue;
      if (![...theirs, ...ours].every((k) => theirs[0]!.includes(k[0]!))) return null;
      both += 1;
    }
    return both;
  }

  /**
   * Each row's value in some columns, of how many rows. A firm's place is a new field like any
   * other, so it is measured on the whole list; a person's column on the rows with someone to keep it.
   */
  function saidBy(ws: readonly Want[], together = false): { values: string[]; of: number } {
    const values = sheet.rows.map((r) => saidOn(r.cells, ws.filter((w) => w.from.has(r)), together).value).filter(Boolean);
    const [{ alone, from }] = ws as readonly [Want];
    return { values, of: alone ? rows : from.size };
  }

  /** The type and options of some columns: as the tool they are from says, else worked out from their values. */
  function kindOf(ws: readonly Want[], values: readonly string[]): { type: FieldType; options: string[] } {
    const told = ws.map((w) => sheet.kinds?.[w.columns[0]!]).find((k) => k);
    return told ? { type: told.type, options: [...(told.options ?? [])] } : inferType(values, ws[0]!.name);
  }

  // --- The field for each ---

  /** Worked out once for the whole plan. */
  function once<T>(key: string, make: () => T): T {
    if (!worked.has(key)) worked.set(key, make());
    return worked.get(key) as T;
  }

  /** Whether a field can hold most of what a fact says. */
  function holds(f: Fact, x: RecordField): boolean {
    return once(`holds ${f.id} ${x.key}`, () => fitsField(f.values, x));
  }

  /** What a fact says, each value once, and taken apart for a field of several choices, however few rows the column has, or when a select can't hold them whole. */
  function valuesFor(f: Fact, x: RecordField): string[] {
    const lists = x.type === "multi_select" || (f.type === "multi_select" && !(x.type === "select" && holds(f, x)));
    return once(`values ${f.id} ${lists}`, () => [...new Set(lists ? f.values.flatMap(partsOf) : f.values)]);
  }

  /** What a field is called, without what a paste put after its name: a type, or a number until December 2026 ("Invests at 2", beside an Invests at). */
  function calledBy(x: RecordField): string {
    return once(`called ${x.key}`, () => {
      const [, first = ""] = /^(.+) \d+$/.exec(x.label.trim()) ?? [];
      return first && sameNameField(first, lists[x.object], x.object) ? first : bareLabel(x);
    });
  }

  /** Whether a field's name means what a fact's does. */
  function alike(f: Fact, x: RecordField): boolean {
    return f.wants.some((w) => w.meaning !== null && w.meaning === meaningOf(calledBy(x)));
  }

  /**
   * What the records on a fact's rows have in a field: the same (`same` of them) or something else
   * (`other`). `went`: it looks to have gone there the last time, as each record here has the same in
   * it, they are at least as many as the rows that are new, and it can hold what those say.
   */
  function kept(f: Fact, x: RecordField): { same: number; other: number; went: boolean } {
    return once(`kept ${f.id} ${x.key}`, () => {
      const seen = new Set<unknown>();
      let [same, other, fresh, against] = [0, 0, 0, 0];
      for (const r of sheet.rows) {
        const said = saidOn(r.cells, f.wants.filter((w) => w.from.has(r)), f.together).value;
        const { person, domain } = on(r.cells);
        const has = opts.held?.get(r.cells)?.[f.object];
        // A record on several rows keeps what the first of them says, and a row that is left out keeps nothing.
        if (!said || !(f.object === "person" ? person : domain) || (has && seen.has(has))) continue;
        seen.add(has);
        const fits = takes(x, said);
        if (!has) {
          fresh += 1;
          if (!fits) against += 1;
        } else if (has[x.key] === undefined) against += fits ? 1 : 0;
        else if (holdsAll(x, has[x.key], said)) same += 1;
        else other += 1;
      }
      return { same, other, went: same > 0 && same >= fresh && !other && !against };
    });
  }

  /** How a field with a fact's own name matches it: by that name, and whether it can hold what it says. */
  function byName(f: Fact, x: RecordField): FieldMatch {
    const label = calledBy(x);
    const m = matchField({ label, type: f.type, values: valuesFor(f, x) }, [{ ...x, label }]);
    return { ...m, field: x, ...(m.kind === "same" && label !== x.label.trim() ? { reason: "made_before" as const } : {}) };
  }

  /**
   * The fields that mean what a fact does, the surest first, then those that are only close, and last any
   * that is most likely another thing (doubt). Of those that mean the same: one by its name before one by
   * its choices. Of those that are only close, one that means the same but for its unit. Of either, one that can hold
   * what it says, then one of its own name, then any before one of words. Then those that only share a word with it or are
   * a letter or two away (loose): the first on the brand's list, but for one that says as much of a place, and a field
   * called Stage last, as it can be where a firm is with you. A Stage with no rounds goes first to your Deal stage, or to
   * a field that has what it says for choices. One made for the second of two columns of its name isn't among them. `by`
   * is how each compares: two with the same are level.
   */
  function ranked(f: Fact, object: RecordFieldObject = f.object): Array<FieldMatch & { by: string }> {
    return once(`ranked ${f.id} ${object}`, () => {
      return comparableFields(lists[object], object)
        .filter((x) => object !== f.object || f.own.includes(x) || !f.wants.some((w) => isMadeFrom(x, w.name)))
        .flatMap((x) => {
          const label = calledBy(x);
          const values = valuesFor(f, x);
          // Investor type is Type. A board field takes that too, but never a plural s: Stages isn't its Stage. A number
          // that Set up for raising took as its Cheque keeps the other names of one, so a list pasted again finds it. One of
          // money doesn't: it has a currency, and a list's Check size can be in another.
          const key = x.preset ? plainName : nameKey;
          const same = (name: string) => key(withoutInvestor(name)) === key(withoutInvestor(label)) || (x.preset === "raise.cheque" && x.type === "number" && meaningOf(name) === meaningOf("Cheque"));
          const match = (a: string, b: string) => matchField({ label: a, type: f.type, values }, [{ ...x, label: b }]);
          // A unit says nothing of what a name means: Min cheque (£k) isn't your Cheque size. But one that means the same but
          // for its unit is only asked about, as Ticket size is by Cheque size (GBP).
          const of = (name: string) => {
            if (onlyPlural(name, x, f.values)) return { kind: "close" as const, field: x, reason: "shared_word" as const, word: nameKey(name) };
            const ours = same(name) ? label : name;
            const m = match(ours, label);
            // A Portfolio, Investments or Deals in words can be their names, so how many there are is only asked about it, and their names by a Portfolio size.
            if (sure(m) && !sameCount(f, x)) return { ...m, kind: "close" as const };
            if (sure(m) || x.preset) return m;
            const bare = match(unitless(ours), unitless(label));
            return sure(bare) ? { ...bare, kind: "close" as const } : bare;
          };
          const m = f.wants.map((w) => of(w.name)).reduce((a, b) => (MATCH_RANK[b.kind] > MATCH_RANK[a.kind] ? b : a));
          if (!m.field) return [];
          const other = !loose(m) && x.type !== "text";
          const by = [doubt(f, { ...m, field: x }) !== "new", isStage(f) && !rounds(f) && (tracks(label) || m.reason === "options"), sure(m), alike(f, x) || m.reason === "same_name" || m.reason === "synonym", !loose(m) && holds(f, x), !sure(m) && m.reason === "same_name", other, plainName(label) !== "stage", samePart(f, x), !loose(m) && sameCount(f, x), !loose(m) && near(f, x)];
          return [{ m: { ...m, field: x }, by: by.map(Number) }];
        })
        .sort((a, b) => b.by.map((n, i) => n - a.by[i]!).find((n) => n) ?? 0)
        .map(({ m, by }) => ({ ...m, by: by.join() }));
    });
  }

  /** Whether a name can be for where someone is with you, as Deal stage and Onboarding stage are. `surely`: not Target stage, which can be a round. */
  function tracks(name: string, surely = false): boolean {
    const words = wordsOf(name);
    return words.at(-1) === "stage" && meaningOf(name) === null && (!surely || /^(deal|pipeline|sale|lead|lifecycle|current|opportunity|outreach) stage$/.test(words.join(" ")));
  }

  /** Whether a name is for the rounds a firm backs, as Stages and Investment stage are. */
  function backs(name: string): boolean {
    return plainName(name) !== "stage" && meaningOf(name) === meaningOf("Round");
  }

  /** Whether a name only shares a word with a field's, or is a letter or two away: Orders, by Number of orders or Owner. */
  function loose(m: FieldMatch): boolean {
    return m.reason === "shared_word" || m.reason === "typo";
  }

  /** Whether a field that can hold what a column says begins with its whole name, as Intro from does for Intro and Last contacted for Last contact. Not for one that has a meaning: Round size isn't a Round. */
  function begins(f: Fact, x: RecordField): boolean {
    const [{ name, meaning }] = f.wants as [Want];
    const [ours, theirs] = [name, calledBy(x)].map((n) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) as [string[], string[]];
    return holds(f, x) && !meaning && ours.every((w, i) => (i < ours.length - 1 ? theirs[i] === w : !!theirs[i]?.startsWith(w)));
  }

  /** Whether a column is a Stage, which can be where someone is with you, or a round. */
  function isStage(f: Fact): boolean {
    return f.wants.some((w) => plainName(w.name) === "stage");
  }

  /** Whether a column's values are rounds: a cell says nothing else, or half of them name one. Not for one thesis that does. */
  function rounds(f: Fact): boolean {
    return f.values.some((v) => ONLY_ROUNDS.test(v)) || half(f);
  }

  /** Whether at least half of a column's values name a round, such as Seed or Series A. */
  function half(f: Fact): boolean {
    const named = f.values.filter((v) => ROUND.test(v)).length;
    return named > 0 && named >= f.values.length / 2;
  }

  /** Whether one of a fact and a field is a Stage with no rounds, and the other one of its kind, such as Deal stage. */
  function staged(f: Fact, x: RecordField): boolean {
    const called = calledBy(x);
    return !rounds(f) && (isStage(f) ? wordsOf(called).at(-1) === "stage" : (plainName(called) === "stage" || tracks(called, true)) && f.wants.some((w) => tracks(w.name)));
  }

  /** Whether a name says how many there are of something, as Order count and Portfolio size do. */
  function howMany(name: string): boolean {
    return COUNTS.test(name) || (counted(name) && /\b(size|total|made)\b/i.test(name));
  }

  /** Whether a fact's values and a field's name both say how many investments there are, or neither does: 40+ goes in Investments made, not in a Portfolio of names. */
  function sameCount(f: Fact, x: RecordField): boolean {
    const many = f.values.filter((v) => HOW_MANY.test(v)).length * 2 > f.values.length;
    return x.type === "number" || !counted(calledBy(x)) || many === howMany(calledBy(x));
  }

  /** Whether a match is sure enough to fill the field without asking. */
  function sure(m: FieldMatch): boolean {
    return m.kind === "same" || m.kind === "meaning";
  }

  /** The answer the question about a field that matches starts at, whatever it holds; null when it needs no question. */
  function doubt(f: Fact, m: FieldMatch): Settled["use"] | null {
    const x = m.field!;
    const [called, firm] = [calledBy(x), f.object === "company"];
    // Where a firm is, and where it works: Country and Countries are two things, but Region and Regions most likely one.
    const other = firm ? f.wants.find((w) => place.apart(w.name, called)) : undefined;
    if (other) return nameKey(other.name) === nameKey(x.label) && !isPersonOnlyHeader(other.name) ? "existing" : "new";
    // And how many there are is no place: Locations that says 14, by Office location.
    if (f.type === "number" && x.type === "text" && !COUNTS.test(called) && (place.kind(called) || hasPlace(called))) return "new";
    // A firm's Country, by a field that only has countries for choices (Ships to).
    if ((m.reason === "options" || m.reason === "some_options") && f.wants.every((w) => w.alone) && !alike(f, x)) return "new";
    // Two that only share a word, one of them a place's, are two things: Billing Country and Country of Origin, or a firm's Country, or its Country/Region and Region.
    const differs = (name: string) => {
      const [a, b] = [name, called].map((n) => ({ is: place.kind(n) !== null, part: place.part(n), words: wordsOf(n).sort().join(" ") })) as [{ is: boolean; part: number; words: string }, { is: boolean; part: number; words: string }];
      if (a.is && b.is) return firm && a.part > 0 && b.part > 0 && a.part !== b.part;
      return a.is || b.is ? firm : (hasPlace(name) || hasPlace(called)) && a.words !== b.words;
    };
    if (m.reason === "shared_word" && !(f.type === "number" && x.type === "number") && f.wants.every((w) => differs(w.name))) return "new";
    // So are the rounds a firm backs and anything that is none: Deal stage or Investment thesis, by Investment stage, or by the Stage (text) a paste made beside a Stage. But how many rounds can be yours, when that is a number.
    const its = backs(called) || (plainName(called) === "stage" && called !== x.label.trim());
    if (m.reason === "shared_word" && ((its && !half(f) && !(f.type === "number" && x.type === "number" && f.wants.every((w) => /\brounds\b/i.test(w.name)))) || f.wants.every((w) => backs(w.name) && tracks(called, true)))) return "new";
    // And how many, and who one is: Number of partners, by Partner. But Partners can say how many too, as in 10+.
    if (m.reason === "shared_word" && x.type === "text" && !/s$/i.test(called) && !COUNTS.test(called) && f.wants.every((w) => COUNTS.test(w.name) && lightWords(w.name).join() === lightWords(called).join())) return "new";
    // And the first of something and the last: Contract start date, by Contract end date.
    const opposite = (a: string, b: string) => OPPOSITES.some(([x, y]) => x.some((w) => lightWords(a).includes(w)) && y.some((w) => lightWords(b).includes(w)));
    if (f.wants.every((w) => opposite(w.name, called) || opposite(called, w.name))) return "new";
    // With the check on, where someone is and where their firm is: Location by Fund HQ, Headquarters City by City, and Supplier City by City.
    const firms = (name: string) => FIRM_WORDS.test(name) || HEAD_OFFICE.test(name) || anothers(name);
    const theirs = (name: string) => !firms(name) && (place.kind(name) !== null || hasPlace(name));
    return check && !firm && f.wants.every((w) => (theirs(w.name) && firms(called)) || (firms(w.name) && theirs(called))) ? "new" : null;
  }

  /** Whether a name has a place's word in it. */
  function hasPlace(name: string): boolean {
    return lightWords(name).some((w) => PLACE_PART.has(w));
  }

  /** Whether a place on People is another column's, or another field's, on a list that says who its people are: Supplier City, with a Supplier and a Contact Name. */
  function anothers(name: string): boolean {
    if (!hasPlace(name) || CONTACT_HEADER.test(name) || ![...at.first, ...at.last, ...at.full].length) return false;
    const things = header.filter((_, i) => dest[i]!.kind !== "standard" || standardColumns(dest, "company_name").includes(i));
    const whose = (n: string) => lightWords(n).filter((w) => w !== "name" && !PLACE_PART.has(w)).join(" ");
    return !!whose(name) && [...things, ...lists.person.map((x) => x.label)].some((n) => !hasPlace(n) && whose(n) === whose(name));
  }

  /** Whether a fact and a field say as much of a place, or neither says one: HQ is all of it, as Location is, and HQ City a part. */
  function samePart(f: Fact, x: RecordField): boolean {
    return place.part(f.wants[0]!.name) === place.part(calledBy(x));
  }

  /**
   * How near a fact's name is to a field's: for a place, from HQ to Based in to Location, City and the like (Head
   * office is nearer HQ than Based in is, and that nearer than Location), and how much of the longer name both have:
   * Cheque size, not Typical cheque, for Check size. So Order comments is as near Orders as it is Order notes.
   */
  function near(f: Fact, x: RecordField): number {
    const names = [f.wants[0]!.name, calledBy(x)];
    const [ours, theirs] = names.map((n) => wordsOf(n)) as [string[], string[]];
    const both = ours.filter((w) => theirs.includes(w)).length;
    const [a, b] = names.map((n) => (HEAD_OFFICE.test(n) ? 2 : hasPlace(n) ? 0 : 1)) as [number, number];
    return (1 - Math.abs(a - b) / 2 + both / Math.max(ours.length, theirs.length, 1)) / 2;
  }

  /**
   * The field each fact goes to. First the one with its name, or one an earlier paste made of it when
   * that can't hold what it says. With none that can, the best that no other column has by name (choice):
   * it is filled when it means the same, and asked about when it is only close, when a nearer one is another
   * column's, or when it is your Stage and the column has rounds. When several would take one, it goes to the column with more of its values there, then to
   * the nearer name (a count or a date last, for a field of words whose name doesn't say how many), then to the first on the list.
   *
   * What is left joins a column it only repeats, whose field can take all it says, or is asked about: its
   * own field, when that can't hold what it says, or the best that is still free. The question starts at a new one when that field can't
   * hold it either, or one before it that shares a word too can't, when the records have something else there, when a nearer
   * one is another column's or when the two are most likely two things (doubt), and at the field otherwise, or where its
   * values went. Any other column gets a field of its own.
   * Columns with no values come last, so they never keep a field from one with some.
   */
  function settle(): Map<Fact, Settled> {
    const out = new Map<Fact, Settled>();
    const give = (f: Fact, m: FieldMatch, use?: Settled["use"]) => {
      out.set(f, { kind: use ? "ask" : "existing", field: m.field!, match: m, use: use ?? "existing" });
      taken[f.object].add(m.field!.key);
    };
    const free = (x: RecordField) => !taken[x.object].has(x.key);
    /** The other columns that have a field by name, and no other yet. A blank one has only the first of its own: a tracker's blank Stage leaves Stage (text) to its Round. */
    const whose = (f: Fact, x: RecordField) => facts.filter((o) => o !== f && !out.has(o) && (o.values.length ? o.own.includes(x) : o.own.find(free) === x));
    /** Those with its very name, or that an earlier paste made it of, a Location read as the people's too. */
    const called = (f: Fact, x: RecordField) => facts.filter((o) => o !== f && o.wants.some((w) => isCalled(x, w.name) || isMadeFrom(x, w.name)));
    /** Whether a column is empty here and means the same as another, so it joins that. */
    const joins = (f: Fact, o: Fact) => !o.values.length && o.wants.some((v) => f.wants.some((w) => meansTheSame(v, w)));
    /**
     * The best field for a fact with none of its name, or whose own can't hold what it says: of those that match it as
     * well, or mean nearly the same, the one it went to the last time. A field of words can hold anything, so it is no better than the fact's own
     * unless its values are there: a tracker's Stage isn't the rounds in Invests at. One that an empty column here
     * has by name comes after all others that mean the same, unless its values are there, and after your Deal stage
     * for a Stage.
     */
    const choice = (f: Fact): FieldMatch | null => {
      const own = f.own.filter(free);
      const could = ranked(f).filter(({ field: x }) => free(x!) && whose(f, x!).every((o) => joins(f, o)) && (!own.length || (!own.includes(x!) && (x!.type !== "text" || kept(f, x!).went))));
      const certain = (m: FieldMatch) => (sure(m) || staged(f, m.field!)) && doubt(f, m) !== "new";
      const nobodys = could.filter((m) => (certain(m) && ![...whose(f, m.field!), ...called(f, m.field!)].some((o) => !o.values.length)) || kept(f, m.field!).went);
      const all = nobodys.length ? nobodys : could;
      const best = all.filter((m) => certain(m) === certain(all[0]!) || (!loose(m) && kept(f, m.field!).went));
      // When the first is only loose and can't hold what it says, one that begins with its whole name goes before it: Intro from, not Intro date, for Intro.
      const named = best[0] && !holds(f, best[0].field!) ? best.find((m) => begins(f, m.field!)) : undefined;
      return best.find((m) => kept(f, m.field!).went) ?? named ?? best[0] ?? null;
    };
    /** Where the question about it starts, or null when it needs none. */
    const startOf = (f: Fact, m: FieldMatch): Settled["use"] | null => {
      const { same, other, went } = kept(f, m.field!);
      // How many investments it made, and how much one is, are two things: Deal value, or Investment (£), by Deals.
      const many = (name: string) => counted(name) && (COUNTS.test(name) || !/\b(investment|deal)\b/i.test(name));
      const much = (name: string) => !many(name) && (counted(name) || /\b(value|size|amount|min(imum)?|max(imum)?|typical|average|range)\b/i.test(name));
      const two = f.wants.every((w) => (many(w.name) && much(calledBy(m.field!))) || (much(w.name) && many(calledBy(m.field!))));
      const [fits, why, all] = [holds(f, m.field!), doubt(f, m) ?? (two ? "new" : null), ranked(f)];
      // An Amount that Set up for raising took as its Cheque is asked about where people have other amounts there.
      const clash = m.field!.preset === "raise.cheque" && !alike(f, m.field!) && other > same;
      // And so is one of words called Stage by a column of rounds, as it can be where a firm is with you.
      const vague = m.field!.type === "text" && plainName(m.field!.label) === "stage";
      if (sure(m) && fits && !why && !clash && (went || (m === all[0] && !vague))) return null;
      // A nearer one is another column's. One of that column's very name counts only when it means the same as this, and yours doesn't. And HQ City is still your City when another column has your HQ.
      const theirs = (n: FieldMatch) => called(f, n.field!).length > 0 && sure(m);
      const at = all.findIndex((x) => x.field === m.field);
      const nearer = !staged(f, m.field!) && all.slice(0, at).some((n) => n.by !== all[at]!.by && (samePart(f, n.field!) || !samePart(f, m.field!)) && !theirs(n));
      // Of those that only share a word, the first on the list is the likeliest: when that is free and can't hold what it says, a question about a later one starts at a new one too.
      const before = lists[f.object].slice(0, lists[f.object].indexOf(m.field!));
      const passed = loose(m) && !staged(f, m.field!) && !begins(f, m.field!) && comparableFields(before).some((x) => free(x) && !x.preset && !holds(f, x) && f.wants.some((w) => sharedWord(w.name, calledBy(x))));
      return went ? "existing" : !fits || (nearer && same <= other) || other > same || passed ? "new" : (why ?? "existing");
    };

    for (const filled of [true, false]) {
      const waiting = () => facts.filter((f) => !out.has(f) && f.values.length > 0 === filled);

      // Its own: of two columns of one name, it goes to the one with more of its values there.
      for (;;) {
        const own = waiting().flatMap((f) => {
          const x = f.own.find((x) => free(x) && sure(byName(f, x)) && holds(f, x));
          return x ? [{ f, x, at: kept(f, x).same }] : [];
        });
        if (!own.length) break;
        const { f, x } = own.reduce((a, b) => (b.at > a.at ? b : a));
        give(f, byName(f, x));
      }

      // Its best, when it has none: one that needs no question, or where its values are.
      const claims = waiting().flatMap((f) => {
        const m = choice(f);
        const use = m && startOf(f, m);
        return m && (!use || kept(f, m.field!).went) ? [{ f, m, use, at: kept(f, m.field!).same * 4 + (NOT_WORDS.has(f.type) && m.field!.type === "text" && !howMany(calledBy(m.field!)) ? -1 : isStage(f) ? 0 : near(f, m.field!)) + Number(samePart(f, m.field!)) / 100 }] : [];
      });
      for (const { f, m, use } of claims.sort((a, b) => b.at - a.at)) if (free(m.field!)) give(f, m, use ?? undefined);

      // The later joins the earlier it only repeats, whose field can take all it says. One with no values joins any.
      const partner = (f: Fact) => facts.find((o) => o !== f && o.object === f.object && o.wants.some((v) => f.wants.some((w) => meansTheSame(v, w))) && (!f.values.length || agree(o.wants, f.wants)) && f.values.every((v) => takes(out.get(o)?.field, v)));
      for (;;) {
        const f = waiting().reverse().find(partner);
        const g = f && partner(f);
        if (!g) break;
        const s = out.get(g);
        const both = factOf([...g.wants, ...f.wants]);
        if (s) out.set(both, s);
        facts.splice(facts.indexOf(g), 1, both);
        facts.splice(facts.indexOf(f), 1);
      }

      // The rest are asked about, one question a field: its own, then a Stage by your Deal stage or one that means the same but for its unit, the nearest first, then the first on the list.
      for (const f of waiting()) {
        const x = f.own.find(free);
        if (x) give(f, byName(f, x), holds(f, x) ? "existing" : "new");
      }
      for (;;) {
        const asked = waiting().flatMap((f) => {
          const m = choice(f);
          return m ? [{ f, m, at: (doubt(f, m) === "new" ? 0 : 4) + (staged(f, m.field!) || !loose(m) ? 2 : 0) + (loose(m) || plainName(calledBy(m.field!)) === "stage" ? 0 : near(f, m.field!)) }] : [];
        });
        if (!asked.length) break;
        const { f, m } = asked.reduce((a, b) => (b.at > a.at ? b : a));
        give(f, m, startOf(f, m) ?? "existing");
      }
    }
    return out;
  }

  // --- The items ---

  function headersOf(f: Fact): string[] {
    return f.wants.flatMap((w) => w.headers);
  }

  function itemOf(f: Fact): PlanItem {
    const s = settled.get(f);
    const headers = headersOf(f);
    const filled = f.values.length;
    const which = f.wants[0]!.rows;
    // A new field is made unless fewer than 1 row in 10 has a value: of the people, for a person's column.
    const mostlyEmpty = rows > 0 && (filled === 0 || filled / f.of < 0.1);
    const { label, type, options } = s?.kind === "existing" ? { ...f, label: nameWith(f.wants[0]!.name) } : newField(f, s?.field ?? null);
    return {
      id: `c${items.length}`,
      headers,
      object: f.object,
      kind: s?.kind ?? "new",
      fieldKey: s?.field.key ?? null,
      fieldLabel: s?.field.label ?? null,
      ...(s ? whyOf(s.match) : { reason: null }),
      label,
      type,
      options: options.slice(0, FIELD_LIMITS.options),
      vizzyReads: type === "text" && (f.object === "person" || (!peopleOnRows && headers.every(firmMeaning))),
      ticked: !!s || !mostlyEmpty,
      filled,
      ...(f.object === "person" && !filled && f.all.length ? { nobody: true as const } : {}),
      example: exampleOf(filled ? f.values : f.all),
      // An empty column starts where nothing is made.
      ...(s?.kind === "ask" ? { defaultUse: filled ? s.use : "existing" } : {}),
      ...(which && f.wants.every((w) => w.rows === which) ? { rows: which } : {}),
    };
  }

  function whyOf({ reason, overlap, word }: FieldMatch): Pick<PlanItem, "reason" | "overlap" | "word"> {
    return { reason, ...(overlap ? { overlap } : {}), ...(word ? { word } : {}) };
  }

  /**
   * A new field's name, type and choices. Its name is its column's. When a field in use has that, or another
   * column on the list, its type goes after it ("new" beside a field of the same type, `instead`), then a number.
   *
   * On People the investor board has a Stage, where someone is with you, and a Cheque, and Set up for raising
   * takes yours for them. So a Stage is a select however few rows there are, and one that can't be, or that says
   * the rounds someone backs, has its type after its name, as a Cheque that isn't a number does.
   */
  function newField(f: Fact, instead: RecordField | null): Pick<PlanItem, "label" | "type" | "options"> {
    const name = f.wants[0]!.name;
    const board = f.object === "person" ? nameKey(name) : "";
    // Of two columns of one name the first has it, though it goes to a field of yours. But a Stage or Cheque the board can use does, wherever it is.
    const others = wants.filter((w, i) => w.object === f.object && !f.wants.includes(w) && (nameKey(w.name) !== nameKey(name) || (!onBoard(w) && i < wants.indexOf(f.wants[0]!)))).map((w) => nameKey(w.name));
    const inUse = (n: string) => !!sameNameField(n, lists[f.object], f.object) || others.includes(nameKey(n)) || items.some((it) => it.object === f.object && it.kind !== "existing" && nameKey(it.label) === nameKey(n));
    const { type, options } = board === "stage" && !rounds(f) && !inUse(name) ? inferType(f.values, name, true) : f;
    const unusable = (board === "stage" && (rounds(f) || type !== "select")) || (board === "cheque" && type !== "number");
    const typed = ` (${instead?.type === type ? "new" : FIELD_TYPE_LABEL[type]})`;
    const could = [...(unusable ? [] : [""]), typed, ...Array.from({ length: 98 }, (_, i) => `${typed} ${i + 2}`)].map((after) => nameWith(name, after));
    return { label: could.find((n) => !inUse(n)) ?? could[0]!, type, options };
  }

  /**
   * With the check on and people on the rows: a new firm field that a People field already means is
   * asked, the firm first. Only after every person column has its field, so a person column of the
   * same name keeps it and no twin is made. A column with the field's own name asks before the others.
   */
  function askPeople(): void {
    if (!check || !peopleOnRows) return;
    for (const named of [true, false]) {
      facts.forEach((f, at) => {
        const it = items[at]!;
        if (it.kind !== "new" || it.object !== "company" || f.wants.every((w) => w.alone)) return;
        const m = ranked(f, "person").find((p) => !p.field!.preset && !taken.person.has(p.field!.key));
        const field = m?.field;
        if (!m || !field || (named && m.kind !== "same")) return;
        taken.person.add(field.key);
        items[at] = { ...it, kind: "ask", fieldKey: field.key, fieldLabel: field.label, fieldObject: "person", ...whyOf(m), ticked: true, defaultUse: it.filled ? "new" : "existing" };
      });
    }
  }
}

/**
 * Of some fields made since a list was read, the one a new field's column would fill without a question were
 * the list pasted now, or null: Headquarters, which another list made while a card that says HQ waited.
 */
export function madeSince(item: Pick<PlanItem, "object" | "label">, values: readonly string[], made: readonly RecordField[]): RecordField | null {
  if (!made.length) return null;
  const whose = item.object === "person" ? { header: "Email", on: (i: number) => `row${i}@example.com` } : { header: "Website", on: (i: number) => `row${i}.example` };
  const sheet: Sheet = {
    delimiter: "\t",
    header: [whose.header, item.label],
    rows: values.map((v, i) => ({ row: i + 2, cells: [whose.on(i), v] })),
  };
  const [now] = planColumns(sheet, { person: [], company: [], [item.object]: made }, { check: true }).items;
  return now?.kind === "existing" ? (made.find((f) => f.key === now.fieldKey) ?? null) : null;
}

/** Turn new items Vizzy's meaning check matched into questions (advice only: always asked). */
export function withVizzyMatches(plan: ColumnPlan, matches: ReadonlyArray<{ item: string; fieldKey: string }>, lists: PlanLists): ColumnPlan {
  // One question per field: a field another column already uses or asks about is never suggested.
  const used = new Set(plan.items.flatMap((it) => (it.fieldKey ? [it.fieldKey] : [])));
  const items = plan.items.map((it) => {
    if (it.kind !== "new") return it;
    const hit = matches.find((m) => m.item === it.id);
    const field = hit && !used.has(hit.fieldKey) ? comparableFields(lists[it.object], it.object).find((f) => f.key === hit.fieldKey && !f.preset) : undefined;
    if (!field) return it;
    used.add(field.key);
    return { ...it, kind: "ask" as const, fieldKey: field.key, fieldLabel: field.label, reason: "vizzy" as const, ticked: true };
  });
  return { ...plan, items };
}

// --- Rows ----------------------------------------------------------------------------------------------

export interface KeepPersonRow {
  row: number;
  kind: "person";
  email: string | null;
  phone: string | null;
  /** Tidy profile URL, or null. */
  linkedin: string | null;
  firstName: string | null;
  lastName: string | null;
  /** The person key: email, else phone, else li:<handle>. */
  key: string;
  /** The firm on their row, by its domain, or null. */
  firm: string | null;
  /** The firm's name on their row, with or without a web address (for the board choice's Firm). */
  firmName?: string | null;
  /** Raw cells by item id. */
  cells: Record<string, string>;
  /** A person already in People this row fills, found by their LinkedIn (set when the card is read). */
  target?: string | null;
  /** Their LinkedIn only person joins them at Add (set when the card is read). */
  fold?: boolean;
}

/** Why a row's LinkedIn was joined, left off or kept apart: shown as "Row 7: …". */
export type KeepRowNote = "joined_in_paste" | "same_linkedin" | "linkedin_elsewhere" | "kept_apart_consent";

export interface KeepCompanyRow {
  row: number;
  kind: "company";
  domain: string;
  name: string | null;
  /** Its Name isn't kept (ColumnPlan.namesLeft), and no other row gives it one. */
  nameLeft?: boolean;
  cells: Record<string, string>;
}

export type KeepRow = KeepPersonRow | KeepCompanyRow;

export interface KeepRowsRead {
  rows: KeepRow[];
  left: Array<{ row: number; reason: LeftReason }>;
  /** Some cells were longer than a field holds, or a name was too long. */
  cut: boolean;
  /** Rows whose LinkedIn was joined to another row or left off, with why. */
  notes: Array<{ row: number; note: KeepRowNote }>;
}

const COMPANY_NAME_MAX = 200;

/** What a person's row says beside its columns. */
const OF_PERSON = ["firstName", "lastName", "phone", "linkedin", "firm", "firmName"] as const;

/**
 * One row's cells for one object's items. `alone`: a place on the row is the firm's (placesFirm).
 * `clashes`: the items whose columns disagree on it, where the first is kept. `cut`: those with a
 * value longer than a field holds.
 */
function cellsFor(cells: SheetRow["cells"], plan: ColumnPlan, object: RecordFieldObject, alone = false): { out: Record<string, string>; clashes: string[]; cut: string[] } {
  const out: Record<string, string> = {};
  const clashes: string[] = [];
  const cut: string[] = [];
  plan.items.forEach((it, i) => {
    // A firm's column asked against a People field: its cells go on the people too, for that choice.
    if (it.object !== object && it.fieldObject !== object) return;
    const { ways, together } = plan.from[i]!;
    const said = saidOn(cells, ways.filter((w) => alone || !w.alone), together);
    if (said.cut || said.value.length > FIELD_LIMITS.textChars) cut.push(it.id);
    if (!said.value) return;
    out[it.id] = said.value.slice(0, FIELD_LIMITS.textChars);
    // Counted once, on the item's own object.
    if (said.clash && it.object === object) clashes.push(it.id);
  });
  return { out, clashes, cut };
}

/** Whether two cells say two things: a firm's name with Ltd or LLP after it is the same one. */
function differs(says: unknown, held: unknown): boolean {
  const [a, b] = [says, held].map((v) => saidKey(calledShort(String(v ?? ""))));
  return !!a && !!b && a !== b;
}

/** What every row becomes. */
export function readKeepRows(sheet: Sheet, plan: ColumnPlan): KeepRowsRead {
  const rows: KeepRow[] = [];
  const left: KeepRowsRead["left"] = [];
  const people = new Map<string, KeepPersonRow>();
  const firms = new Map<string, KeepCompanyRow>();
  // What the rows taken for each person say, by column.
  const told = new Map<string, Array<string | null | undefined>>();
  let cut = false;
  const { at, on, nameOn, placesFirm } = rowReader(sheet, plan.dest);
  // Company and the like first, then a heading that names firms too (Investor).
  const firmCols = standardColumns(plan.dest, "company_name").sort((a, b) => Number(isFirmNameHeader(sheet.header[a]!)) - Number(isFirmNameHeader(sheet.header[b]!)));
  // Two columns of one item disagreed on a row whose value was kept.
  const clashed = (ids: readonly string[]) => {
    for (const it of plan.items) if (ids.includes(it.id)) it.conflicts = (it.conflicts ?? 0) + 1;
  };

  /** The column that names the firm on a row. */
  const namedBy = ({ row, cells }: SheetRow) => plan.firmName?.get(row)?.[0] ?? firmCols.find((i) => nameIn(cells, [i]) !== undefined);
  /**
   * All a row says under the headings that can name a firm, kept or not, but for a Name that is only what the person on it
   * is called, and names no firm there: by their First Name or Last Name, or their email or LinkedIn (rose@ for Rose
   * Quill, not fund1@ for Hazel Fund I), or as nothing else says who they are and it is nothing like the firm's address.
   */
  const callsIt = (r: SheetRow): Map<number, string | null> => {
    const { person, reach, profile, domain } = on(r.cells);
    const [first, last] = [at.first, at.last].map((cols) => nameIn(r.cells, cols) ?? null) as [string | null, string | null];
    const called = (value: string, reached = {}) => calledSo({ value, first, last, full: null, email: null, handle: null, domain, ...reached });
    const theirs = (i: number) => {
      if (!person || !at.full.includes(i) || namedBy(r) === i || (plan.things && isNameHeader(sheet.header[i]!))) return false;
      const value = r.cells[i] ?? "";
      const reached = { email: reach.email, handle: profile?.handle ?? null };
      return called(value) > 0 || called(value, reached) === 2 || called(value.trim().split(/\s+/)[0]!, reached) > 0 || (nameOn(r, plan) === i && !siteFit(value, domain ?? ""));
    };
    return new Map(sheet.header.flatMap((h, i) => (couldNameFirm(h) && nameIn(r.cells, [i]) !== undefined && !theirs(i) ? [[i, r.cells[i]!] as const] : [])));
  };
  // The columns that name each firm, on any of its rows.
  const named = new Map<string, Set<number>>();
  for (const r of sheet.rows) {
    const [{ domain }, by] = [on(r.cells), namedBy(r)];
    if (domain && by !== undefined) named.set(domain, (named.get(domain) ?? new Set()).add(by));
  }
  // Whether a heading says what a firm is called: one with a name like a web address on some row here. But a Name only
  // where it names that firm: beside Fern Hill under Company, Fern Hill SEO is a project.
  const like = new Set(sheet.rows.flatMap((r) => [...callsIt(r)].flatMap(([i, v]) => (siteFit(v ?? "", on(r.cells).domain ?? "") ? [i] : []))));
  const naming = (i: number, domain: string) => (isNameHeader(sheet.header[i]!) ? named.get(domain)?.has(i) === true : like.has(i));
  // What the rows taken for each firm call it: its first, and those that say nothing else under those headings. One that
  // does is about another fund, branch, campaign or contact there, and gives it a name at most.
  const fitOf = (says: Iterable<string | null>, domain: string) => Math.max(0, ...[...says].map((v) => siteFit(v ?? "", domain)));
  const calledIt = new Map<string, Map<number, string | null>>();
  // Every name on those rows, the person's too, and how near the nearest of all they say is to the address. Not one turned
  // down as a fund's or a branch's.
  const heard = new Map<string, { names: string[]; own: number }>();
  const others = new Set<number>();
  const nearer = new Map<string, { name: string; fit: number }>();

  for (const { row, cells } of sheet.rows) {
    const { profile, site, domain, person: key, reach, left: out } = on(cells);
    if (out) {
      left.push({ row, reason: out });
      continue;
    }

    // The firm on the row, if any.
    const by = namedBy({ row, cells });
    const firmName = by === undefined ? undefined : cells[by];
    let name: string | null = null;
    if (firmName === null || (firmName && firmName.length > COMPANY_NAME_MAX)) cut = true;
    else if (firmName) name = firmName;

    let person: KeepPersonRow | null = null;
    if (key) {
      const nameOf = (v: string | null | undefined): string | undefined => {
        if (v === undefined) return undefined;
        if (v === null || v.length > NAME_MAX) {
          cut = true;
          return undefined;
        }
        return v;
      };
      // Jo Null is a name, and N/A with N/A isn't.
      const parted = nameIn(cells, [...at.first, ...at.last]) !== undefined;
      let [firstName, lastName] = parted ? [nameOf(nameIn(cells, at.first)), nameOf(firstOf(cells, at.last))] : [];
      const theirs = nameOn({ row, cells }, plan);
      const whole = nameOf(theirs === null ? undefined : cells[theirs]);
      if (whole) {
        const space = whole.indexOf(" ");
        firstName = space < 0 ? whole : whole.slice(0, space);
        lastName = space < 0 ? undefined : whole.slice(space + 1).trim() || undefined;
      }
      const tidy = (v: string | undefined) => (/[\p{L}\p{N}]/u.test(v ?? "") ? v!.replace(/\s+/g, " ").trim() : null);
      // Under Investor and the like, an angel's own name is no firm's.
      const own = !domain && by !== undefined && isFirmNameHeader(sheet.header[by]!) && saidKey(name ?? "") === saidKey(`${firstName ?? ""} ${lastName ?? ""}`);
      person = { row, kind: "person", ...reach, linkedin: profile?.url ?? null, firstName: tidy(firstName), lastName: tidy(lastName), key, firm: domain, firmName: own ? null : name, cells: {} };
    }

    if (!person && !domain) {
      left.push({ row, reason: site === null || (typeof site === "string" && site.trim() && !domain) ? "not_a_firm_site" : "no_contact" });
      continue;
    }

    // A row that brings nobody new is a repeat when all it says is there, and when some of it isn't kept.
    let brought = false;
    let dropped = false;
    /**
     * A later row fills what a record's earlier ones left empty, unless it says something else: its Partner email isn't
     * the first one's. What it filled, or null.
     */
    const fill = (into: Record<string, string>, c: ReturnType<typeof cellsFor>, held: Record<string, unknown> = {}, says: Record<string, unknown> = {}): string[] | null => {
      if (c.cut.some((id) => !(id in into))) cut = true;
      const [here, now] = [{ ...into, ...held }, { ...c.out, ...says }] as [Record<string, unknown>, Record<string, unknown>];
      if (Object.keys(now).some((k) => differs(now[k], here[k]))) return null;
      const fills = Object.keys(now).filter((k) => now[k] && !here[k]);
      for (const id of fills) if (id in c.out) into[id] = c.out[id]!;
      clashed(c.clashes.filter((id) => fills.includes(id)));
      return fills;
    };
    const before = person ? people.get(person.key) : undefined;
    if (person) {
      const c = cellsFor(cells, plan, "person");
      const says = sheet.header.map((_, i) => nameIn(cells, [i]));
      if (before) {
        const of = (p: KeepPersonRow) => Object.fromEntries(OF_PERSON.map((k) => [k, p[k]]));
        // A row that says anything else in any column can be someone else's: Bo under Contact, at the mailbox Ada has on the row above.
        const heldBy = told.get(person.key)!;
        const fills = says.some((v, i) => differs(v, heldBy[i])) ? null : fill(before.cells, c, of(before), of(person));
        if (fills) told.set(person.key, heldBy.map((v, i) => v || says[i]));
        for (const k of OF_PERSON) if (fills?.includes(k)) Object.assign(before, { [k]: person[k] });
        dropped = !fills;
        brought = !!fills?.length;
      } else {
        people.set(person.key, person);
        told.set(person.key, says);
        if (c.cut.length) cut = true;
        clashed(c.clashes);
        person.cells = c.out;
        rows.push(person);
        brought = true;
      }
    }
    if (domain) {
      const c = cellsFor(cells, plan, "company", placesFirm(cells));
      const nameLeft = plan.namesLeft?.has(row) === true;
      const firm = firms.get(domain);
      const says = callsIt({ row, cells });
      const known = calledIt.get(domain) ?? says;
      const { names, own } = heard.get(domain) ?? { names: [], own: 0 };
      const taken = (but?: number) => {
        calledIt.set(domain, new Map([...says, ...known]));
        const under = (is: (h: string, i: number) => boolean) => sheet.header.flatMap((h, i) => (i !== but && is(h, i) && nameIn(cells, [i])) || []);
        heard.set(domain, { names: [...names, ...under(couldNameFirm)], own: Math.max(own, fitOf(under((h, i) => couldNameFirm(h) || plan.dest[i]!.kind !== "standard"), domain)) });
      };
      const unlike = [...says].filter(([i, v]) => known.has(i) && differs(v, known.get(i)));
      // Also where they have no heading in common: Red Kite Ventures under Investor, then Red Kite Growth under Fund.
      const goesBy = (m: ReadonlyMap<number, string | null>) => [...m].find(([i, v]) => naming(i, domain) || siteFit(v ?? "", domain))?.[1];
      const second = ![...says.keys()].some((i) => known.has(i)) && differs(name ?? goesBy(says), firm?.name ?? goesBy(known));
      // How near the row's name is to the address. Of those level, the one the firm's own rows call it: Red Kite, though a row before it says Red Kite Growth.
      const fits = fitOf([name], domain) + (names.some((v) => !differs(name, v)) ? 0.5 : 0);
      if (unlike.length || second) {
        const another = second || unlike.some(([i]) => naming(i, domain));
        if (another) others.add(row);
        dropped = true;
        if (name && fits > (nearer.get(domain)?.fit ?? own)) nearer.set(domain, { name, fit: fits });
      } else if (!firm) {
        const made: KeepCompanyRow = { row, kind: "company", domain, name, ...(nameLeft ? { nameLeft } : {}), cells: c.out };
        firms.set(domain, made);
        rows.push(made);
        taken();
        clashed(c.clashes);
        if (c.cut.length) cut = true;
        brought = true;
        dropped = false;
      } else {
        // A name no nearer the address than every name on the firm's own rows can be a fund's or a branch's: Leeds under Store, below Fern Hill Books.
        const said = name;
        const branch = !!name && fits <= own;
        if (branch) name = null;
        // A row that says something else about its person says nothing sure about the firm.
        const fills = dropped ? null : fill(firm.cells, c);
        if (fills) taken(branch ? by : undefined);
        if (fills?.length || (name && !firm.name)) brought = true;
        firm.name ??= name;
        dropped ||= !fills || (!!said && saidKey(said) !== saidKey(firm.name ?? ""));
        firm.nameLeft = !firm.name && (firm.nameLeft || nameLeft);
      }
    }
    if (!brought || (dropped && (before || !person))) left.push({ row, reason: "repeated" });
  }
  // A firm whose own rows leave its name open (Rose Quill, or Red Kite Ventures beside a job title) has the one of another
  // row that is nearest its address, when it is nearer than what they call it, or the same: Red Kite, never Red Kite Growth.
  for (const firm of firms.values()) {
    firm.name ??= nearer.get(firm.domain)?.name ?? null;
    if (firm.name) firm.nameLeft = false;
  }
  // Someone whose own row doesn't name their firm is at the one another row names.
  for (const r of rows) if (r.kind === "person" && r.firm && !others.has(r.row)) r.firmName ??= firms.get(r.firm)?.name ?? null;
  return { rows, left, cut, notes: [] };
}

/**
 * One person per LinkedIn profile within a paste, decided after People was looked at (a row whose
 * profile is someone else's has it off by then): the first row with an email or phone keeps the
 * profile; a row with only that profile, and no one in People to fill, joins that row (filling
 * what it lacks); a later row with another email keeps its own person and leaves the profile off.
 */
export function joinWithinPaste(rows: KeepRow[]): { rows: KeepRow[]; notes: Array<{ row: number; note: KeepRowNote }> } {
  const notes: Array<{ row: number; note: KeepRowNote }> = [];
  const groups = new Map<string, KeepPersonRow[]>();
  for (const r of rows) {
    if (r.kind !== "person" || !r.linkedin || r.target) continue;
    // By its handle: LinkedIn's own member id can come with its capitals on one row and without them on another.
    const page = linkedinProfile(r.linkedin)?.handle ?? r.linkedin;
    groups.set(page, [...(groups.get(page) ?? []), r]);
  }
  const dropped = new Set<KeepPersonRow>();
  for (const group of groups.values()) {
    const reachable = group.filter((r) => r.email || r.phone);
    if (!reachable.length) continue;
    const keeper = reachable[0]!;
    for (const other of reachable.slice(1)) {
      other.linkedin = null;
      other.fold = false;
      notes.push({ row: other.row, note: "same_linkedin" });
    }
    for (const only of group.filter((r) => !r.email && !r.phone)) {
      keeper.firstName ??= only.firstName;
      keeper.lastName ??= only.lastName;
      keeper.firm ??= only.firm;
      keeper.firmName ??= only.firmName;
      for (const [id, v] of Object.entries(only.cells)) if (!(id in keeper.cells)) keeper.cells[id] = v;
      dropped.add(only);
      notes.push({ row: only.row, note: "joined_in_paste" });
    }
  }
  return { rows: rows.filter((r) => !(r.kind === "person" && dropped.has(r))), notes };
}

// --- Values --------------------------------------------------------------------------------------------

/** The options a raw value names that a field doesn't have yet (a select's one, a multi select's parts). */
export function missingOptions(field: Pick<RecordField, "type" | "options">, raw: string): string[] {
  if (field.type !== "select" && field.type !== "multi_select" && field.type !== "status") return [];
  const opts = liveOptions(field as RecordField);
  const parts = field.type === "multi_select" ? partsOf(raw) : [raw.trim()];
  return parts.filter((p) => p && p.length <= FIELD_LIMITS.labelChars && !matchOption(p, opts));
}

/** Whether a field can take a value: as it is, or as a choice it doesn't have yet. A new one always can. */
const takes = (field: RecordField | undefined, raw: string) => !field || storedValue(field, raw) !== null || missingOptions(field, raw).length > 0;

/** Whether what a record holds in a field already says all that a cell does. */
export function holdsAll(field: RecordField, held: unknown, raw: string): boolean {
  if (typeof held === "string" && field.type === "text") return saidKey(held) === saidKey(raw);
  const value = missingOptions(field, raw).length ? null : storedValue(field, raw);
  if (value === null || held === undefined || held === null) return false;
  return Array.isArray(value) ? Array.isArray(held) && value.every((v) => held.includes(v)) : JSON.stringify(value) === JSON.stringify(held);
}

/**
 * A raw value as a field stores it, matching options as the look-alike check does (FinTech is
 * Fintech). Null when it doesn't fit. A multi select keeps at most 20 choices.
 */
export function storedValue(field: RecordField, raw: string): string | number | boolean | string[] | null {
  const v = raw.trim();
  if (!v) return null;
  switch (field.type) {
    case "select":
    case "status":
      return matchOption(v, liveOptions(field))?.id ?? null;
    case "multi_select": {
      const ids = [...new Set(partsOf(v).map((p) => matchOption(p, liveOptions(field))?.id).filter((id): id is string => !!id))].slice(0, FIELD_LIMITS.multiSelect);
      return ids.length ? ids : null;
    }
    case "text":
      return v.slice(0, FIELD_LIMITS.textChars);
    case "number": {
      const n = plainNumber(v);
      return n === null ? null : Number(n);
    }
    case "date":
      return isCalendarDay(v) ? v : null;
    case "checkbox": {
      const b = v.toLowerCase();
      if (["yes", "true", "y", "1", "x"].includes(b)) return true;
      if (["no", "false", "n", "0"].includes(b)) return false;
      return null;
    }
    case "link": {
      const withScheme = /^www\./i.test(v) ? `https://${v}` : v;
      try {
        const u = new URL(withScheme);
        return u.protocol === "http:" || u.protocol === "https:" ? withScheme.slice(0, FIELD_LIMITS.linkChars) : null;
      } catch {
        return null;
      }
    }
    default: {
      // A currency, an email or a phone field: the paste's own rules (an amount in the field's currency).
      const c = convertValue(field, v);
      return c.ok ? c.value : null;
    }
  }
}
