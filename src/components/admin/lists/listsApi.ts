import type { FieldValue, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import type { ListDefinition, ListStage, ListTemplateKey } from "@/lib/types/list";
import type { StageRole } from "@/lib/lists/stages";
import { listErrorText } from "@/lib/lists/words";
import { api } from "../connect/api";

/** The lists routes' answers and calls (LISTS_ENABLED). Words: src/lib/lists/words.ts. */

export type Team = Array<{ id: string; name: string }>;

export interface StageCount {
  id: string;
  label: string;
  role: StageRole;
  count: number;
  stale: number | null;
}

export interface IndexList {
  id: string;
  name: string;
  object: RecordFieldObject;
  description: string | null;
  version: number;
  total: number;
  stages: StageCount[];
  archivedStages: number;
  stale: number;
}

export interface IndexAnswer {
  lists: IndexList[];
  archived: Array<{ id: string; name: string; object: RecordFieldObject; version: number }>;
  canChange: boolean;
  room: { ok: true; used: number | null; limit: number | null } | { ok: false; used: number; limit: number; plan: string | null; message: string } | null;
}

export interface EntryRow {
  entryId: string;
  recordId: string;
  name: string | null;
  sub: string | null;
  gone: boolean;
  stage: string;
  stageAt: string;
  addedAt: string;
  how: string;
  values: Record<string, FieldValue>;
}

export interface ListAnswer {
  list: ListDefinition;
  counts: { total: number; stages: StageCount[]; archivedStages: number; stale: number };
  team: Team;
  canChange: boolean;
  /** Vizzy's open add cards for this list (admins, LISTS_VIZZY_ENABLED): counts and the stage only. */
  waiting?: WaitingAdd[];
}

export interface WaitingAdd {
  id: string;
  count: number;
  stage: string;
}

export interface BoardColumnAnswer {
  id: string;
  label: string;
  role: StageRole | "archived";
  count: number;
  stale: number | null;
  rows: EntryRow[];
  next: string | null;
}

export interface BoardAnswer {
  list: ListDefinition;
  columns: BoardColumnAnswer[];
  total: number;
  stale: number;
  canMove: boolean;
  today: string;
}

export interface TableAnswer {
  rows: EntryRow[];
  next: string | null;
  sorted: boolean;
  found?: number;
}

/** A move Vizzy suggested for the person in view (LISTS_VIZZY_ENABLED). */
export interface MoveSuggestion {
  id: string;
  rev: number;
  state: string;
  listId: string;
  entryId: string;
  list: string;
  from: string;
  to: string;
}

/** A list Vizzy filled in, as the form opens it. */
export interface ListDraft {
  id: string;
  listId: string | null;
  name: string | null;
  object: RecordFieldObject | null;
  description: string | null;
  stages: ListStage[] | null;
  fields: RecordField[] | null;
}

/** An add card Vizzy put in Review. */
export interface AddCard {
  id: string;
  rev: number;
  listId: string;
  list: string;
  stage: string;
  object: RecordFieldObject;
  count: number;
  from: string | null;
}

export interface RecordListsAnswer {
  suggestions?: MoveSuggestion[];
  entries: Array<{
    entryId: string;
    list: { id: string; name: string; version: number; stages: ListStage[]; fields: RecordField[] };
    stage: string;
    stageAt: string;
    addedAt: string;
    values: Record<string, FieldValue>;
    /** The list is archived: shown marked, read only, with no moves. */
    archived?: boolean;
  }>;
  lists: Array<{ id: string; name: string; stages: ListStage[] }>;
  team: Team;
  canChange: boolean;
}

export interface Candidate {
  recordId: string;
  name: string | null;
  sub: string | null;
  alreadyIn: boolean;
}

export type ListSource =
  | { kind: "view"; viewId: string }
  | { kind: "group"; tag: string }
  | { kind: "idea"; campaignId: string }
  | { kind: "list_stage"; listId: string; stage: string };

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const at = (listId: string) => `/api/admin/lists/${encodeURIComponent(listId)}`;

export const loadIndex = () => api<IndexAnswer>("/api/admin/lists");
export const createList = (body: { template: ListTemplateKey; name?: string; description?: string | null; object?: RecordFieldObject; stages?: unknown[]; fields?: unknown[]; draftId?: string }) =>
  api<{ list: ListDefinition; message: string; addCard?: string; notice?: string; error?: string }>("/api/admin/lists", json("POST", body));
export const loadList = (listId: string) => api<ListAnswer>(at(listId));
export const saveList = (listId: string, body: Record<string, unknown>) => api<{ list: ListDefinition; message: string; error?: string }>(at(listId), json("PATCH", body));
export const loadBoard = (listId: string) => api<BoardAnswer>(`${at(listId)}/board`);
export const loadColumn = (listId: string, stage: string, cursor: string) =>
  api<{ rows: EntryRow[]; next: string | null }>(`${at(listId)}/board?stage=${encodeURIComponent(stage)}&cursor=${encodeURIComponent(cursor)}`);
export function loadTable(listId: string, q: Record<string, string | null | undefined>) {
  const params = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]));
  return api<TableAnswer>(`${at(listId)}/entries${params.size ? `?${params}` : ""}`);
}
export const addEntries = (listId: string, body: { recordIds?: string[]; source?: ListSource; stage?: string | null }) =>
  api<{ added: number; already: number; missing: number; capped: boolean; error?: string }>(`${at(listId)}/entries`, json("POST", body));
