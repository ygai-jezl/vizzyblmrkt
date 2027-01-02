import type { PasteBatchView, Skipped } from "@/lib/crm/paste/batch";
import { PASTE_LIMITS } from "@/lib/crm/paste/parse";
import type { SheetPart } from "@/lib/crm/paste/sheet";
import {
  addedWords,
  alreadyAtAdd,
  COMPANY_REMOVE,
  PASTE_MESSAGES,
  PASTE_NOTES,
  PASTE_WORDS,
  pasteErrorText,
  keepAddedLines,
  readSummary,
  rowReasonLine,
} from "@/lib/crm/paste/words";
import { api, type ApiResponse } from "../connect/api";

/**
 * Paste a list's calls (RAISE_PASTE_ENABLED) and the pure helpers the sheet shows them with. Every
 * word comes from src/lib/crm/paste/words.ts, which the help page (paste-a-list) quotes. Nothing
 * here keeps the pasted text: it goes to the server once, and only the rows the card adds come back.
 */

export type { PasteBatchView, Skipped };

/** What reading a list answers: a card waiting in Review, or nothing to add. */
export interface ReadAnswer {
  batch: PasteBatchView | null;
  skipped: Skipped[];
  warning: string | null;
  /** Of a picked Google Sheet: which rows these were, and how many come after. */
  part?: SheetPart;
  error?: string;
  /** Of a picked Google Sheet that can't be read: why, in words. */
  message?: string;
}

/** What adding a list answers. */
export interface AddAnswer {
  added: { people: number; companies: number };
  already: { people: number; companies: number };
  fieldsNotSaved: number;
  /** Keep-all: fields made, options added, values filled, people joined or kept apart, values left out. */
  keep?: {
    fieldsMade: number;
    optionsAdded: number;
    filled: { people: number; companies: number; values: number };
    joined: number;
    keptApart: number;
    notKept: number;
    /** Of notKept: firms' values for a column put in a People field, with no one at the firm on the list. */
    noOneAtFirm?: number;
    /** Put them on the board: how many now start at that stage. */
    board?: { added: number; stage: string };
    /** A list of investors: how many firms already in Companies show in Find investors now. */
    investors?: number;
  };
  error?: string;
  /** name_taken: the card's columns whose new field names are in use. */
  items?: string[];
}

/** A keep-all card's answer for one column: a new field, the field the brand has, or nothing, and a new field's name. */
export interface KeepChoice {
  use: "new" | "existing" | "skip";
  label: string;
  /** A new text field's "Vizzy can read this field", where the sheet offers it (vizzyToggle). */
  vizzyReads?: boolean;
}
export type KeepChoices = Record<string, KeepChoice>;

const listPath = (id: string) => `/api/admin/audience/paste/${encodeURIComponent(id)}`;

type Joins = [list?: { listId: string; stage: string | null } | null, board?: { stage: string } | null, investors?: boolean];
const joins = ([list, board, investors]: Joins) => ({ ...(list ? { list } : {}), ...(board ? { board } : {}), ...(investors ? { investors } : {}) });

/** Read the pasted rows into one card waiting in Review, joining a list or the board when picked. `investors`: a list of investors, whose firms show in Find investors. */
export function readList(text: string, source: string, ...to: Joins): Promise<ApiResponse<ReadAnswer>> {
  return api<ReadAnswer>("/api/admin/audience/paste", { method: "POST", body: JSON.stringify({ text, source, ...joins(to) }) });
}

/** A Google Sheet picked in Google's Picker, on one of the admin's own connections. */
export interface PickedSheet {
  connectionId: string;
  fileId: string;
  name: string;
}

/** Read the rows of a picked sheet that come after one of them (0: from the start), as readList reads pasted ones. */
export function readSheet({ connectionId, fileId }: PickedSheet, after: number, source: string, ...to: Joins): Promise<ApiResponse<ReadAnswer>> {
  return api<ReadAnswer>("/api/admin/audience/paste/sheet", { method: "POST", body: JSON.stringify({ connectionId, fileId, after, source, ...joins(to) }) });
}

/** Where a picked sheet's rows are from, until someone says otherwise: its name, as long as a source can be. */
export const sheetSource = ({ name }: PickedSheet): string => name.replace(/\s+/g, " ").trim().slice(0, PASTE_LIMITS.sourceChars).replace(/[\uD800-\uDBFF]$/, "").trim();

/** A waiting list, as Review's link and Vizzy's card open it. */
export function openList(id: string): Promise<ApiResponse<{ batch?: PasteBatchView; warning?: string | null; error?: string }>> {
  return api(listPath(id));
}

/** The firms on a list, by web address. A person's firm has a row of its own. */
export function firmsOn(view: Pick<PasteBatchView, "rows">): string[] {
  return view.rows.filter((r) => r.kind === "company").map((r) => r.contact);
}

/** Add everyone on a waiting list. `rev`: the list as the sheet shows it. `choices`: a keep-all card's answers. */
export function addList(id: string, rev: number, choices?: Record<string, { use: KeepChoice["use"]; label?: string }>): Promise<ApiResponse<AddAnswer>> {
  return api<AddAnswer>(listPath(id), { method: "POST", body: JSON.stringify({ action: "add", rev, ...(choices ? { choices } : {}) }) });
}

/** The answers a keep-all card starts with: new fields ticked unless mostly empty, close matches on the field the brand has. */
export function initialChoices(keep: NonNullable<PasteBatchView["keep"]>): KeepChoices {
  return Object.fromEntries(
    keep.items.map((i) => [i.id, { use: i.kind === "new" ? (i.ticked ? "new" : "skip") : i.kind === "ask" ? i.defaultUse : "existing", label: i.label, ...(i.vizzyToggle ? { vizzyReads: i.vizzyDefault } : {}) }]),
  );
}

