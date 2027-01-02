import { PASTE_LIMITS } from "./parse";

/**
 * Paste a list (RAISE_PASTE_ENABLED): every word the sheet, the routes, Review, the timeline and
 * Vizzy's tool say, in one place, so the help page can quote them. Pure and client safe.
 *
 * House style (src/lib/content/writingRules.ts): no em or en dashes, no spaced hyphens, none of
 * the AI tells. Any business, not only one raising money.
 */

export const PASTE_WORDS = {
  button: "Paste a list",
  title: "Paste a list",
  lead: "Paste rows from a sheet or a CSV file, with the header row first. A row with an email or a phone becomes a person. A row with only a firm's web address becomes a company.",
  anyList: "Investors, lenders, grant bodies, stockists: any list works.",
  rowsLabel: "Rows",
  rowsPlaceholder: "Paste here, header row first",
  rowsHint: "Up to 50 rows at a time.",
  sourceLabel: "Where is this list from?",
  sourcePlaceholder: "For example: a directory, a friend's sheet, an event",
  sourceHint: "Kept on each person and company it adds, so you can tell them where you found their details.",
  read: "Read the list",
  reading: "Reading…",
  columnsRead: "Read as",
  columnsLeft: "Left out",
  tableRow: "Row",
  tableAdds: "Adds",
  tableName: "Name",
  tableContact: "Email, phone or web address",
  kindPerson: "Person",
  kindCompany: "Company",
  adding: "Adding…",
  dismiss: "Dismiss",
  waits: "It waits in Review for 7 days, then goes.",
  done: "Done",
  pasteAgain: "Paste another list",
} as const;

/** The notes under a read list, by code. */
export const PASTE_NOTES = {
  firms_left_out: "Left out from firms: names, titles, cities and profile links. Add an email you have to add a person.",
  profile_links: "Profile links are never kept.",
  values_left_out: "Some values didn't fit your fields, so they were left out.",
  not_yet: "Everyone starts at Not yet for marketing emails. Record that someone agreed on their page.",
} as const;
export type PasteNote = Exclude<keyof typeof PASTE_NOTES, "not_yet">;
export const PASTE_NOTE_CODES = ["firms_left_out", "profile_links", "values_left_out"] as const satisfies readonly PasteNote[];

/** What a route's error code says. The help page (paste-a-list, #messages) quotes them. */
export const PASTE_MESSAGES = {
  source_needed: "Say where this list is from.",
  empty: "Paste some rows first, with the header row.",
  no_header: "The first row should name the columns, such as Email, First Name or Website.",
  too_many_rows: "That's more than 50 rows. Paste up to 50 at a time.",
  too_many_columns: "That's more than 40 columns. Copy only the columns you need.",
  too_long: "That's too much text to read at once. Paste fewer rows or columns.",
  too_large: "Those rows hold too much for one card. Paste fewer rows, or leave out long columns.",
  nothing_to_add: "Nothing to add: every row is already here or was left out.",
  forbidden: "Only admins can paste a list.",
  rate_limited: "That's a lot of lists at once. Wait a minute, then try again.",
  paste_gone: "This list is no longer waiting: someone added it, dismissed it, or it was more than 7 days old.",
  changed: "Someone else is adding this list. Reload to see where it stands.",
  consent_not_allowed: "Nobody can be added as agreeing to emails from a pasted list. Record that on their page.",
  invalid_input: "Check the list and try again.",
  failed: "That didn't work. Try again.",
  // Add them to a list (piece E): the list was archived or a stage taken out of use meanwhile.
  list_not_found: "That list or stage isn't in use any more. Pick another, or paste without a list.",
  // Put them on the board (RAISE_REASONS_ENABLED): the stage was taken out of use meanwhile.
  board_stage_gone: "That stage isn't on your board any more. Pick another, or paste without putting them on the board.",
  fields_full: "That would pass 100 fields in use on one list. Untick some new fields, or archive fields you don't use, then add again.",
  name_taken: "A field with that name is already there. Give the new field a name of its own, or use the field you have.",
  options_full: "A field would pass 50 options. Untick that column, or archive options you don't use, then add again.",
} as const;
export type PasteMessage = keyof typeof PASTE_MESSAGES;