export const findCandidates = (listId: string, q: string) => api<{ candidates: Candidate[] }>(`${at(listId)}/find?q=${encodeURIComponent(q)}`);
export const moveEntry = (listId: string, entryId: string, stage: string, expect: string | null) =>
  api<{ entry: EntryRow; error?: string }>(`${at(listId)}/entries/${entryId}`, json("PATCH", { stage, expect }));
export const setEntryValues = (listId: string, entryId: string, values: Record<string, unknown>) =>
  api<{ entry: EntryRow; error?: string }>(`${at(listId)}/entries/${entryId}`, json("PATCH", { values }));
export const removeEntry = (listId: string, entryId: string) => api<{ removed: boolean; undo: string | null; error?: string }>(`${at(listId)}/entries/${entryId}`, { method: "DELETE" });
export const undoRemoval = (listId: string, entryId: string, undo: string) => api<{ entry: EntryRow; error?: string }>(`${at(listId)}/entries/${entryId}`, json("POST", { undo }));
export const loadRecordLists = (object: RecordFieldObject, recordId: string) =>
  api<RecordListsAnswer>(object === "person" ? `/api/admin/audience/everyone/${encodeURIComponent(recordId)}/lists` : `/api/admin/crm/companies/${encodeURIComponent(recordId)}/lists`);

/** A refusal's words, from its code. */
export function errorWords(data: unknown): string {
  const d = data as { error?: unknown; message?: unknown } | null;
  if (d && typeof d.message === "string" && d.error === "lists_limit") return d.message;
  return listErrorText(d?.error);
}

/** The list page's address, on the board or the table. */
export const listHref = (listId: string, view?: "board" | "settings") => `/admin/crm/lists/${encodeURIComponent(listId)}${view ? `?view=${view}` : ""}`;

/** The list page with one of Vizzy's add cards open as its Add box (the same address as addCardHref). */
export const addHref = (listId: string, cardId: string) => `/admin/crm/lists/${encodeURIComponent(listId)}?add=${encodeURIComponent(cardId)}`;

export const loadDraft = (id: string) => api<{ draft: ListDraft; error?: string }>(`/api/admin/lists/drafts/${encodeURIComponent(id)}`);
export const dismissDraft = (id: string) => api<{ dismissed?: boolean; error?: string }>(`/api/admin/lists/drafts/${encodeURIComponent(id)}`, { method: "DELETE" });
export const loadCard = (id: string) => api<{ card: AddCard; error?: string }>(`/api/admin/lists/cards/${encodeURIComponent(id)}`);
export const decideCard = (id: string, action: "add" | "dismiss", rev: number) =>
  api<{ added?: number; already?: number; dismissed?: boolean; error?: string }>(`/api/admin/lists/cards/${encodeURIComponent(id)}`, json("POST", { action, rev }));
export const decideSuggestion = (id: string, decision: "confirm" | "dismiss" | "undo", rev: number) =>
  api<{ ok?: boolean; error?: string }>(`/api/admin/lists/suggestions/${encodeURIComponent(id)}`, json("POST", { decision, rev }));