/** New fields the choices would make, per list (one per distinct name). */
export function newFieldCounts(keep: NonNullable<PasteBatchView["keep"]>, choices: KeepChoices): Record<"person" | "company", number> {
  const names = { person: new Set<string>(), company: new Set<string>() };
  for (const i of keep.items) {
    const c = choices[i.id];
    if (c?.use === "new") names[i.object].add((c.label.trim() || i.label).toLowerCase());
  }
  return { person: names.person.size, company: names.company.size };
}

/** The choices as the route takes them: only what differs from the card, names trimmed. */
export function choicesToSend(keep: NonNullable<PasteBatchView["keep"]>, choices: KeepChoices): Record<string, { use: KeepChoice["use"]; label?: string; vizzyReads?: boolean }> {
  return Object.fromEntries(
    keep.items.map((i) => {
      const c = choices[i.id] ?? { use: "existing", label: i.label };
      const label = c.label.replace(/\s+/g, " ").trim().slice(0, 60);
      const vizzy = c.use === "new" && i.vizzyToggle && c.vizzyReads !== undefined && c.vizzyReads !== i.vizzyDefault ? { vizzyReads: c.vizzyReads } : {};
      return [i.id, { use: c.use, ...(c.use === "new" && label && label !== i.label ? { label } : {}), ...vizzy }];
    }),
  );
}

/** Dismiss a waiting list: nobody is added and its rows are cleared. */
export function dismissList(id: string, rev: number): Promise<ApiResponse<{ dismissed?: boolean; error?: string }>> {
  return api(listPath(id), { method: "POST", body: JSON.stringify({ action: "dismiss", rev }) });
}

/** Remove a company with no people (an admin, while paste is on). */
export function removeCompany(id: string): Promise<ApiResponse<{ removed?: boolean; error?: string }>> {
  return api(`/api/admin/crm/companies/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** The words for a failed call, by its error code; "That didn't work" for anything else. */
export function pasteError(r: Pick<ApiResponse<unknown>, "data">): string {
  return pasteErrorText(r.data);
}

/** What the box says before it sends anything: the rows first, then where they are from. */
export function checkBox(text: string, source: string): "empty" | "source_needed" | null {
  if (!text.trim()) return "empty";
  if (!source.replace(/\s+/g, " ").trim()) return "source_needed";
  return null;
}

/** The box's own message for `checkBox`'s answer. */
export function boxMessage(problem: "empty" | "source_needed"): string {
  return PASTE_MESSAGES[problem];
}

/** Rows read but not on the card: left out, or already in People or Companies. */
export function notAdded(view: Pick<PasteBatchView, "counts">): number {
  return view.counts.left + view.counts.already;
}

/** "Read 13 rows: 10 people and 3 companies to add, 1 left out." */
export function viewSummary(view: Pick<PasteBatchView, "counts">): string {
  const c = view.counts;
  return readSummary(c.read, c.people, c.companies, notAdded(view));
}

/** "Row 7: Needs an email, a phone or a web address", one line per row, in row order. `keep`: every column kept, LinkedIn counts. */
export function skippedLines(skipped: readonly Skipped[], keep = false): string[] {
  return [...skipped].sort((a, b) => a.row - b.row).map((s) => rowReasonLine(s.row, s.reason, keep));
}

/** "Person" or "Company". */
export function kindWord(kind: "person" | "company"): string {
  return kind === "person" ? PASTE_WORDS.kindPerson : PASTE_WORDS.kindCompany;
}

/** A header and what it was read as: "Website as Web address", or just "Email" when they match. */
export function columnChip(c: { header: string; as: string }): string {
  return c.header.trim().toLowerCase() === c.as.trim().toLowerCase() ? c.header : `${c.header} as ${c.as}`;
}

/** The notes under a read list: what was left out from firms, profile links, values, and Not yet. */
export function noteLines(view: Pick<PasteBatchView, "notes" | "counts">): string[] {
  return [...view.notes.map((n) => PASTE_NOTES[n]), ...(view.counts.people ? [PASTE_NOTES.not_yet] : [])];
}

/** After the add: who was added, who was already here, and values that didn't save. */
export function addedLines(r: Pick<AddAnswer, "added" | "already" | "fieldsNotSaved" | "keep">): string[] {
  const already = r.already.people + r.already.companies;
  if (r.keep) {
    return [
      // Firms here already that show in Find investors now can be all there was.
      ...(r.keep.investors && !r.added.people && !r.added.companies ? [] : [addedWords(r.added)]),
      ...keepAddedLines(r.keep),
      ...(r.fieldsNotSaved ? [PASTE_NOTES.values_left_out] : []),
    ];
  }
  return [addedWords(r.added), ...(already ? [alreadyAtAdd(already)] : []), ...(r.fieldsNotSaved ? [PASTE_NOTES.values_left_out] : [])];
}

/** Remove company's words for a failed call. */
export function removeError(r: Pick<ApiResponse<{ error?: string }>, "data">): string {
  return r.data?.error === "has_people" ? COMPANY_REMOVE.has_people : COMPANY_REMOVE.failed;
}

/**
 * The address without `?paste=`, keeping the tab and anything else, once the sheet closes. `tab`: on that
 * tab instead, and with `find` on Find investors' own page there (RAISE_BRIEF_ENABLED).
 */
export function withoutPaste(pathname: string, search: string, tab?: string, find = false): string {
  const params = new URLSearchParams(search);
  params.delete("paste");
  if (tab) {
    params.set("tab", tab);
    params.delete("find");
    if (find) params.set("find", "1");
  }
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