/** Why a row isn't added, shown as "Row 7: …". */
export const ROW_REASONS = {
  no_contact: "Needs an email, a phone or a web address",
  bad_email: "The email address doesn't look right",
  bad_phone: "The phone number doesn't look right",
  not_a_firm_site: "Use the firm's own web address, not a profile page",
  repeated: "Same as an earlier row",
  in_people: "Already in People",
  in_companies: "Already in Companies",
} as const;
export type RowReason = keyof typeof ROW_REASONS;

/** Why a row isn't added, with every column kept (PASTE_KEEP_ALL_ENABLED): a LinkedIn profile is enough for a person. */
export const KEEP_NO_CONTACT = "Needs an email, a phone, a LinkedIn profile or a web address";

/** Why a row isn't added, or not all of it, with every column kept: the row that is can come after it. */
export const KEEP_REPEATED = "Same person or firm as another row";

/** A row's reason in words; `keep` when every column is kept. */
export function rowReasonText(reason: RowReason, keep = false): string {
  return keep && reason === "no_contact" ? KEEP_NO_CONTACT : keep && reason === "repeated" ? KEEP_REPEATED : ROW_REASONS[reason];
}

/** A skipped row in words. */
export function rowReasonLine(row: number, reason: RowReason, keep = false): string {
  return `Row ${row}: ${rowReasonText(reason, keep)}`;
}

/** The words for an error code a paste route answered, falling back to "That didn't work". */
export function pasteErrorText(data: unknown): string {
  const d = (data ?? {}) as { error?: unknown };
  return typeof d.error === "string" && Object.hasOwn(PASTE_MESSAGES, d.error) ? PASTE_MESSAGES[d.error as PasteMessage] : PASTE_MESSAGES.failed;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "10 people and 3 companies", "1 person", "1 company"; "nobody" for none. */
export function batchCountWords(c: { people: number; companies: number }): string {
  const parts = [c.people ? plural(c.people, "person", "people") : null, c.companies ? plural(c.companies, "company", "companies") : null].filter(Boolean);
  return parts.length ? parts.join(" and ") : "nobody";
}

/** "Read 13 rows: 10 people and 3 companies to add, 1 left out." Each part only when not zero. */
export function readSummary(read: number, people: number, companies: number, left: number): string {
  const parts = [people || companies ? `${batchCountWords({ people, companies })} to add` : null, left ? `${left} left out` : null].filter(Boolean);
  const rows = plural(read, "row", "rows");
  return parts.length ? `Read ${rows}: ${parts.join(", ")}.` : `Read ${rows}.`;
}

/** After this many seconds of reading or adding, the box says it is still going. */
export const PASTE_STILL_AFTER_S = 20;

/** What the box is doing while a list is read or added. */
export type PasteWorkingPhase = "reading" | "adding";

/**
 * The working panel's lines while a list is read or added, so a long list never looks stuck:
 * what it is doing with the counts the screen already has, the seconds so far, and after 20 s that
 * it is still going. `noun`: what the card calls a company ("firm" on a keep-all card).
 */
export function workingLines(
  phase: PasteWorkingPhase,
  counts: { rows?: number; people?: number; companies?: number; fills?: number },
  seconds: number,
  noun: "firm" | "company" = "firm",
): { doing: string; elapsed: string; still: string | null } {
  let doing: string;
  if (phase === "reading") {
    doing = counts.rows ? `Reading ${plural(counts.rows, "row", "rows")}` : "Reading the list";
  } else {
    const parts = [counts.people ? plural(counts.people, "person", "people") : null, counts.companies ? plural(counts.companies, noun, noun === "firm" ? "firms" : "companies") : null].filter(Boolean);
    doing = parts.length ? `Adding ${parts.join(" and ")}` : counts.fills ? `Filling ${plural(counts.fills, "empty value", "empty values")}` : "Adding the list";
  }
  const s = Math.max(0, Math.floor(seconds));
  const still = s >= PASTE_STILL_AFTER_S ? `${phase === "reading" ? "Still reading" : "Still adding"}. Long lists can take a minute or two. Keep this open.` : null;
  return { doing, elapsed: `${s} s`, still };
}

/** The sheet's add button: "Add 10 people and 3 companies". */
export function addWords(c: { people: number; companies: number }): string {
  return `Add ${batchCountWords(c)}`;
}

/** After the add: "Added 10 people and 3 companies. Each timeline says where the list is from." */
export function addedWords(c: { people: number; companies: number }): string {
  return `Added ${batchCountWords(c)}. Each timeline says where the list is from.`;
}

/** Rows already here when the list was added. */
export function alreadyAtAdd(n: number): string {
  return n === 1 ? "1 was already here, so it was left as it is." : `${n} were already here, so they were left as they are.`;
}

/** Opened from Review, where the skipped rows aren't kept: how many there were. */
export function fromReview(n: number): string {
  return n === 1 ? "1 row was left out when the list was read." : `${n} rows were left out when the list was read.`;
}

/** What Vizzy's tool says once a list is read into a card. */
export function agentSummary(read: number, people: number, companies: number, left: number): string {
  return `${readSummary(read, people, companies, left)} Nobody is added until an admin opens the card and adds them. It waits in Review for 7 days.`;
}

/** Vizzy's card. */
export const PASTE_CARD = {
  title: "Pasted list, ready to add",
  note: "Nobody is added until an admin adds them. Everyone starts at Not yet for emails.",
  cta: "Open the list",
} as const;

/**
 * The card's stats, each only when not zero, in the singular for one: "1 person · 3 companies ·
 * 2 left out". `skipped` is the rows left out plus those already here, as the summary counts them.
 */
export function cardStats(c: { people: number; companies: number; skipped: number }): Array<{ label: string; value: number }> {
  return [
    { label: c.people === 1 ? "person" : "people", value: c.people },
    { label: c.companies === 1 ? "company" : "companies", value: c.companies },
    { label: "left out", value: c.skipped },
  ].filter((s) => s.value > 0);
}

/** The Review section and its items. */
export const PASTE_REVIEW = {
  title: "Pasted lists",
  description: "Lists your team pasted on People, waiting for an admin to add them. Nobody is added until then.",
  itemTitle: "A pasted list, ready to add",
  action: "Open",
} as const;

/** A waiting list's Review detail: "10 people and 3 companies. Where it's from: <source>. It goes after 7 days." `investors`: firms here already, when they are all it is about. */
export function reviewDetail(c: { people: number; companies: number; investors?: number }, source: string): string {
  const words = c.investors && !c.people && !c.companies ? `${plural(c.investors, "firm", "firms")} already in Companies, to show in Find investors` : batchCountWords(c);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}. Where it's from: ${source}. It goes after 7 days.`;
}

