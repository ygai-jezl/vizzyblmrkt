import { randomUUID } from "node:crypto";
import { noteIdOfQuestionRef, noteQuestionRef, noteSearchSources } from "@/lib/search/family";
import { embedForFamily, indexFamily, nearestFamily, removeFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  BRAND_NOTE_LIMITS,
  type BrandNote,
  type BrandNoteInput,
  type BrandNotePatch,
  type BrandNoteSource,
  type BrandNoteStatus,
  type NoteArticle,
  NotesRestSchema,
  type NoteUse,
  type NotesRestRules,
} from "@/lib/types/brandNote";
import { LOOP_RULES } from "@/lib/loops/registry";
import { isNotesRemovedRestOn } from "./flags";
import { suggestKind } from "./prompts";
import { noteRest, usesOf } from "./rest";

/**
 * What we've seen (BRAND_NOTES_ENABLED): the brand's own first-hand notes. Each note is one
 * document in `brand_notes`; its meaning is kept in brand search (kind `note`, beside the brand
 * map's subjects, ADR-0025), so an article can find the notes close to its question among
 * hundreds. Best effort: a note brand search doesn't hold is still listed and can still be matched
 * by the subject it is linked to.
 *
 * Open questions (BRAND_NOTES_QUESTIONS_ENABLED): a question an article asked its team is a note
 * of its own (source `question`, status `asked`, no text), linked to every article that asked it.
 * Its question is kept apart (kind `question`, ref `note_{id}`) so another article can find and
 * reuse it. Answered, it becomes a kept note like any other, kept with its question.
 *
 * Brand search only (ADR-0040), while SEARCH_FAMILY_INDEX_ENABLED is on (noteSearchSources). A note
 * that may name a customer is never there (decision 40), so it is found only through its subject
 * link. Removing a note, or ticking that it names a customer, takes its entries out at once, forced,
 * whatever any switch says. Without the family in brand search (a copy without the search add-on),
 * notes reach an article only through their subject link, and a question about to be asked is
 * checked against those already asked by close wording (decision 43, uniqueQuestions in seen.ts).
 */

export interface NotesDeps extends FamilyDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

export { summariseNotes, type NotesSummary } from "./summary";

export type NotesResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

const notesOf = (ctx: TenantContext, deps: NotesDeps) => forTenant(ctx, deps.db).brandNotes;
const nowIso = (deps: NotesDeps) => (deps.now ?? (() => new Date()))().toISOString();

/** A brand's notes, newest first (every one, up to the backstop). */
export async function listNotes(ctx: TenantContext, deps: NotesDeps = {}): Promise<BrandNote[]> {
  return notesOf(ctx, deps).find({ orderBy: [["createdAt", "desc"]], limit: BRAND_NOTE_LIMITS.MAX_NOTES });
}

export async function getNote(ctx: TenantContext, id: string, deps: NotesDeps = {}): Promise<BrandNote | null> {
  if (!/^bn_[a-z0-9]{8,40}$/.test(id)) return null;
  return notesOf(ctx, deps).getById(id);
}

export interface NoteOrigin {
  source: BrandNoteSource;
  sourceRef?: string | null;
  status?: BrandNoteStatus;
  createdBy?: string | null;
}

/** A vector for the note readers, made by noteVectors the way brand search's readers compare it. */
export type NoteVector = number[];

/**
 * Vectors the note readers can be given: `query` for an article's question asked of notes and
 * questions, `question` for a question about to be asked, compared with those already asked as a
 * document titled with the question itself, as brand search's indexer titles them. A slot is null
 * when that text couldn't be embedded, and every slot is null without the family in brand search
 * (decision 43): there is nothing to compare them with.
 */
export async function noteVectors(ctx: TenantContext, texts: string[], as: "query" | "question", deps: NotesDeps = {}): Promise<Array<NoteVector | null>> {
  if (!texts.length) return [];
  if (!isSearchFamilyIndexEnabled()) return texts.map(() => null);
  return (await embedForFamily(ctx, texts, as === "query" ? { query: true } : { title: (t) => t }, deps)).map((v) => (v?.length ? v : null));
}

