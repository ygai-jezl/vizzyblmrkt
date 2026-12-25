import { NAME_MAX, parseNewPerson } from "@/lib/audience/newPerson";
import { isLinkedInCompanyPage, linkedinKey, linkedinProfile } from "@/lib/audience/linkedin";
import { comparableFields, contentWords, lightWords, matchField, matchOption, meaningOf, nameKey, optionKey, optionOverlap, plainName, sameNameField, type MatchReason } from "@/lib/audience/fieldMatch";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { FIELD_LIMITS, FIELD_TYPE_LABEL, isCalendarDay, liveOptions, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { convertValue, headerKey, isPersonOnlyHeader, isProfileHeader, plainNumber, STANDARD_COLUMNS, STANDARD_HEADERS, STANDARD_WORDS, type StandardColumn } from "./columns";
import { firmDomain } from "./rows";
import { PASTE_LIMITS, type Sheet } from "./parse";
import type { LeftReason } from "./rows";

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): where every pasted column goes, and what each
 * row becomes. Pure; batch.ts stores what it reads on one card and apply.ts adds it.
 *
 * Columns:
 * - The standard ones (email, phone, names, the firm's name and web address) as before.
 * - A person's LinkedIn profile column is their way to reach them (linkedin.ts). A firm's LinkedIn
 *   page, and any other profile link, is a link field like any other column.
 * - City, State, Country (with or without "Investor" before them), when two or more are there,
 *   become one People field, Location: "Austin, TX, United States".
 * - Every other column goes through the look-alike check (src/lib/audience/fieldMatch.ts) against
 *   the list it lands on: a column about a person to People; otherwise to Companies when the list
 *   names firms, else to People. Same or same meaning: the field the brand has. Close: asked, the
 *   field the brand has by default. Nothing close: a new field with a type worked out from the
 *   values, ticked unless fewer than 1 row in 10 has a value. A new field's own name is checked too,
 *   and two columns of one paste that mean the same thing share one new field.
 *
 * Rows: an email, a phone, or a LinkedIn profile makes a person; a firm's web address makes a
 * company; a row with both makes both, the person linked to the firm. Several people at one firm
 * make one company.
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
  /** The first value, as pasted, at most 80 characters. Never a person's address or phone. */
  example: string | null;
  /**
   * For an ask: what Add does unless the admin chooses. "new" when the field the brand has can't
   * hold most of the values (a number field for names, a date field for years).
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
}

export type ColumnDest =
  | { kind: "standard"; column: StandardColumn }
  | { kind: "linkedin" }
  | { kind: "item"; item: number; part?: number }
  | { kind: "left" };

export interface ColumnPlan {
  dest: ColumnDest[];
  items: PlanItem[];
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
/** The parts of a place, in the order Location joins them. */
const PLACE_PART: Readonly<Record<string, number>> = { location: 0, city: 1, town: 1, state: 2, region: 2, province: 2, county: 2, country: 3 };

const STANDARD_BY_KEY = new Map<string, StandardColumn>(STANDARD_COLUMNS.flatMap((c) => STANDARD_HEADERS[c].map((h) => [headerKey(h), c] as const)));

/** A place header's part (City 1, State 2, Country 3), with or without "Investor" before it, or null. */
function placePart(header: string): number | null {
  const words = header
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean)
    .filter((w) => w !== "investor" && w !== "investors" && w !== "person" && w !== "contact");
  if (words.length !== 1) return null;
  const w = nameKey(words[0]!);
  return PLACE_PART[w] ?? null;
}

/** The tidy name a new field takes for what a column means, by object. */
const LABEL_BY_MEANING: Readonly<Record<string, { person?: string; company?: string }>> = {
  "where it is based": { company: "Headquarters", person: "Location" },
  "the rounds it invests in": { company: "Invests at", person: "Invests at" },
  "how many investments it made": { company: "Investments made", person: "Investments made" },
  "its recent investments": { company: "Recent investments", person: "Recent investments" },
  "a LinkedIn page": { company: "LinkedIn page" },
  "an X account": { company: "X account", person: "X account" },
  "a job title": { person: "Title" },
  "a cheque size": { company: "Cheque size", person: "Cheque size" },
  "the money it manages": { company: "Fund size" },
};