/** The timeline's words for someone added from a pasted list (the date shows beside it). */
export const PASTE_TIMELINE = {
  text: "Added from a pasted list",
} as const;

/** "By Jo Example. Where it's from: <source>", or without a name "Where it's from: <source>". */
export function timelineDetail(by: string | null, source: string | null): string | null {
  const from = source ? `Where it's from: ${source}` : null;
  if (by && from) return `By ${by}. ${from}`;
  return by ? `By ${by}` : from;
}

/** A person's page: "Added from a pasted list by Jo Example on 26 Nov. Where it's from: <source>." */
export function personPastedLine(by: string | null, day: string, source: string | null): string {
  return `Added from a pasted list${by ? ` by ${by}` : ""} on ${day}.${source ? ` Where it's from: ${source}.` : ""}`;
}

/** A company's detail: "Added from a pasted list on 26 Nov. Where it's from: <source>." */
export function companyPastedLine(day: string, source: string | null): string {
  return `Added from a pasted list on ${day}.${source ? ` Where it's from: ${source}.` : ""}`;
}

/** A company's detail, for one a connected tool found: "Added from Fund Finder on 26 Nov 2026." `source` names the tool and the day. */
export function companyFoundLine(source: string): string {
  return `Added from ${source}.`;
}

/** A card of firms a connected tool found (readToolFirms): what the sheet and Review say of it. */
export const PASTE_TOOL_WORDS = {
  itemTitle: "Firms you found, ready to add",
  cardNote: "Nothing is in Companies until an admin adds them.",
} as const;

/** What Vizzy relays once it made one: "2 firms are on one card, ready to add. ..." */
export const toolAgentSummary = (firms: number) =>
  `${plural(firms, "firm is", "firms are")} on one card, ready to add. Nothing is in Companies until an admin opens it and adds ${firms === 1 ? "it" : "them"}. It waits in Review for 7 days.`;

