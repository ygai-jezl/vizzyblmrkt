import { z } from "zod";
import { forTenant } from "@/lib/tenant";
import { TenantIsolationError } from "@/lib/tenant/errors";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { WhereClause } from "@/lib/tenant";
import { isRaiseSlidesExportEnabled } from "./flags";
import { kindLabel } from "./outlines";
import { indexDeckAfterSave, removeDeckAfterDelete, type SearchableDeck } from "./search";
import { talkSeconds, wordsOf } from "./text";
import { deckLanguage, isEnglishDeck } from "./language";
import {
  DECK_LANGUAGE,
  RAISE_DOC_LIMITS as L,
  SUMMARY_FIELDS,
  SlideSchema,
  PitchScriptSchema,
  isRaiseDocId,
  newId,
  parseRaiseDoc,
  type DeckAudience,
  type DeckChange,
  type DeckFileExport,
  type DeckStage,
  type DeckVersion,
  type OutlineId,
  type PackLine,
  type PitchScript,
  type RaiseDoc,
  type RaiseDocSummary,
  type Slide,
} from "./types";
import { NOTE_WORDS } from "./words";
import { CLEAN_LOOK } from "./looks";

/**
 * The raise_docs store, through forTenant(ctx).raiseDocs only. Every change is a new version with a
 * note, never an overwrite: a save names the version it was made from and is refused as stale when
 * the deck has moved on. Each deck keeps version 1, the newest 11 and every sent version whole,
 * inside its own document and under 700 KB, and a line for every version in `changes` (at most
 * 200; when a deck is full, the oldest lines of versions no longer kept go first). Lists read a
 * projection and sort in memory, so no composite index is needed.
 */

export type RaiseResult<T> =
  | { ok: true; value: T }
  /** A refusal from the cap table check has its code as `error`: cap_table, cap_unchecked or cap_readers_only (capTableMatch.ts). */
  | { ok: false; status: number; error: string; version?: number; issues?: string[] };

export interface StoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const repoOf = (ctx: TenantContext, deps: StoreDeps) => forTenant(ctx, deps.db).raiseDocs;
const nowOf = (deps: StoreDeps) => (deps.now?.() ?? new Date()).toISOString();
const fail = (status: number, error: string, version?: number): RaiseResult<never> => ({ ok: false, status, error, ...(version !== undefined ? { version } : {}) });