/** A note's entries in brand search follow it (SEARCH_FAMILY_INDEX_ENABLED): what it should have is written, the rest taken out. */
async function indexNote(ctx: TenantContext, note: BrandNote, deps: NotesDeps): Promise<void> {
  if (!isSearchFamilyIndexEnabled()) return;
  const sources = noteSearchSources(note);
  await indexFamily(ctx, sources, deps);
  const kinds = new Set(sources.map((src) => src.kind));
  if (!kinds.has("note")) await removeFamily(ctx, "note", [note.id], deps);
  if (!kinds.has("question") && note.source === "question") await removeFamily(ctx, "question", [noteQuestionRef(note.id)], deps);
}

/** Both of a note's entries out of brand search at once, forced, whatever any switch says. */
async function unindexNote(ctx: TenantContext, id: string, deps: NotesDeps): Promise<void> {
  await removeFamily(ctx, "note", [id], deps);
  await removeFamily(ctx, "question", [noteQuestionRef(id)], deps);
}

export async function createNote(ctx: TenantContext, input: BrandNoteInput, origin: NoteOrigin, deps: NotesDeps = {}): Promise<NotesResult<BrandNote>> {
  const notes = notesOf(ctx, deps);
  if ((await notes.count()) >= BRAND_NOTE_LIMITS.MAX_NOTES) return { ok: false, status: 409, error: "too_many_notes" };
  const at = nowIso(deps);
  const id = `bn_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const note = await notes.create(id, {
    text: input.text.trim(),
    kind: input.kind,
    subjectIds: [...new Set(input.subjectIds)],
    canName: input.canName,
    source: origin.source,
    sourceRef: origin.sourceRef ?? null,
    status: origin.status ?? "kept",
    usedBy: [],
    createdBy: origin.createdBy ?? ctx.userId ?? null,
    createdAt: at,
    updatedAt: at,
  });
  await indexNote(ctx, note, deps);
  return { ok: true, value: note };
}

export async function updateNote(ctx: TenantContext, id: string, patch: BrandNotePatch, deps: NotesDeps = {}): Promise<NotesResult<BrandNote>> {
  const current = await getNote(ctx, id, deps);
  if (!current) return { ok: false, status: 404, error: "not_found" };
  // An open question is kept by answering it, never empty.
  const open = current.status === "asked";
  if (open && patch.text === undefined && patch.status !== undefined) return { ok: false, status: 409, error: "unanswered_question" };
  const answering = open && patch.text !== undefined;
  const at = nowIso(deps);
  const updated = await notesOf(ctx, deps).claim(id, () => ({
    ...(patch.text !== undefined ? { text: patch.text.trim() } : {}),
    ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
    ...(patch.subjectIds !== undefined ? { subjectIds: [...new Set(patch.subjectIds)] } : {}),
    ...(patch.canName !== undefined ? { canName: patch.canName } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(answering ? { status: "kept" as const, answeredBy: ctx.userId ?? null, answeredAt: at } : {}),
    updatedAt: at,
  }));
  if (!updated) return { ok: false, status: 404, error: "not_found" };
  // Brand search: a note ticked as naming a customer leaves it at once (decision 40); otherwise its meaning, or whether articles may use it, follows.
  if (updated.canName) {
    if (patch.canName === true) await unindexNote(ctx, id, deps);
  } else if (patch.text !== undefined || patch.status !== undefined || patch.canName !== undefined) await indexNote(ctx, updated, deps);
  return { ok: true, value: updated };
}

export async function removeNote(ctx: TenantContext, id: string, deps: NotesDeps = {}): Promise<NotesResult<null>> {
  if (!(await getNote(ctx, id, deps))) return { ok: false, status: 404, error: "not_found" };
  await notesOf(ctx, deps).delete(id);
  await unindexNote(ctx, id, deps);
  return { ok: true, value: null };
}

/** When a brand's notes rest: its own setting, as stored, and with NOTES_REMOVED_REST_ENABLED on, once taken out of LOOP_RULES.noteTakenOut articles too. */
export const notesRestRules = (stored?: unknown): NotesRestRules => ({
  ...NotesRestSchema.parse(stored ?? {}),
  ...(isNotesRemovedRestOn() ? { takenOut: LOOP_RULES.noteTakenOut } : {}),
});

/** The brand's rest rules (BRAND_NOTES_REST_ENABLED): the default setting when it has none, or it can't be read. */
export async function readNotesRest(ctx: TenantContext, deps: NotesDeps = {}): Promise<NotesRestRules> {
  const tenant = await getTenantById(ctx.tenantId, deps.db).catch(() => null);
  return notesRestRules(tenant?.brandNotesRest);
}

/** A note's uses with one for an article put in its place: one per article, newest last, capped. */
function withUse(n: Pick<BrandNote, "uses">, use: NoteUse | null, ref: string): NoteUse[] {
  return [...usesOf(n).filter((u) => u.ref !== ref), ...(use ? [use] : [])].slice(-BRAND_NOTE_LIMITS.MAX_USES);
}

/**
 * Record that an article used these notes (`<workspaceId>/<planId>`), each once, capped. With
 * `dated` (BRAND_NOTES_REST_ENABLED) the use is dated too: the time it was first written with the
 * note, which a later check of the same article never moves; a draft's hold becomes that use.
 */
export async function markNotesUsed(
  ctx: TenantContext,
  ids: string[],
  article: string,
  deps: NotesDeps = {},
  dated?: { title: string },
): Promise<void> {
  const notes = notesOf(ctx, deps);
  const at = nowIso(deps);
  await Promise.all(
    [...new Set(ids)].map((id) =>
      notes
        .claim(id, (n) => {
          const used = Array.isArray(n.usedBy) ? n.usedBy : [];
          const mine = dated ? usesOf(n).find((u) => u.ref === article) : undefined;
          if (used.includes(article) && (!dated || mine?.written)) return null;
          return {
            ...(used.includes(article) ? {} : { usedBy: [...used, article].slice(-BRAND_NOTE_LIMITS.MAX_USED_BY) }),
            ...(dated ? { uses: withUse(n, { ref: article, title: oneLine(dated.title).slice(0, BRAND_NOTE_LIMITS.MAX_ARTICLE_TITLE), at, written: true }, article) } : {}),
          };
        })
        .catch(() => null),
    ),
  );
}

/**
 * A draft takes these notes (BRAND_NOTES_REST_ENABLED): each kept note gets a hold for the
 * article, dated now, unless it rests for that article (written recently, used up, taken out of
 * others, or another draft took it first) and a person didn't choose it (`force`). One the article was already
 * written with keeps its written use. Each claim reads the note fresh, so of two drafts taking the
 * same note at once only one holds it. The ids the article holds, in the order asked.
 */
export async function holdNotes(
  ctx: TenantContext,
  ids: string[],
  article: NoteArticle,
  opts: { rest?: Partial<NotesRestRules> | null; force?: boolean } = {},
  deps: NotesDeps = {},
): Promise<string[]> {
  const notes = notesOf(ctx, deps);
  const now = (deps.now ?? (() => new Date()))();
  const { ref, title } = asArticle(article);
  const held = await Promise.all(
    [...new Set(ids)].map(async (id) => {
      let ok = false;
      await notes
        .claim(id, (n) => {
          ok = false;
          if (n.status !== "kept") return null;
          if (usesOf(n).find((u) => u.ref === ref)?.written) {
            ok = true;
            return null;
          }
          if (!opts.force && noteRest(n, opts.rest, now, ref).reason) return null;
          ok = true;
          return { uses: withUse(n, { ref, title, at: now.toISOString(), written: false }, ref) };
        })
        .catch(() => null);
      return ok ? id : null;
    }),
  );
  return held.filter((id): id is string => id !== null);
}

/** An article's draft lets these notes go (BRAND_NOTES_REST_ENABLED): only its holds, never a use it was written with. */
export async function releaseHolds(ctx: TenantContext, ids: string[], ref: string, deps: NotesDeps = {}): Promise<void> {
  const notes = notesOf(ctx, deps);
  await Promise.all(
    [...new Set(ids)].map((id) =>
      notes
        .claim(id, (n) => {
          const mine = usesOf(n).find((u) => u.ref === ref);
          return mine && !mine.written ? { uses: withUse(n, null, ref) } : null;
        })
        .catch(() => null),
    ),
  );
}

/**
 * A person took these notes out of an article, or put them back (PICKS_KEPT_ENABLED, Work task 54):
 * each note keeps the articles it was taken out of, once each, with when it first was. One put back
 * lets that article go. With NOTES_REMOVED_REST_ENABLED on, enough of them make the note rest (./rest.ts).
 */
export async function keepTakenOut(ctx: TenantContext, change: { out: readonly string[]; back: readonly string[] }, ref: string, deps: NotesDeps = {}): Promise<void> {
  const notes = notesOf(ctx, deps);
  const at = nowIso(deps);
  const listOf = (n: BrandNote) => (Array.isArray(n.takenOutOf) ? n.takenOutOf : []);
  const out = new Set(change.out);
  await Promise.all([
    ...[...out].map((id) =>
      notes
        .claim(id, (n) => (listOf(n).some((t) => t.ref === ref) ? null : { takenOutOf: [...listOf(n), { ref, at }].slice(-BRAND_NOTE_LIMITS.MAX_TAKEN_OUT) }))
        .catch(() => null),
    ),
    ...[...new Set(change.back)]
      .filter((id) => !out.has(id))
      .map((id) => notes.claim(id, (n) => (listOf(n).some((t) => t.ref === ref) ? { takenOutOf: listOf(n).filter((t) => t.ref !== ref) } : null)).catch(() => null)),
  ]);
}

/** Kept notes linked to any of these brand map subjects. */
export async function notesForSubjects(ctx: TenantContext, subjectIds: string[], deps: NotesDeps = {}): Promise<BrandNote[]> {
  const ids = [...new Set(subjectIds.filter(Boolean))].slice(0, 30);
  if (!ids.length) return [];
  const found = await notesOf(ctx, deps).find({ where: [["subjectIds", "array-contains-any", ids]], limit: 50 });
  return found.filter((n) => n.status === "kept");
}

/**
 * The kept notes nearest some text in meaning in brand search (or a query vector already made from
 * it by noteVectors, null when that failed), most similar first; [] when meaning can't be had or
 * without the family in brand search (decision 43). A note that may name a customer is never among
 * them (decision 40).
 */
export async function nearestNotes(
  ctx: TenantContext,
  text: string,
  opts: { limit: number; minSim?: number; vector?: NoteVector | null },
  deps: NotesDeps = {},
): Promise<Array<{ note: BrandNote; sim: number }>> {
  if (!isSearchFamilyIndexEnabled()) return [];
  const vector = opts.vector !== undefined ? opts.vector : (await noteVectors(ctx, [text], "query", deps))[0];
  if (!vector) return [];
  const near = await nearestFamily(ctx, ["note"], vector, { statuses: ["kept"], limit: opts.limit, minScore: opts.minSim }, deps).catch(() => []);
  const notes = await Promise.all(near.map(async (h) => ({ note: await getNote(ctx, h.ref, deps), sim: h.score })));
  return notes.filter((n): n is { note: BrandNote; sim: number } => n.note !== null && n.note.status === "kept" && !n.note.canName);
}

/** Questions aren't saved when the brand is this close to its backstop: room stays for real notes. */
export const QUESTION_HEADROOM = 200;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const asArticle = (a: NoteArticle): NoteArticle => ({
  ref: a.ref.slice(0, 200),
  title: oneLine(a.title).slice(0, BRAND_NOTE_LIMITS.MAX_ARTICLE_TITLE),
});

/**
 * The title a question is embedded under when questions are compared with each other in memory
 * (Next up's repeats, the content strategy's grouping), so they compare like for like.
 */
export const QUESTION_TITLE = "A question for the team";

/**
 * Keep an article's questions for its team as open questions, linked to it. [] when the brand is
 * near its backstop: the article still shows them, they just aren't kept. When some can't be
 * saved, those that were are returned and written to brand search (a warning counts the rest);
 * when none can be, it throws.
 */
export async function askQuestions(ctx: TenantContext, args: { questions: string[]; article: NoteArticle }, deps: NotesDeps = {}): Promise<BrandNote[]> {
  const notes = notesOf(ctx, deps);
  const clean = (q: string) => oneLine(q).slice(0, BRAND_NOTE_LIMITS.MAX_QUESTION);
  const questions = [...new Set(args.questions.map(clean).filter(Boolean))];
  if (!questions.length) return [];
  if ((await notes.count()) + questions.length > BRAND_NOTE_LIMITS.MAX_NOTES - QUESTION_HEADROOM) return [];
  const at = nowIso(deps);
  const settled = await Promise.allSettled(
    questions.map((question) =>
      notes.create(`bn_${randomUUID().replace(/-/g, "").slice(0, 24)}`, {
        text: "",
        kind: suggestKind(question),
        subjectIds: [],
        canName: false,
        source: "question",
        sourceRef: null,
        status: "asked",
        usedBy: [],
        question,
        askedFor: [asArticle(args.article)],
        answeredBy: null,
        answeredAt: null,
        createdBy: ctx.userId ?? null,
        createdAt: at,
        updatedAt: at,
      }),
    ),
  );
  const made = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const lost = settled.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (lost.length) {
    if (!made.length) throw lost[0]!.reason;
    console.warn(`[notes] ${lost.length} of ${settled.length} questions not saved for ${ctx.tenantId}; the ${made.length} saved are kept`);
  }
  // Those saved go to brand search, whatever happened to the rest.
  if (isSearchFamilyIndexEnabled()) await indexFamily(ctx, made.flatMap((n) => noteSearchSources(n)), deps);
  return made;
}

/** Link an open question to one more article that asked it (once each, capped). */
export async function addAskedFor(ctx: TenantContext, id: string, article: NoteArticle, deps: NotesDeps = {}): Promise<BrandNote | null> {
  const linked = asArticle(article);
  const done = await notesOf(ctx, deps)
    .claim(id, (n) => {
      const list = Array.isArray(n.askedFor) ? n.askedFor : [];
      if (n.source !== "question" || list.some((a) => a.ref === linked.ref)) return null;
      return { askedFor: [...list, linked].slice(-BRAND_NOTE_LIMITS.MAX_ASKED_FOR), updatedAt: nowIso(deps) };
    })
    .catch(() => null);
  return done ?? getNote(ctx, id, deps);
}

/** Whether an article asked this question (so a person working on it may answer it). */
export const askedByArticle = (note: Pick<BrandNote, "source" | "askedFor">, ref: string): boolean =>
  note.source === "question" && (note.askedFor ?? []).some((a) => a.ref === ref);

/**
 * Answer an open question, or change or clear its answer. With 12 characters or more it is a kept
 * note (its kind suggested from the answer the first time, and linked to the article's subject);
 * cleared, it is an open question again. The answer's meaning is written to brand search when the
 * person is done typing (`done`) or when it first becomes a note, never on every keystroke.
 */
export async function answerQuestion(
  ctx: TenantContext,
  id: string,
  text: string,
  opts: { subjectId?: string | null; done?: boolean } = {},
  deps: NotesDeps = {},
): Promise<NotesResult<BrandNote>> {
  const current = await getNote(ctx, id, deps);
  if (!current || current.source !== "question") return { ok: false, status: 404, error: "not_found" };
  const answer = text.trim().slice(0, BRAND_NOTE_LIMITS.MAX_TEXT);
  const answered = answer.length >= BRAND_NOTE_LIMITS.MIN_TEXT;
  const wasOpen = current.status === "asked";
  const at = nowIso(deps);
  const updated = await notesOf(ctx, deps).claim(id, (n) => {
    const opening = n.status === "asked" && answered;
    return {
      text: answer,
      status: answered ? "kept" : "asked",
      ...(opening ? { kind: suggestKind(answer), subjectIds: opts.subjectId ? [opts.subjectId] : n.subjectIds ?? [] } : {}),
      ...(!answered ? { subjectIds: [] } : {}),
      ...(answered ? { answeredBy: ctx.userId ?? null, answeredAt: at } : {}),
      updatedAt: at,
    };
  });
  if (!updated) return { ok: false, status: 404, error: "not_found" };
  // Brand search follows: its question's status moves with no embedding, and its note comes or goes.
  if (wasOpen !== !answered || (answered && opts.done)) await indexNote(ctx, updated, deps);
  return { ok: true, value: updated };
}

/**
 * Questions close in meaning to a query vector (noteVectors "query"), most similar first, leaving
 * out some ids: open ones by default, or answered ones too (`statuses`). None without the family in
 * brand search.
 */
export async function nearestOpenQuestions(
  ctx: TenantContext,
  vector: NoteVector,
  opts: { limit: number; minSim?: number; exclude?: Iterable<string>; statuses?: Array<"asked" | "answered"> },
  deps: NotesDeps = {},
): Promise<Array<{ note: BrandNote; sim: number }>> {
  if (!vector.length || !isSearchFamilyIndexEnabled()) return [];
  const exclude = new Set(opts.exclude ?? []);
  const statuses = opts.statuses ?? ["asked"];
  const limit = opts.limit + exclude.size;
  // A question's ref is note_{id}; the brand map's own questions never come back here.
  const near = (await nearestFamily(ctx, ["question"], vector, { statuses, limit, minScore: opts.minSim, keep: (h) => noteIdOfQuestionRef(h.ref) !== null }, deps).catch(() => [])).map((h) => ({
    ref: noteIdOfQuestionRef(h.ref)!,
    sim: h.score,
  }));
  const found = await Promise.all(near.filter((n) => !exclude.has(n.ref)).map(async (n) => ({ note: await getNote(ctx, n.ref, deps), sim: n.sim })));
  const wanted = (n: BrandNote | null) =>
    n?.source === "question" && ((n.status === "asked" && statuses.includes("asked")) || (n.status === "kept" && statuses.includes("answered")));
  return found.filter((n): n is { note: BrandNote; sim: number } => wanted(n.note)).slice(0, opts.limit);
}

/**
 * Whether What we've seen already holds something this close in meaning to a question about to
 * be asked (its vector made by noteVectors "question"): a question asked or answered, at `questionSim`,
 * or a kept note, at `noteSim`. False when the search can't run, so a question is never lost to it.
 */
export async function alreadyOnFile(
  ctx: TenantContext,
  vector: NoteVector,
  opts: { questionSim: number; noteSim: number },
  deps: NotesDeps = {},
): Promise<boolean> {
  if (!vector.length || !isSearchFamilyIndexEnabled()) return false;
  const [questions, notes] = await Promise.all([
    nearestFamily(ctx, ["question"], vector, { statuses: ["asked", "answered"], limit: 1, minScore: opts.questionSim, keep: (h) => noteIdOfQuestionRef(h.ref) !== null }, deps).catch(() => []),
    nearestFamily(ctx, ["note"], vector, { statuses: ["kept"], limit: 1, minScore: opts.noteSim }, deps).catch(() => []),
  ]);
  return questions.length > 0 || notes.length > 0;
}

/** Notes by id, in the order asked; one that is gone (or another brand's) is left out. */
export async function notesById(ctx: TenantContext, ids: string[], deps: NotesDeps = {}): Promise<BrandNote[]> {
  const found = await Promise.all([...new Set(ids)].slice(0, 20).map((id) => getNote(ctx, id, deps).catch(() => null)));
  return found.filter((n): n is BrandNote => n !== null);
}