/** The sheet's title over firms a tool found: "2 firms to add, from Fund Finder on 24 Dec 2026". */
export const toolCardTitle = (firms: number, source: string) => `${plural(firms, "firm", "firms")} to add, from ${source}`;

/** The last screen's first line for a tool's firms: "Added 2 companies." */
export const toolAddedTitle = (companies: number) => `Added ${plural(companies, "company", "companies")}.`;

/** After the add, which a tool's firms get instead of the timeline line: a firm has none. */
export const toolAddedLine = (companies: number, source: string) =>
  `${companies === 1 ? "It is in Companies, saying" : "They are in Companies, each saying"} it came from ${source}.`;

/** Remove company, for a company with no people (an admin, while paste is on). */
export const COMPANY_REMOVE = {
  button: "Remove company",
  confirm: "Remove this company? It has no people, so only the company and its own fields go.",
  has_people: "This company has people, so it can't be removed here. It goes when its last person is erased.",
  failed: "That didn't work. Try again.",
} as const;

/** Under an empty investor or funding board, for an admin with Paste a list: pasted people join it by the board's Stage field. */
export const boardStageHint = (stage: string) => `Add a column named ${stage} with a stage from this board in each row, and the new people you paste show up here.`;

/**
 * Put them on the board (RAISE_REASONS_ENABLED, keep-all paste): the box's choice, the card's line and
 * the line after Add. The help pages (paste-a-list, investor-intros) quote them.
 */
export const PASTE_BOARD_WORDS = {
  label: "Put them on your board at",
  none: "Not on the board",
  hint: "Their firm's name fills Firm too. Anyone already here keeps the Stage and Firm they have.",
} as const;
/** The card's line: where the people on it start. */
export const boardJoinsLine = (stage: string | undefined) =>
  stage ? `Everyone on it starts on your board at ${stage}, unless they have a Stage already.` : "Everyone on it starts on your board, unless they have a Stage already.";
/** After Add: how many now start at that stage. */
export const boardAddedLine = (n: number, stage: string) => `Put ${plural(n, "person", "people")} on your board at ${stage}.`;

/** Paste keeps everything (PASTE_KEEP_ALL_ENABLED): the sheet's words when every column is kept. */
export const PASTE_KEEP_WORDS = {
  lead: "Paste rows from a sheet or a CSV file, with the header row first. A row with an email, a phone or a LinkedIn profile becomes a person, and a firm's web address a company, linked to them. Every column is kept.",
  whereTitle: "Where each column goes",
  colColumn: "Column",
  colGoesTo: "Goes to",
  colType: "Type",
  colExample: "Example",
  colVizzy: "Vizzy reads",
  yes: "Yes",
  no: "No",
  yourField: "your field",
  newPeopleField: "new People field",
  newCompaniesField: "new Companies field",
  closeMatch: "Close match",
  renameHint: "Click a new field's name to rename it. Untick any you don't want. A field keeps its type once it's made.",
  mostlyEmpty: "It would be kept on fewer than 1 row in 10, so it starts unticked.",
  // A place on a list with both kinds of row: the person's on some, the firm's on the others.
  rowsPeople: "From rows with someone to reach",
  rowsFirms: "From rows with a firm and nobody to reach",
  nobodyToKeep: "Nobody to keep it on: no row with it has an email, a phone or a LinkedIn profile.",
  tableReach: "Reach",
  addsPersonFirm: "Person and firm",
  addsPerson: "Person",
  addsFirm: "Firm",
  addsFill: "Fills empty values",
  reachEmail: "Email",
  reachPhone: "Phone",
  reachLinkedIn: "LinkedIn only",
  linkedinNever: "LinkedIn profiles are kept as a way to reach people. Nobody is emailed without an email address.",
  renameHere: "That name is in use. Type a name of its own here, then press Add again.",
} as const;

/** "3 columns in one": City, State and Country as one Location, or two that say the same. */
export const columnsInOneWords = (n: number) => `${n} columns in one`;

/**
 * Some of the headers investor lists give a firm's facts, by the meaning the look-alike check reads
 * each as (fieldMatch's SYNONYMS): the help page's table.
 */