/** The counts a list shows, worked out from the slides. */
export function deckTotals(slides: readonly Slide[], lang?: string): { slideCount: number; words: number; talkSeconds: number } {
  const words = slides.reduce((n, s) => n + wordsOf(s, lang), 0);
  return { slideCount: slides.length, words, talkSeconds: talkSeconds(words) };
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
/** Room a save needs on top of its version and its line in `changes`: the counts and dates. */
const SAVE_ROOM = 1_000;
const AT = "2026-12-07T10:00:00.000Z";
/** A `changes` line as big as one can be (a full typed note), for a writer id as long as `by`. */
const changeLineMax = (by: string) => bytesOf({ n: 999_999, note: "x".repeat(L.note), by, at: AT }) + 1;
/** A context line as big as one can be. */
const SOURCE_LINE_MAX = bytesOf({ id: "P30", text: "x".repeat(L.sourceText), label: "brand_strategy", url: "x".repeat(600), at: AT }) + 1;
/** A saved copy's line as big as one can be. */
const EXPORT_LINE_MAX = bytesOf({ kind: "google_slides", fileId: "x".repeat(128), url: "x".repeat(200), version: 999_999, at: AT, by: "x".repeat(128) }) + 1;
/** How far recording copies may take a deck past its budget before the oldest go: their 20 lines. */
const EXPORTS_ROOM = L.exports * EXPORT_LINE_MAX;

/**
 * The most the deck can be after more saves with `pins` sent: everything but the versions, version
 * 1 and the pinned versions, room for one more version the size of the newest, and room for
 * `changes` to grow to its 200 lines and `sources` to its 30, each as big as a line can be. The
 * copies saved to Google Slides count as they are, plus room for one more only while saving is on
 * (RAISE_SLIDES_EXPORT_ENABLED) and the deck has fewer than 20, so a deck that never saves one
 * keeps its room for versions. While this is within the budget, every later save of the same size
 * fits. Pure but for that switch.
 */
export function bytesAfterNextSave(doc: RaiseDoc, pins: readonly number[]): number {
  const keep = new Set<number>([1, ...pins]);
  const { versions, ...rest } = doc;
  const kept = versions.filter((v) => keep.has(v.n));
  const newest = versions.find((v) => v.n === doc.version);
  const by = doc.changes.reduce((a, c) => (c.by.length > a.length ? c.by : a), "x".repeat(40));
  const changesRoom = Math.max(0, L.changes - doc.changes.length) * changeLineMax(by);
  const sourcesRoom = Math.max(0, L.sources - doc.sources.length) * SOURCE_LINE_MAX;
  const exportsRoom = isRaiseSlidesExportEnabled() && (doc.exports?.length ?? 0) < L.exports ? EXPORT_LINE_MAX : 0;
  return bytesOf({ ...rest, sent: [...pins], versions: kept }) + (newest ? bytesOf(newest) : 0) + changesRoom + sourcesRoom + exportsRoom + SAVE_ROOM;
}

/**
 * While the deck is over its byte budget, the oldest `changes` lines of versions no longer kept go,
 * so a full deck still takes its next save. A kept version's line always stays, so the Versions
 * list can open it. Pure.
 */
export function trimChanges(doc: RaiseDoc): RaiseDoc {
  let over = bytesOf(doc) - L.bytes;
  if (over <= 0) return doc;
  const kept = new Set(doc.versions.map((v) => v.n));
  const changes = [...doc.changes];
  // Newest first, so the oldest are at the end.
  for (let i = changes.length - 1; i >= 0 && over > 0; i -= 1) {
    if (kept.has(changes[i]!.n)) continue;
    over -= bytesOf(changes[i]) + 1;
    changes.splice(i, 1);
  }
  return { ...doc, changes };
}

/**
 * Version 1, the newest 11 and every version someone was sent (`pinned`) kept whole; then, while
 * the deck is over its byte budget, the oldest kept version that is not version 1, not sent and
 * not the newest goes. Dropped versions keep their line in `changes` (trimChanges takes the oldest only when the deck is still over its budget). Pure.
 */
export function trimVersions(versions: readonly DeckVersion[], rest: Record<string, unknown> = {}, pinned: readonly number[] = []): DeckVersion[] {
  const sorted = [...versions].sort((a, b) => a.n - b.n);
  const first = sorted[0];
  if (!first) return [];
  const pin = new Set(pinned);
  const tail = sorted.slice(1);
  const newest = new Set(tail.slice(-(L.versionsKept - 1)).map((v) => v.n));
  let kept = [first, ...tail.filter((v) => newest.has(v.n) || pin.has(v.n))];
  const last = kept.at(-1);
  while (bytesOf({ ...rest, versions: kept }) > L.bytes) {
    const i = kept.findIndex((v, j) => j > 0 && v !== last && !pin.has(v.n));
    if (i < 0) break;
    kept = [...kept.slice(0, i), ...kept.slice(i + 1)];
  }
  return kept;
}

const andList = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const FIELD_WORDS: Array<[keyof Slide, string]> = [
  ["section", "section"],
  ["layout", "layout"],
  ["headline", "headline"],
  ["points", "points"],
  ["compare", "columns"],
  ["people", "people"],
  ["blocks", "numbers"],
  ["notes", "notes"],
  ["needs", "needs"],
];

/** The change note the server writes when nobody typed one: "Changed slide 3 headline and slide 5 notes." Pure. */
export function changeNote(before: { title: string; slides: readonly Slide[] }, after: { title: string; slides: readonly Slide[] }): string {
  const was = new Map(before.slides.map((s, i) => [s.id, { s, i }]));
  const now = new Set(after.slides.map((s) => s.id));
  const changed: string[] = [];
  if (before.title !== after.title) changed.push("the deck name");
  const added: number[] = [];
  for (const [i, s] of after.slides.entries()) {
    const old = was.get(s.id);
    if (!old) {
      added.push(i + 1);
      continue;
    }
    const fields = FIELD_WORDS.filter(([k]) => !same(old.s[k], s[k])).map(([, w]) => w);
    if (fields.length) changed.push(`slide ${i + 1} ${andList(fields)}`);
  }
  const removed = before.slides.flatMap((s, i) => (now.has(s.id) ? [] : [i + 1]));
  const order = (list: readonly Slide[]) => list.filter((s) => was.has(s.id) && now.has(s.id)).map((s) => s.id).join(",");
  const moved = order(before.slides) !== order(after.slides);

  const sentences: string[] = [];
  if (changed.length) sentences.push(`Changed ${andList(changed)}.`);
  if (added.length) sentences.push(`Added ${added.length === 1 ? "slide" : "slides"} ${andList(added.map(String))}.`);
  if (removed.length) sentences.push(`Removed ${removed.length === 1 ? "slide" : "slides"} ${andList(removed.map(String))}.`);
  if (moved) sentences.push("Moved slides.");
  const note = sentences.join(" ") || NOTE_WORDS.unchanged;
  if (note.length <= L.note) return note;
  const touched = new Set([...changed.filter((c) => c.startsWith("slide")), ...added, ...removed]).size;
  return `Changed ${touched} slides.`;
}

/** Whether two versions say the same (Vizzy's originals aside). */
export function sameDeck(a: { title: string; slides: readonly Slide[] }, b: { title: string; slides: readonly Slide[] }): boolean {
  const strip = (slides: readonly Slide[]) => slides.map(({ ai: _ai, ...s }) => s);
  return a.title === b.title && same(strip(a.slides), strip(b.slides));
}

interface NextVersion {
  title: string;
  slides: Slide[];
  note: string;
  by: string;
  at: string;
  /** The deck's context lines, when a revise read new ones (only ever added to, so older slides' ids still hold). */
  sources?: PackLine[];
  /** The look the new version is drawn in (looks.ts); left out, the deck's own (none: Clean, written nowhere). */
  look?: string;
}

/**
 * At most 200 `changes` lines, newest first: every kept version's line, then the newest of the rest.
 * Version 1 and a sent version are kept for good, so their lines never age out of the list. Pure.
 */
export function capChanges(lines: readonly DeckChange[], kept: ReadonlySet<number>): DeckChange[] {
  const room = L.changes - lines.filter((l) => kept.has(l.n)).length;
  let others = 0;
  return lines.filter((l) => kept.has(l.n) || others++ < room);
}

/** The deck with a new version on top: versions trimmed, its line in `changes`, the counts again. Pure. */
export function withVersion(doc: RaiseDoc, v: NextVersion): RaiseDoc {
  const n = doc.version + 1;
  const look = v.look ?? doc.look;
  const version: DeckVersion = { n, note: v.note.slice(0, L.note), by: v.by, at: v.at, title: v.title, slides: v.slides, ...(look ? { look } : {}) };
  const lines: DeckChange[] = [{ n, note: version.note, by: v.by, at: v.at }, ...doc.changes];
  const sources = v.sources ? v.sources.slice(0, L.sources) : doc.sources;
  const next: RaiseDoc = { ...doc, title: v.title, version: n, current: { title: v.title, slides: v.slides }, changes: lines.slice(0, L.changes), sources, ...deckTotals(v.slides, doc.language), ...(look ? { look } : {}), updatedAt: v.at, updatedBy: v.by };
  const { versions: _v, ...rest } = next;
  const versions = trimVersions([...doc.versions, version], rest, doc.sent ?? []);
  return trimChanges({ ...next, versions, changes: capChanges(lines, new Set(versions.map((x) => x.n))) });
}

// ----- Reads -----------------------------------------------------------------------------------

/** Decks only: the store also holds investor updates (src/lib/raise/updates/store.ts), which never count against the 20. */
const DECKS_ONLY: WhereClause[] = [["kind", "==", "deck"]];

const SummaryRow = z.object({
  id: z.string().refine(isRaiseDocId),
  title: z.string(),
  audience: z.enum(["investor", "lender"]),
  stage: z.enum(["pre_seed", "seed", "loan"]),
  status: z.literal("draft"),
  version: z.number().int(),
  slideCount: z.number().int(),
  talkSeconds: z.number().int(),
  updatedAt: z.string(),
  fund: z.object({ name: z.string() }).passthrough().optional().catch(undefined),
  language: z.string().regex(DECK_LANGUAGE).optional().catch(undefined),
});

/** The brand's decks for a list, newest first: a projection, never the versions. */
export async function listRaiseDocs(ctx: TenantContext, deps: StoreDeps = {}): Promise<RaiseDocSummary[]> {
  const rows = await repoOf(ctx, deps).find({ where: DECKS_ONLY, limit: L.decks + 10, select: [...SUMMARY_FIELDS] });
  return rows
    .flatMap((r) => {
      const p = SummaryRow.safeParse(r);
      if (!p.success) return [];
      const d = p.data;
      return [{ id: d.id, title: d.title, audience: d.audience, stage: d.stage, kindLabel: kindLabel(d.audience, d.stage), status: d.status, version: d.version, slideCount: d.slideCount, talkSeconds: d.talkSeconds, updatedAt: d.updatedAt, ...(d.fund ? { fund: d.fund.name } : {}), ...(d.language ? { language: d.language } : {}) }];
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

const SearchRow = z.object({
  id: z.string().refine(isRaiseDocId),
  version: z.number().int().min(1),
  current: z.object({ title: z.string(), slides: z.array(SlideSchema) }),
});

/** The brand's decks for the search sweep: title, current slides and version only. */
export async function listDecksForSearch(ctx: TenantContext, deps: StoreDeps = {}): Promise<SearchableDeck[]> {
  const rows = await repoOf(ctx, deps).find({ where: DECKS_ONLY, limit: L.decks + 10, select: ["title", "current", "version"] });
  return rows.flatMap((r) => {
    const p = SearchRow.safeParse(r);
    return p.success ? [p.data] : [];
  });
}

const LinkRow = z.object({
  id: z.string().refine(isRaiseDocId),
  version: z.number().int().min(1),
  title: z.string().optional().catch(undefined),
  copyOf: z.object({ docId: z.string().refine(isRaiseDocId), n: z.number().int().min(1) }).optional().catch(undefined),
});

/** Each of the brand's decks with its title and the deck and version it was copied from, if any: a projection, never the versions. */
export async function listDeckLinks(ctx: TenantContext, deps: StoreDeps = {}): Promise<Map<string, { version: number; title?: string; copyOf?: { docId: string; n: number } }>> {
  const rows = await repoOf(ctx, deps).find({ where: DECKS_ONLY, limit: L.decks + 10, select: ["version", "title", "copyOf"] });
  const out = new Map<string, { version: number; title?: string; copyOf?: { docId: string; n: number } }>();
  for (const r of rows) {
    const p = LinkRow.safeParse(r);
    if (p.success) out.set(p.data.id, { version: p.data.version, ...(p.data.title ? { title: p.data.title } : {}), ...(p.data.copyOf ? { copyOf: p.data.copyOf } : {}) });
  }
  return out;
}

export async function countRaiseDocs(ctx: TenantContext, deps: StoreDeps = {}): Promise<number> {
  return repoOf(ctx, deps).count(DECKS_ONLY);
}

/** One deck by id, or null when it isn't this brand's or can't be read. */
export async function readRaiseDoc(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<RaiseDoc | null> {
  if (!isRaiseDocId(id)) return null;
  return parseRaiseDoc(await repoOf(ctx, deps).getById(id));
}

// ----- Writes ----------------------------------------------------------------------------------

export interface NewDeck {
  audience: DeckAudience;
  stage: DeckStage;
  title: string;
  slides: Slide[];
  sources: PackLine[];
  outline: OutlineId;
  made?: RaiseDoc["made"];
  /** "vizzy" or the person's user id. */
  by: string;
  note: string;
  /** The look it starts in (RAISE_REASONS_ENABLED: the brand's default); left out, none is stored (Clean). */
  look?: string;
  /** A fund's deck: the deck and version it was made from, and the fund. */
  copyOf?: RaiseDoc["copyOf"];
  fund?: RaiseDoc["fund"];
  /** The deck's language when it isn't English (language.ts), and its words in that language. */
  language?: string;
  languageWords?: RaiseDoc["languageWords"];
}

/** Version 1 of a new deck. Refused at 20 decks. */
export async function createRaiseDoc(ctx: TenantContext, input: NewDeck, deps: StoreDeps = {}): Promise<RaiseResult<RaiseDoc>> {
  const repo = repoOf(ctx, deps);
  if ((await repo.count(DECKS_ONLY)) >= L.decks) return fail(409, "deck_limit");
  const at = nowOf(deps);
  const title = input.title.trim().slice(0, L.title) || "Untitled deck";
  const creator = ctx.userId ?? input.by;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = newId("rd");
    const doc: RaiseDoc = {
      id,
      tenantId: ctx.tenantId,
      kind: "deck",
      audience: input.audience,
      stage: input.stage,
      title,
      status: "draft",
      version: 1,
      current: { title, slides: input.slides },
      versions: [{ n: 1, note: input.note.slice(0, L.note), by: input.by, at, title, slides: input.slides, ...(input.look ? { look: input.look } : {}) }],
      changes: [{ n: 1, note: input.note.slice(0, L.note), by: input.by, at }],
      sources: input.sources.slice(0, L.sources),
      outline: { id: input.outline, version: 1 },
      ...(input.made ? { made: input.made } : {}),
      ...(input.look ? { look: input.look } : {}),
      ...(input.copyOf ? { copyOf: input.copyOf } : {}),
      ...(input.fund ? { fund: input.fund } : {}),
      ...(input.language && !isEnglishDeck(input.language) ? { language: deckLanguage(input.language) } : {}),
      ...(input.language && !isEnglishDeck(input.language) && input.languageWords && Object.keys(input.languageWords).length ? { languageWords: input.languageWords } : {}),
      ...deckTotals(input.slides, input.language),
      createdAt: at,
      createdBy: creator,
      updatedAt: at,
      updatedBy: input.by,
    };
    const parsed = parseRaiseDoc(doc);
    if (!parsed) return fail(400, "invalid_deck");
    try {
      const { id: _i, tenantId: _t, ...data } = parsed;
      await repo.create(id, data);
    } catch (err) {
      if (err instanceof TenantIsolationError) continue;
      throw err;
    }
    indexDeckAfterSave(ctx, parsed);
    return { ok: true, value: parsed };
  }
  return fail(500, "id_collision");
}

export interface VersionInput {
  /** The version the change was made from. */
  baseVersion: number;
  title?: string;
  slides: Slide[];
  /** The person's note, or Vizzy's; without one the server writes it from the difference. */
  note?: string;
  /** "vizzy" or the person's user id. */
  by: string;
  /**
   * Keep each slide's AI original as stored (default): a person's edit never writes it. Vizzy's
   * revise passes false and sets `ai` itself on the slides it wrote.
   */
  keepAi?: boolean;
  /** The deck's context lines after a revise read new ones; left out, they stay as they are. */
  sources?: PackLine[];
  /** A new look (RAISE_REASONS_ENABLED): with the same slides, a change of look alone is a new version. */
  look?: string;
}

export interface Saved {
  doc: RaiseDoc;
  /** False when nothing changed: no new version was made. */
  saved: boolean;
}

/** Save a new version on top of `baseVersion`, in one transaction. Stale is a 409 with the stored version. */
export async function saveRaiseVersion(ctx: TenantContext, id: string, input: VersionInput, deps: StoreDeps = {}): Promise<RaiseResult<Saved>> {
  if (!isRaiseDocId(id)) return fail(404, "not_found");
  // Set inside the transaction (which may run more than once), read after it.
  let outcome = fail(404, "not_found") as RaiseResult<Saved>;
  const at = nowOf(deps);
  const written = await repoOf(ctx, deps).claim(id, (raw) => {
    const doc = parseRaiseDoc(raw);
    if (!doc) {
      outcome = fail(500, "unreadable");
      return null;
    }
    if (doc.version !== input.baseVersion) {
      outcome = fail(409, "stale_version", doc.version);
      return null;
    }
    const stored = new Map(doc.current.slides.map((s) => [s.id, s.ai]));
    const slides = input.keepAi === false ? input.slides : input.slides.map(({ ai: _ai, ...s }) => (stored.get(s.id) ? { ...s, ai: stored.get(s.id)! } : s));
    const title = (input.title ?? doc.title).trim().slice(0, L.title) || doc.title;
    const look = input.look ?? doc.look;
    if (sameDeck(doc.current, { title, slides }) && look === doc.look) {
      outcome = { ok: true, value: { doc, saved: false } };
      return null;
    }
    const note = input.note?.trim() || changeNote(doc.current, { title, slides });
    const next = withVersion(doc, { title, slides, note, by: input.by, at, ...(input.sources ? { sources: input.sources } : {}), ...(look ? { look } : {}) });
    if (!parseRaiseDoc(next)) {
      outcome = fail(400, "invalid_deck");
      return null;
    }
    // Trimming never drops version 1, the newest or a sent version, so a deck whose sent versions
    // fill it can't take another: refused rather than written past the budget (Firestore's 1 MiB).
    if (bytesOf(next) > L.bytes) {
      outcome = fail(409, "deck_full");
      return null;
    }
    outcome = { ok: true, value: { doc: next, saved: true } };
    const { id: _i, tenantId: _t, createdAt: _c, ...patch } = next;
    return patch;
  });
  if (written && outcome.ok) indexDeckAfterSave(ctx, outcome.value.doc);
  return outcome;
}

/** Put a kept version back as a new version, note "Put back version n." */
export async function restoreRaiseVersion(ctx: TenantContext, id: string, input: { n: number; baseVersion: number; by: string }, deps: StoreDeps = {}): Promise<RaiseResult<Saved>> {
  const doc = await readRaiseDoc(ctx, id, deps);
  if (!doc) return fail(404, "not_found");
  const kept = doc.versions.find((v) => v.n === input.n);
  if (!kept) return fail(404, "version_not_kept");
  // Its own look; one kept from before looks is Clean, written only on a deck that stores one.
  const look = kept.look ?? (doc.look ? CLEAN_LOOK : undefined);
  return saveRaiseVersion(ctx, id, { baseVersion: input.baseVersion, title: kept.title, slides: kept.slides, note: NOTE_WORDS.putBack(input.n), by: input.by, keepAi: false, ...(look ? { look } : {}) }, deps);
}

/** Delete the deck and every version (they live in its document), and take it out of search. The erase path. */
export async function deleteRaiseDoc(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<boolean> {
  if (!isRaiseDocId(id)) return false;
  const repo = repoOf(ctx, deps);
  if (!(await repo.getById(id))) return false;
  await repo.delete(id);
  removeDeckAfterDelete(ctx, id);
  return true;
}

/**
 * A fund's deck (RAISE_REASONS_ENABLED, decision 1): a copy of a deck's newest version as a deck of
 * its own, linked to it (`copyOf`), named for the fund and drawn in the given look (the brand's
 * default). It has its own versions, counts toward the 20 decks, and Vizzy tunes it with a revise.
 */
export async function copyRaiseDoc(
  ctx: TenantContext,
  sourceId: string,
  input: { fund: string; companyId?: string; look: string; by: string },
  deps: StoreDeps = {},
): Promise<RaiseResult<RaiseDoc>> {
  const source = await readRaiseDoc(ctx, sourceId, deps);
  if (!source) return fail(404, "not_found");
  const fund = input.fund.trim().slice(0, L.fundName);
  if (!fund) return fail(400, "invalid_input");
  // A deck in another language keeps its own title: "for <fund>" is English, and the fund is kept on the copy.
  const title = isEnglishDeck(source.language) ? NOTE_WORDS.fundTitle(source.title, fund).slice(0, L.title) : source.title;
  return createRaiseDoc(
    ctx,
    {
      audience: source.audience,
      stage: source.stage,
      title,
      slides: source.current.slides,
      sources: source.sources,
      outline: source.outline.id,
      by: input.by,
      note: NOTE_WORDS.madeForFund(source.title, source.version, fund),
      look: input.look,
      copyOf: { docId: source.id, n: source.version },
      fund: { name: fund, ...(input.companyId ? { companyId: input.companyId.slice(0, 128) } : {}) },
      ...(source.language ? { language: source.language } : {}),
      ...(source.languageWords ? { languageWords: source.languageWords } : {}),
    },
    deps,
  );
}

/**
 * Mark version `n` as sent (I sent it, decision 8): it is never trimmed after this, so Deck sent
 * always opens what they saw. Refused when that version isn't kept, or the deck has its most sent:
 * L.sent versions, or so many that version 1, the sent versions and one more version would pass
 * the byte budget (the next save would have no room). Then a fresh copy takes the next sends.
 */
export async function markVersionSent(ctx: TenantContext, id: string, n: number, deps: StoreDeps = {}): Promise<RaiseResult<RaiseDoc>> {
  if (!isRaiseDocId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as RaiseResult<RaiseDoc>;
  await repoOf(ctx, deps).claim(id, (raw) => {
    const doc = parseRaiseDoc(raw);
    if (!doc) {
      outcome = fail(raw ? 500 : 404, raw ? "unreadable" : "not_found");
      return null;
    }
    if (!doc.versions.some((v) => v.n === n)) {
      outcome = fail(404, "version_not_kept");
      return null;
    }
    const sent = doc.sent ?? [];
    if (sent.includes(n)) {
      outcome = { ok: true, value: doc };
      return null;
    }
    if (sent.length >= L.sent || bytesAfterNextSave(doc, [...sent, n]) > L.bytes) {
      outcome = fail(409, "sent_full");
      return null;
    }
    const next = { ...doc, sent: [...sent, n].sort((a, b) => a - b) };
    outcome = { ok: true, value: next };
    return { sent: next.sent };
  });
  return outcome;
}

/**
 * Keep a copy saved as Google Slides on the deck (Save to Google Slides): newest first, the last 20.
 * The line stays when its version is trimmed and when later versions are saved, and is never carried
 * to a fund's deck. A line is small, so it is written up to the budget plus the room bytesAfterNextSave
 * keeps for 20 of them; past that the oldest copies' lines go first. The files stay in Drive either way.
 */
export async function recordDeckExport(ctx: TenantContext, id: string, entry: DeckFileExport, deps: StoreDeps = {}): Promise<RaiseResult<RaiseDoc>> {
  if (!isRaiseDocId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as RaiseResult<RaiseDoc>;
  await repoOf(ctx, deps).claim(id, (raw) => {
    const doc = parseRaiseDoc(raw);
    if (!doc) {
      outcome = fail(raw ? 500 : 404, raw ? "unreadable" : "not_found");
      return null;
    }
    let exports = [entry, ...(doc.exports ?? []).filter((e) => e.fileId !== entry.fileId)].slice(0, L.exports);
    while (exports.length > 1 && bytesOf({ ...doc, exports }) > L.bytes + EXPORTS_ROOM) exports = exports.slice(0, -1);
    const next = { ...doc, exports };
    if (!parseRaiseDoc(next)) {
      outcome = fail(400, "invalid_export");
      return null;
    }
    outcome = { ok: true, value: next };
    return { exports };
  });
  return outcome;
}

/**
 * Keep a pitch script on its deck (RAISE_SCRIPTS_ENABLED), in one transaction: it takes the place of
 * the deck's script of the same length. A script is no change to the deck: its version, versions,
 * changes and Changed date stay as they are. Refused past the deck's byte budget (deck_full).
 */
export async function saveScript(ctx: TenantContext, id: string, script: PitchScript, deps: StoreDeps = {}): Promise<RaiseResult<RaiseDoc>> {
  if (!isRaiseDocId(id)) return fail(404, "not_found");
  const checked = PitchScriptSchema.safeParse(script);
  if (!checked.success) return fail(400, "invalid_script");
  let outcome = fail(404, "not_found") as RaiseResult<RaiseDoc>;
  await repoOf(ctx, deps).claim(id, (raw) => {
    const doc = parseRaiseDoc(raw);
    if (!doc) {
      outcome = fail(raw ? 500 : 404, raw ? "unreadable" : "not_found");
      return null;
    }
    const scripts = [...(doc.scripts ?? []).filter((s) => s.minutes !== checked.data.minutes), checked.data].sort((a, b) => a.minutes - b.minutes);
    const next = { ...doc, scripts };
    // Room for the deck's next save too, as marking a version sent keeps, so a script never stops one.
    if (bytesOf(next) > L.bytes || bytesAfterNextSave(next, next.sent ?? []) > L.bytes) {
      outcome = fail(409, "deck_full");
      return null;
    }
    outcome = { ok: true, value: next };
    return { scripts };
  });
  return outcome;
}

export interface DeckExport {
  exportedAt: string;
  deck: Pick<RaiseDoc, "id" | "title" | "audience" | "stage" | "version" | "current" | "versions" | "changes" | "sources" | "look" | "sent" | "copyOf" | "fund" | "exports" | "scripts">;
}

/** The deck, its kept versions, the links of its saved copies and its pitch scripts as data, for Download data. The export path. */
export async function exportRaiseDoc(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<DeckExport | null> {
  const doc = await readRaiseDoc(ctx, id, deps);
  if (!doc) return null;
  const { title, audience, stage, version, current, versions, changes, sources, look, sent, copyOf, fund, exports, scripts } = doc;
  const extra = { ...(look ? { look } : {}), ...(sent ? { sent } : {}), ...(copyOf ? { copyOf } : {}), ...(fund ? { fund } : {}), ...(exports?.length ? { exports } : {}), ...(scripts?.length ? { scripts } : {}) };
  return { exportedAt: nowOf(deps), deck: { id: doc.id, title, audience, stage, version, current, versions, changes, sources, ...extra } };
}