/** The name a new field takes: by meaning, else the header without "Investor" before it. */
export function newFieldLabel(header: string, object: RecordFieldObject): string {
  const m = meaningOf(header);
  const byMeaning = m ? LABEL_BY_MEANING[m]?.[object] : undefined;
  if (byMeaning) return byMeaning;
  const plain = header.replace(/^\s*investor(['’]s|s)?\s+/i, "").trim() || header.trim();
  return plain.slice(0, FIELD_LIMITS.labelChars);
}

// --- Types -------------------------------------------------------------------------------------------

const LINK = /^(https?:\/\/|www\.)\S+$/i;
const YES_NO = new Set(["yes", "no", "true", "false", "y", "n"]);

/** The parts of a multi value: split on commas, semicolons and bars. */
export function partsOf(v: string): string[] {
  return v
    .split(/[,;|]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Headers that name a place: a place's own commas ("San Francisco, CA") never make a list. */
const PLACE_HEADER = /\b(hq|headquarters?|head\s*office|city|cities|town|location|located|based|address|country|countries|state|region|province|office)\b/i;

/**
 * The type a new field takes from its values (and its header):
 * - a link, a date or a box when every value is one; a number when every value is a plain number
 *   with no leading zero (0123 is a code, kept as text);
 * - a place's column (HQ, City, Location, Address) and a column about a person (Title, Role) stay
 *   text: their values are each their own;
 * - a multi select only on 4 rows or more, when lists are common, most choices come back on other
 *   rows, and choices aren't fragments such as two-letter codes;
 * - a select only on 8 rows or more, with at most 12 choices each used about 3 times or more;
 * - text otherwise. Options in the order found, variants as one.
 */
export function inferType(values: readonly string[], header = ""): { type: FieldType; options: string[] } {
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
  if (vals.length >= 8 && single.length <= 12 && single.length * 3 <= vals.length && vals.every((v) => v.length <= 40)) {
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

/** A field the paste would make, as the check sees it, so two columns of one paste never make twins. */
function pseudoField(item: PlanItem): RecordField {
  return {
    key: `fld_${item.id.padStart(12, "0").slice(-12)}`,
    label: item.label,
    type: item.type,
    object: item.object,
    ...(["select", "multi_select", "status"].includes(item.type) ? { options: item.options.map((label, i) => ({ id: `opt_${String(i).padStart(8, "0")}`, label })) } : {}),
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: null,
  } as RecordField;
}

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

/** Every column's values in a sheet, trimmed, empty ones left out. */
function columnValues(sheet: Pick<Sheet, "rows">, i: number): string[] {
  return sheet.rows.map((r) => r.cells[i]).filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim());
}

/** The guard's meanings (fieldMatch's SYNONYMS) that are about a firm itself, never a person. */
const FIRM_MEANINGS = new Set([
  "where it is based",
  "a city",
  "a country",
  "a region",
  "a sector",
  "the rounds it invests in",
  "how many people work there",
  "a cheque size",
  "the money it manages",
  "how many investments it made",
  "its recent investments",
  "when it started",
]);

/** The standard columns that say who a person is. */
const PERSON_COLUMNS: ReadonlySet<StandardColumn> = new Set(["email", "phone", "first_name", "last_name", "full_name"]);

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

/**
 * Where each column of a sheet goes. `check` (PASTE_COLUMN_CHECK_ENABLED): the paste shows what goes
 * where (columns with no name kept and named on the card, examples for the firm's name and web
 * address, and a question where a firm's column or a person's place meets a People field).
 */
export function planColumns(sheet: Sheet, lists: PlanLists, opts: { check?: boolean } = {}): ColumnPlan {
  const check = opts.check === true;
  const header = sheet.header;
  const rows = sheet.rows.length;
  const dest: ColumnDest[] = header.map(() => ({ kind: "left" }) as ColumnDest);
  const items: PlanItem[] = [];
  const read: ColumnPlan["read"] = [];
  const left: string[] = [];
  const shown = (h: string) => h.slice(0, PASTE_LIMITS.headerChars);
  let linkedin = false;
  let known = false;
  // Whether the rows carry a person (an address, a phone, a name or a LinkedIn profile).
  let peopleOnRows = false;
  const taken = { person: new Set<string>(), company: new Set<string>() };
  // New firm fields to check against People once every column is planned (the column check).
  const crossCandidates: Array<{ at: number; candidate: { label: string; type: FieldType; values: string[] }; label: string }> = [];

  // The standard columns first, as before: a field of the same name wins only for Business, Shop and Store.
  header.forEach((h, i) => {
    const key = headerKey(h);
    if (!key || isProfileHeader(h)) return;
    const std = STANDARD_BY_KEY.get(key);
    if (!std) return;
    const named = [...lists.person, ...lists.company].some((f) => !f.archivedAt && headerKey(f.label) === key);
    if (named && ["business", "shop", "store"].includes(key)) return;
    dest[i] = { kind: "standard", column: std };
    // The firm's name and web address show an example; a person's details never do.
    const example = check && (std === "company_name" || std === "website") ? exampleOf(columnValues(sheet, i)) : null;
    read.push({ header: shown(h), as: STANDARD_WORDS[std], ...(example ? { example } : {}) });
    known = true;
  });
  // A firm is made from its web address: without one, the other columns are about the people.
  const hasFirms = dest.some((d) => d.kind === "standard" && d.column === "website");

  // A person's LinkedIn profile: the first such column; a firm's page is a field.
  header.forEach((h, i) => {
    if (dest[i]!.kind !== "left" || !/linked\s*in/i.test(h)) return;
    const values = columnValues(sheet, i);
    const pages = values.filter(isLinkedInCompanyPage).length;
    const profiles = values.filter((v) => linkedinProfile(v)).length;
    const firmish = FIRM_WORDS.test(h) || (values.length > 0 && pages > profiles);
    if (!firmish && !linkedin) {
      dest[i] = { kind: "linkedin" };
      read.push({ header: shown(h), as: "LinkedIn" });
      linkedin = true;
      known = true;
    }
  });

  peopleOnRows = linkedin || dest.some((d) => d.kind === "standard" && PERSON_COLUMNS.has(d.column));

  // City, State and Country: one Location on People, when two or more are there.
  const places = header.map((h, i) => (dest[i]!.kind === "left" ? placePart(h) : null));
  const placeCols = places.flatMap((p, i) => (p === null ? [] : [i]));
  const placeItem =
    placeCols.length >= 2 ? addItem(placeCols.map((i) => header[i]!), "person", "Location", "text", [], placeCols.flatMap((i) => columnValues(sheet, i)), countFilled(placeCols), true) : -1;
  if (placeItem >= 0) {
    placeCols.forEach((i) => {
      dest[i] = { kind: "item", item: placeItem, part: places[i]! };
    });
  }

  // Every other column.
  header.forEach((h, i) => {
    if (dest[i]!.kind !== "left") return;
    if (!plainName(h)) return;
    const values = columnValues(sheet, i);
    const object: RecordFieldObject = isPersonOnlyHeader(h) ? "person" : hasFirms ? "company" : "person";
    const told = sheet.kinds?.[i];
    const { type, options } = told ? { type: told.type, options: [...(told.options ?? [])] } : inferType(values, h);
    const idx = addItem([h], object, newFieldLabel(h, object), type, options, values, countFilled([i]));
    dest[i] = { kind: "item", item: idx };
  });

  // With the check on and people on the rows: a new firm field that a People field already means is
  // asked, the firm first. Only after every person column has its field, so a person column of the
  // same name keeps it and no twin is made.
  for (const { at, candidate, label } of crossCandidates) {
    const it = items[at]!;
    if (it.kind !== "new" || it.object !== "company") continue;
    const people = peopleMatch(candidate, label);
    if (!people) continue;
    taken.person.add(people.field!.key);
    items[at] = { ...it, kind: "ask", fieldKey: people.field!.key, fieldLabel: people.field!.label, fieldObject: "person", ...whyOf(people), ticked: true, defaultUse: "new" };
  }

  header.forEach((h, i) => {
    const d = dest[i]!;
    if (d.kind === "item") {
      const it = items[d.item]!;
      read.push({ header: shown(h), as: shown(it.kind === "existing" ? it.fieldLabel ?? it.label : it.label) });
      known = true;
    } else if (d.kind === "left" && h) left.push(shown(h));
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
    read: read.slice(0, PASTE_LIMITS.columns),
    left: left.slice(0, PASTE_LIMITS.columns),
    linkedin,
    isHeader: known && !header.some(looksLikeData),
    ...(unnamed.length ? { unnamed } : {}),
    // The note: the names written against the most cells a row has, whenever a column has no name.
    ...(check && (sheet.wider || unnamed.length) ? { wider: { names: header.filter((h) => h.trim()).length, cells: Math.max(sheet.wider?.cells ?? 0, header.length) } } : {}),
  };

  function countFilled(cols: number[]): number {
    return sheet.rows.filter((r) => cols.some((i) => typeof r.cells[i] === "string" && r.cells[i]!.trim() !== "")).length;
  }

  /** Check a column against the brand's fields and the paste's own new ones; join a twin, or add an item. */
  function addItem(headers: string[], object: RecordFieldObject, label: string, type: FieldType, options: string[], values: string[], filled: number, place = false): number {
    const list = comparableFields(lists[object], object);
    const candidate = { label: headers.length > 1 ? label : headers[0]!, type, values: type === "select" || type === "multi_select" ? values.flatMap(partsOf) : values };
    const join = (i: number): number => {
      // Two columns into one field: its headers both, the rows they disagree on counted.
      const it = items[i]!;
      it.headers.push(...headers);
      it.filled = Math.max(it.filled, filled);
      if (!it.example) it.example = exampleOf(values);
      return i;
    };
    // Step 1, across the whole list: a column named like a field another column already fills joins
    // that column, never a new field with a name that's taken.
    const named = sameNameField(candidate.label, list, object) ?? (plainName(label) !== plainName(candidate.label) ? sameNameField(label, list, object) : null);
    if (named && taken[object].has(named.key)) {
      const at = items.findIndex((it) => it.object === object && it.fieldKey === named.key);
      if (at >= 0) return join(at);
    }
    let m = matchField(candidate, list, { exclude: taken[object] });
    // The suggested name may match where the header didn't (Fund HQ and Headquarters).
    if (m.kind === "none" && plainName(label) !== plainName(candidate.label)) m = matchField({ ...candidate, label }, list, { exclude: taken[object] });
    if (m.kind === "none") {
      // Two columns of one paste that mean the same thing share one new field.
      const own = items.flatMap((it, i) => (it.kind === "new" && it.object === object ? [{ i, f: pseudoField(it) }] : []));
      const twin = matchField({ ...candidate, label }, own.map((o) => o.f));
      const at = twin.kind === "same" || twin.kind === "meaning" ? own.find((o) => o.f.key === twin.field!.key) : undefined;
      if (at) return join(at.i);
    }
    const base = {
      id: `c${items.length}`,
      headers: [...headers],
      object,
      label,
      type,
      options: options.slice(0, FIELD_LIMITS.options),
      vizzyReads: type === "text" && (object === "person" || (!peopleOnRows && headers.every(firmMeaning))),
      filled,
      example: exampleOf(values),
    };
    const mostlyEmpty = rows > 0 && filled / rows < 0.1;
    const why = whyOf;
    // A field the brand has that can't hold most of the values is never the default.
    const fits = m.field ? fitsField(values, m.field) : false;
    if (m.field && !fits) {
      // A field an earlier paste made for this column ("Title (text)" beside a Title select) that
      // holds the values is the one to fill: a second paste of a list fills, never asks again.
      const variant = list.find(
        (f) => f.key !== m.field!.key && !taken[object].has(f.key) && !f.preset && plainName(f.label).startsWith(plainName(label)) && plainName(f.label) !== plainName(label) && fitsField(values, f),
      );
      if (variant) {
        taken[object].add(variant.key);
        items.push({ ...base, kind: "existing", fieldKey: variant.key, fieldLabel: variant.label, reason: "made_before", ticked: true });
        return items.length - 1;
      }
    }
    // With the check on, a People field named for a firm (Fund HQ) is never filled by a person's
    // place (City, State and Country as one Location) without asking: a new Location by default.
    const firmNamed = check && place && object === "person" && !!m.field && FIRM_WORDS.test(m.field.label) && !headers.some((h) => FIRM_WORDS.test(h));
    let item: PlanItem;
    if ((m.kind === "same" || m.kind === "meaning") && fits && !firmNamed) {
      taken[object].add(m.field!.key);
      item = { ...base, kind: "existing", fieldKey: m.field!.key, fieldLabel: m.field!.label, ...why(m), ticked: true };
    } else if (m.kind !== "none") {
      // One question per field: a later column never asks about the same one. Create always has a
      // name of its own: a type in brackets when they differ, else "(new)", unique on the list.
      taken[object].add(m.field!.key);
      const suggested = sameNameField(label, [m.field!]) ? `${label} (${m.field!.type === type ? "new" : FIELD_TYPE_LABEL[type]})` : label;
      item = { ...base, label: uniqueName(suggested, object), kind: "ask", fieldKey: m.field!.key, fieldLabel: m.field!.label, ...why(m), ticked: true, defaultUse: fits && !firmNamed ? "existing" : "new" };
    } else {
      item = { ...base, label: uniqueName(label, object), kind: "new", fieldKey: null, fieldLabel: null, reason: null, ticked: !mostlyEmpty };
      // A new firm field is checked against People at the end, when people are on the rows.
      if (check && object === "company" && peopleOnRows) crossCandidates.push({ at: items.length, candidate, label });
    }
    items.push(item);
    return items.length - 1;
  }

  function whyOf(x: { reason: MatchReason | null; overlap?: { matched: number; of: number }; word?: string }) {
    return { reason: x.reason, ...(x.overlap ? { overlap: x.overlap } : {}), ...(x.word ? { word: x.word } : {}) };
  }

  /** A People field a firm's column means, by the same check (never the board's own fields), or null. */
  function peopleMatch(candidate: { label: string; type: FieldType; values: string[] }, label: string) {
    const people = comparableFields(lists.person, "person").filter((f) => !f.preset);
    let pm = matchField(candidate, people, { exclude: taken.person });
    if (pm.kind === "none" && plainName(label) !== plainName(candidate.label)) pm = matchField({ ...candidate, label }, people, { exclude: taken.person });
    return pm.kind !== "none" && pm.field ? pm : null;
  }

  /** A new field's name that no field in use and no other new field of this paste has: "Title (text) 2". */
  function uniqueName(want: string, object: RecordFieldObject): string {
    const inUse = (n: string) => !!sameNameField(n, lists[object], object) || items.some((it) => it.object === object && it.kind !== "existing" && nameKey(it.label) === nameKey(n));
    const base = want.slice(0, FIELD_LIMITS.labelChars - 3).trim();
    let name = want.slice(0, FIELD_LIMITS.labelChars);
    for (let k = 2; inUse(name) && k < 100; k++) name = `${base} ${k}`;
    return name;
  }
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

const EMAIL_MAX = 320;
const PHONE_MAX = 40;
const COMPANY_NAME_MAX = 200;

/** One row's cells for one object's items: a Location joined from its parts in order, others as pasted. */
function cellsFor(cells: ReadonlyArray<string | null>, plan: ColumnPlan, object: RecordFieldObject): { out: Record<string, string>; cut: boolean } {
  const out: Record<string, string> = {};
  const parts = new Map<number, Array<{ part: number; v: string }>>();
  let cut = false;
  plan.dest.forEach((d, i) => {
    if (d.kind !== "item") return;
    const it = plan.items[d.item]!;
    // A firm's column asked against a People field: its cells go on the people too, for that choice.
    if (it.object !== object && it.fieldObject !== object) return;
    const c = cells[i];
    if (c === null) {
      cut = true;
      return;
    }
    const v = (c ?? "").trim();
    if (!v) return;
    if (d.part !== undefined) {
      const list = parts.get(d.item) ?? [];
      list.push({ part: d.part, v });
      parts.set(d.item, list);
    } else if (!(it.id in out)) out[it.id] = v;
    else if (it.type === "multi_select") {
      // Two columns of one list (Industry and Sectors): their choices together.
      const seen = new Set(partsOf(out[it.id]!).map(optionKey));
      const more = partsOf(v).filter((x) => !seen.has(optionKey(x)));
      if (more.length) out[it.id] = [out[it.id]!, ...more].join(", ");
    } else if (optionKey(out[it.id]!) !== optionKey(v) && it.object === object) {
      // Two columns of one field disagree on this row: the first is kept, and the card says so
      // (counted once, on the item's own object).
      it.conflicts = (it.conflicts ?? 0) + 1;
    }
  });
  for (const [item, list] of parts) {
    const seen = new Set<string>();
    const joined = list
      .sort((a, b) => a.part - b.part)
      .map((p) => p.v)
      .filter((v) => (seen.has(v.toLowerCase()) ? false : (seen.add(v.toLowerCase()), true)))
      .join(", ");
    if (joined) out[plan.items[item]!.id] = joined;
  }
  for (const [id, v] of Object.entries(out)) {
    if (v.length > FIELD_LIMITS.textChars) {
      out[id] = v.slice(0, FIELD_LIMITS.textChars);
      cut = true;
    }
  }
  return { out, cut };
}

/** What every row becomes. */
export function readKeepRows(sheet: Sheet, plan: ColumnPlan): KeepRowsRead {
  const rows: KeepRow[] = [];
  const left: KeepRowsRead["left"] = [];
  const people = new Set<string>();
  const firms = new Set<string>();
  let cut = false;
  const of = (column: StandardColumn) => plan.dest.flatMap((d, i) => (d.kind === "standard" && d.column === column ? [i] : []));
  const at = { email: of("email"), phone: of("phone"), first: of("first_name"), last: of("last_name"), full: of("full_name"), firm: of("company_name"), site: of("website") };
  const liCol = plan.dest.findIndex((d) => d.kind === "linkedin");

  for (const { row, cells } of sheet.rows) {
    const first = (cols: number[]): string | null | undefined => {
      for (const i of cols) if (cells[i] !== "") return cells[i] ?? null;
      return undefined;
    };
    const email = first(at.email);
    const phone = first(at.phone);
    if (email === null || (email !== undefined && email.replace(/^mailto:/i, "").length > EMAIL_MAX)) {
      left.push({ row, reason: "bad_email" });
      continue;
    }
    if (phone === null || (phone !== undefined && phone.length > PHONE_MAX)) {
      left.push({ row, reason: "bad_phone" });
      continue;
    }
    const liCell = liCol >= 0 ? cells[liCol] : undefined;
    const profile = typeof liCell === "string" ? linkedinProfile(liCell) : null;

    // The firm on the row, if any.
    const site = first(at.site);
    const domain = typeof site === "string" ? firmDomain(site) : null;
    const firmName = first(at.firm);
    let name: string | null = null;
    if (firmName === null || (firmName && firmName.length > COMPANY_NAME_MAX)) cut = true;
    else if (firmName) name = firmName;

    let person: KeepPersonRow | null = null;
    if (email !== undefined || phone !== undefined || profile) {
      const nameOf = (v: string | null | undefined): string | undefined => {
        if (v === undefined) return undefined;
        if (v === null || v.length > NAME_MAX) {
          cut = true;
          return undefined;
        }
        return v;
      };
      let firstName = nameOf(first(at.first));
      let lastName = nameOf(first(at.last));
      if (firstName === undefined && lastName === undefined) {
        const full = nameOf(first(at.full));
        if (full) {
          const space = full.indexOf(" ");
          firstName = space < 0 ? full : full.slice(0, space);
          lastName = space < 0 ? undefined : full.slice(space + 1).trim() || undefined;
        }
      }
      if (email !== undefined || phone !== undefined) {
        const parsed = parseNewPerson({
          ...(email ? { email: email.replace(/^mailto:/i, "") } : {}),
          ...(phone ? { phone } : {}),
          ...(firstName ? { firstName } : {}),
          ...(lastName ? { lastName } : {}),
        });
        if (!parsed.ok) {
          left.push({ row, reason: parsed.error === "invalid_phone" ? "bad_phone" : "bad_email" });
          continue;
        }
        const p = parsed.value;
        const normalized = p.email ? normalizeEmail(p.email) : null;
        const key = normalized || p.phone!.trim();
        person = { row, kind: "person", email: normalized, phone: p.phone, linkedin: profile?.url ?? null, firstName: p.firstName, lastName: p.lastName, key, firm: domain, firmName: name, cells: {} };
      } else if (profile) {
        // Names checked as New person checks them, with no address.
        const clean = (v: string | undefined) => (v ? v.replace(/\s+/g, " ").trim() || null : null);
        person = { row, kind: "person", email: null, phone: null, linkedin: profile.url, firstName: clean(firstName), lastName: clean(lastName), key: linkedinKey(profile), firm: domain, firmName: name, cells: {} };
      }
    }

    if (!person && !domain) {
      left.push({ row, reason: site === null || (typeof site === "string" && site.trim() && !domain) ? "not_a_firm_site" : "no_contact" });
      continue;
    }

    const personNew = !!person && !people.has(person.key);
    const firmNew = !!domain && !firms.has(domain);
    if (!personNew && !firmNew) {
      left.push({ row, reason: "repeated" });
      continue;
    }
    if (person && personNew) {
      people.add(person.key);
      const c = cellsFor(cells, plan, "person");
      if (c.cut) cut = true;
      person.cells = c.out;
      rows.push(person);
    }
    if (domain && firmNew) {
      firms.add(domain);
      const c = cellsFor(cells, plan, "company");
      if (c.cut) cut = true;
      rows.push({ row, kind: "company", domain, name, cells: c.out });
    }
  }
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