export const INVESTOR_LIST_HEADERS: ReadonlyArray<{ meaning: string; says: string; headers: readonly string[] }> = [
  { meaning: "where it is based", says: "Where the firm is based", headers: ["HQ", "Headquarters", "Head Office", "Based In", "Global HQ"] },
  { meaning: "the places it covers", says: "Where it invests", headers: ["Geography", "Geographic Focus", "Countries of Investment", "Where It Invests"] },
  { meaning: "a sector", says: "The sectors it backs", headers: ["Sectors", "Industry", "Focus", "Verticals", "Sector Focus"] },
  { meaning: "the rounds it invests in", says: "The rounds it backs", headers: ["Stages", "Invests At", "Stage of Investment", "Funding Stage", "Round Focus"] },
  { meaning: "its smallest cheque", says: "Its smallest cheque", headers: ["Smallest Cheque", "Min Check Size", "First Cheque Minimum"] },
  { meaning: "its largest cheque", says: "Its largest cheque", headers: ["Largest Cheque", "Max Check Size", "First Cheque Maximum"] },
  { meaning: "a cheque size", says: "Its usual cheque", headers: ["Cheque Size", "Check Size", "Ticket Size", "Typical Cheque"] },
  { meaning: "the money it manages", says: "The money it manages", headers: ["Fund Size", "AUM", "Assets Under Management"] },
];

/** Why Vizzy can't read a firm's field on the paste sheet: it reads People fields only while company fields are off. */
export const COMPANY_VIZZY_NOTE = "No: Vizzy can't read company fields yet";

/** Why a row's LinkedIn was joined, left off or kept apart, as "Row 7: …". */
export const KEEP_ROW_NOTES = {
  joined_in_paste: "Joined to the row with their email or phone",
  same_linkedin: "Same LinkedIn as an earlier row, so it was left off this one",
  linkedin_elsewhere: "Their LinkedIn is on someone else in People, so it was left off",
  kept_apart_consent: "Kept apart from their LinkedIn only record, which has consent recorded",
} as const;
export type KeepRowNoteCode = keyof typeof KEEP_ROW_NOTES;
export const keepRowNoteLine = (row: number, note: KeepRowNoteCode) => `Row ${row}: ${KEEP_ROW_NOTES[note]}`;
/** "Sectors options 48 of 50, this adds 2" */
export const optionBudgetWords = (field: string, now: number, limit: number, adds: number) => `${field} options ${now} of ${limit}, this adds ${adds}`;
/** Values past 50 options, never dropped quietly. */
export const overflowWords = (values: readonly string[]) => `These won't fit, so they won't be kept: ${values.join(", ")}`;
/** Two columns of one field that disagreed. */
export const conflictWords = (rows: number, headers: readonly string[]) =>
  `On ${rows === 1 ? "1 row" : `${rows} rows`} ${headers.join(" and ")} differ: the first is kept.`;

/** Firms whose Name isn't kept: it could be a person's, or a campaign's (ColumnPlan.namesLeft). */
export const namesLeftWords = (firms: number) =>
  firms === 1
    ? "1 firm goes in with no name. Its Name could be a person's or a project's, so it isn't kept. If it's the firm's, put it in a column called Firm and paste again."
    : `${firms} firms go in with no name. Their Name could be a person's or a project's, so it isn't kept. If it's the firm's, put it in a column called Firm and paste again.`;

/** "Use HQ city, a field you have" */
export const existingFieldWords = (label: string) => `Use ${label}, a field you have`;

/** Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED): the card's words for columns it checks. */
export const PASTE_COLUMN_WORDS = {
  checkTitle: "Check the columns",
  leftUntilNamed: "Left out until your sheet names it",
  peopleQuestion: "You have this on People",
  peopleNote: "Each person gets the value on their own row. A firm with no one on the list keeps nothing from this column.",
} as const;

/** A column with values but no name in the header: "Column 16 (no name)". */
export const unnamedColumnWords = (column: number) => `Column ${column} (no name)`;

/** "Column 16 is", "Columns 15 and 16 are", or past 3, "4 columns with no name are". */
function columnsLeft(columns: readonly number[]): string {
  if (columns.length === 1) return `Column ${columns[0]} is left out until you name it.`;
  if (columns.length <= 3) return `Columns ${columns.slice(0, -1).join(", ")} and ${columns[columns.length - 1]} are left out until you name them.`;
  return `${columns.length} columns with no name are left out until you name them.`;
}

/**
 * The note when a column has no name: rows with more cells than the header has names, or a blank
 * name in the middle (a name missing shifts the rest). Past 40 columns, those aren't read.
 */
export function widerWords(cells: number, names: number, unnamed: readonly number[]): string {
  const lead = `Your rows have ${cells} cells, but the header has ${names} ${names === 1 ? "name" : "names"}. If an example sits under the wrong name, a name is missing in your sheet: add it and paste again.`;
  const past = cells > PASTE_LIMITS.columns ? ` Columns past ${PASTE_LIMITS.columns} aren't read.` : "";
  return unnamed.length ? `${lead} ${columnsLeft(unnamed)}${past}` : `${lead}${past}`;
}

/** A firm's column that a People field means: the firm's choice. */
export const firmFieldWords = (label: string) => `On the firm, as ${label}`;

/** A firm's column that a People field means: the People choice, filled on each person at the firm. */
export const peopleFieldWords = (label: string) => `In your People field ${label}, on each person at the firm`;

/** After Add, of the values left out: a People field was chosen, and these firms had no one on the list. */
export const noOneAtFirmWords = (n: number) => `${n === 1 ? "1 of them was" : `${n} of them were`} from firms with no one on the list, so a People field had no one to hold it.`;
/** "Create Headquarters" */
export const createNewWords = (label: string) => `Create ${label}`;
/** "Companies fields 12 of 100, this adds 4" */
export function budgetWords(object: "person" | "company", live: number, limit: number, adds: number): string {
  return `${object === "person" ? "People" : "Companies"} fields ${live} of ${limit}, this adds ${adds}`;
}
/** More than 5 new fields at once. */
export function manyNewWords(n: number): string {
  return `That's ${n} new fields. Check each one is needed.`;
}
/** "Fills 312 empty values on 40 people and 47 firms. Nothing already there changes." */
export function fillsWords(f: { people: number; companies: number; values: number }): string | null {
  if (!f.values) return null;
  const on = [f.people ? plural(f.people, "person", "people") : null, f.companies ? plural(f.companies, "firm", "firms") : null].filter(Boolean).join(" and ");
  return `Fills ${plural(f.values, "empty value", "empty values")}${on ? ` on ${on}` : ""}. Nothing already there changes.`;
}
/** People with only a LinkedIn profile. */
export function linkedinOnlyWords(n: number): string | null {
  if (!n) return null;
  return n === 1 ? "1 person has only a LinkedIn profile, so they get no emails." : `${n} people have only a LinkedIn profile, so they get no emails.`;
}
/** The keep-all sheet's add button: "Add 6 fields, 47 people and 47 firms", or "Fill 312 values" when that is all. */
export function keepAddWords(fields: number, people: number, companies: number, fillValues: number): string {
  const parts = [fields ? plural(fields, "field", "fields") : null, people ? plural(people, "person", "people") : null, companies ? plural(companies, "firm", "firms") : null].filter(Boolean) as string[];
  if (!parts.length) return fillValues ? `Fill ${plural(fillValues, "value", "values")}` : "Add";
  const last = parts.pop()!;
  return `Add ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}
/** A list of investors (RAISE_BRIEF_ENABLED): the firms on it that are in Companies already show in Find investors once it is added. */
export const investorsHereWords = (n: number) => `${plural(n, "firm", "firms")} already in Companies will show in Find investors too.`;
/** The sheet's button when that is all it does. */
export const showInvestorsWords = (n: number) => `Show ${n === 1 ? "it" : "them"} in Find investors`;
/** And after it. */
export const investorsShownWords = (n: number) => `${plural(n, "firm", "firms")} already in Companies now ${n === 1 ? "shows" : "show"} in Find investors.`;
/** After a keep-all add: fields made, values filled, people joined. */
export function keepAddedLines(k: { fieldsMade: number; optionsAdded: number; filled: { values: number }; joined: number; keptApart?: number; notKept?: number; noOneAtFirm?: number; board?: { added: number; stage: string }; investors?: number }): string[] {
  return [
    k.investors ? investorsShownWords(k.investors) : null,
    k.board?.added ? boardAddedLine(k.board.added, k.board.stage) : null,
    k.fieldsMade ? `Made ${plural(k.fieldsMade, "field", "fields")}, as one change in Settings › History.` : null,
    k.optionsAdded ? `Added ${plural(k.optionsAdded, "option", "options")} to fields you have.` : null,
    k.filled.values ? `Filled ${plural(k.filled.values, "empty value", "empty values")} on records already here.` : null,
    k.joined ? `Joined ${plural(k.joined, "LinkedIn only person", "LinkedIn only people")} to the person with their email.` : null,
    k.keptApart
      ? `Kept ${plural(k.keptApart, "LinkedIn only person", "LinkedIn only people")} apart from the person with their email, as consent is recorded on them. Their LinkedIn stays on their own record.`
      : null,
    k.notKept ? `Left out ${plural(k.notKept, "value", "values")}: two columns disagreed, a value didn't fit its field, or a field had 50 options.` : null,
    k.noOneAtFirm ? noOneAtFirmWords(k.noOneAtFirm) : null,
  ].filter((l): l is string => !!l);
}

/** Every fixed string above, for the house style test. */
export const ALL_PASTE_STRINGS: readonly string[] = [
  ...Object.values(PASTE_WORDS),
  ...Object.values(PASTE_NOTES),
  ...Object.values(PASTE_MESSAGES),
  ...Object.values(ROW_REASONS),
  ...Object.values(PASTE_CARD),
  ...Object.values(PASTE_REVIEW),
  ...Object.values(PASTE_TIMELINE),
  ...Object.values(PASTE_TOOL_WORDS),
  toolAgentSummary(1),
  toolAgentSummary(2),
  toolCardTitle(2, "Fund Finder on 24 Dec 2026"),
  toolAddedTitle(1),
  toolAddedTitle(2),
  toolAddedLine(1, "Fund Finder on 24 Dec 2026"),
  toolAddedLine(2, "Fund Finder on 24 Dec 2026"),
  companyFoundLine("Fund Finder on 24 Dec 2026"),
  ...Object.values(COMPANY_REMOVE),
  boardStageHint("Stage"),
  ...Object.values(PASTE_BOARD_WORDS),
  boardJoinsLine("Research"),
  boardJoinsLine(undefined),
  boardAddedLine(3, "Research"),
  KEEP_NO_CONTACT,
  KEEP_REPEATED,
  COMPANY_VIZZY_NOTE,
  ...Object.values(PASTE_KEEP_WORDS),
  columnsInOneWords(3),
  ...Object.values(KEEP_ROW_NOTES),
  optionBudgetWords("Sectors", 48, 50, 2),
  overflowWords(["New C"]),
  conflictWords(2, ["Sector", "Sectors"]),
  namesLeftWords(1),
  namesLeftWords(3),
  existingFieldWords("HQ city"),
  createNewWords("Headquarters"),
  ...Object.values(PASTE_COLUMN_WORDS),
  unnamedColumnWords(16),
  widerWords(16, 15, [16]),
  widerWords(17, 15, [16, 17]),
  widerWords(16, 15, []),
  firmFieldWords("Investments made"),
  peopleFieldWords("Total Number of Investments"),
  noOneAtFirmWords(1),
  noOneAtFirmWords(3),
  ...[1, 12].flatMap((n) => [investorsHereWords(n), showInvestorsWords(n), investorsShownWords(n), reviewDetail({ people: 0, companies: 0, investors: n }, "An event list")]),
  widerWords(61, 1, [2, 3, 4, 5]),
  budgetWords("company", 12, 100, 4),
  manyNewWords(7),
  fillsWords({ people: 2, companies: 47, values: 312 })!,
  linkedinOnlyWords(12)!,
  keepAddWords(6, 47, 47, 0),
  ...Object.values(workingLines("reading", { rows: 46 }, 21)).filter((s): s is string => !!s),
  workingLines("reading", {}, 0).doing,
  ...Object.values(workingLines("adding", { people: 46, companies: 47 }, 25)).filter((s): s is string => !!s),
  workingLines("adding", { people: 1, companies: 1 }, 0, "company").doing,
  workingLines("adding", { fills: 312 }, 0).doing,
  workingLines("adding", {}, 0).doing,
  ...keepAddedLines({ fieldsMade: 6, optionsAdded: 4, filled: { values: 312 }, joined: 1, keptApart: 1, notKept: 2 }),
];
