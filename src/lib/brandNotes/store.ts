import { randomUUID } from "node:crypto";
import { embedDocuments, embedQuery } from "@/lib/agents/embeddings";
import { embeddingBatch } from "@/lib/plans/meter";
import { noteIdOfQuestionRef, noteQuestionRef, noteSearchSources } from "@/lib/search/family";
import { embedForFamily, indexFamily, nearestFamily, removeFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isOldVectorsRetired, isSearchFamilyIndexEnabled, isSearchNoteReadsEnabled } from "@/lib/search/flags";
import { forTenant, getTenantById } from "@/lib/tenant";
import { nearestBrandMapRecords, removeBrandMapVector, setBrandMapVectorStatus, writeBrandMapVector } from "@/lib/tenant/brandMapVectors";
import type { FirestoreLike, KnowledgeCollectionLike, TenantContext } from "@/lib/tenant/types";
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
  type NotesRest,
} from "@/lib/types/brandNote";
import { suggestKind } from "./prompts";
import { noteRest, usesOf } from "./rest";

/**
 * What we've seen (BRAND_NOTES_ENABLED): the brand's own first-hand notes. Each note is one
 * document in `brand_notes`; its meaning is one embedding in `brand_map_vectors` (kind `note`,
 * the same index as the brand map's subjects), so an article can find the notes close to its
 * question among hundreds. Embedding is best effort: a note without one is still listed and
 * can still be matched by the subject it is linked to.
 *
 * Open questions (BRAND_NOTES_QUESTIONS_ENABLED): a question an article asked its team is a note
 * of its own (source `question`, status `asked`, no text), linked to every article that asked it.
 * Its question is embedded apart (kind `question`) so another article can find and reuse it.
 * Answered, it becomes a kept note like any other, embedded with its question.
 *
 * Brand search (ADR-0025): with SEARCH_FAMILY_INDEX_ENABLED every note and question is written there
 * too (noteSearchSources), beside brand_map_vectors. With SEARCH_NOTE_READS_ENABLED the readers use
 * brand search only. A note that may name a customer is never there (decision 40), so it is then
 * found only through its subject link. Removing a note, or ticking that it names a customer, takes
 * its entries out at once, forced, whatever any switch says.
 */

export interface NotesDeps extends FamilyDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** Test seams. */
  embed?: typeof embedDocuments;
  query?: typeof embedQuery;
  vectors?: KnowledgeCollectionLike;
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

/** Embed a note's text (after the question it answers, if any) beside the brand map's vectors (best effort). */
export async function embedNote(
  ctx: TenantContext,
  note: Pick<BrandNote, "id" | "text" | "status"> & { question?: string | null },
  deps: NotesDeps = {},
): Promise<boolean> {
  // Retired (ADR-0025): brand search holds the note's meaning; nothing is embedded here.
  if (isOldVectorsRetired()) return false;
  try {
    const content = [note.question, note.text].filter((s) => s?.trim()).join("\n");
    const [vector] = await embeddingBatch(ctx, "search_index", () => (deps.embed ?? embedDocuments)([{ content, title: "What we've seen" }], ctx.region));
    if (!vector) return false;
    await writeBrandMapVector(ctx, { kind: "note", ref: note.id, status: note.status }, vector, deps.db);
    return true;
  } catch (err) {
    console.warn("[brand-notes] embedding a note failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

export interface NoteOrigin {
  source: BrandNoteSource;
  sourceRef?: string | null;
  status?: BrandNoteStatus;
  createdBy?: string | null;
}

/**
 * A vector for the note readers, made by noteVectors, with the store whose model made it. A reader
 * given a vector from the other store finds nothing rather than compare two models.
 */
export interface NoteVector {
  onIndex: boolean;
  values: number[];
}

/** Whether the note readers use brand search now. */
const readsIndex = () => isSearchNoteReadsEnabled();
/** The numbers of a vector made for the store the readers use now, or null. */
const usable = (v: NoteVector | null | undefined): number[] | null => (v && v.onIndex === readsIndex() ? v.values : null);

/**
 * Vectors the note readers can be given, made the way the store they use embeds: `query` for an
 * article's question asked of notes and questions, `question` for a question about to be asked,
 * compared with those already asked (documents titled QUESTION_TITLE on brand_map_vectors, titled
 * with the question itself on brand search, as its indexer titles them). A slot is null when that
 * text couldn't be embedded.
 */
export async function noteVectors(ctx: TenantContext, texts: string[], as: "query" | "question", deps: NotesDeps = {}): Promise<Array<NoteVector | null>> {
  if (!texts.length) return [];
  const tag = (onIndex: boolean) => (v: number[] | null | undefined): NoteVector | null => (v?.length ? { onIndex, values: v } : null);
  if (readsIndex()) return (await embedForFamily(ctx, texts, as === "query" ? { query: true } : { title: (t) => t }, deps)).map(tag(true));
  // One lookup batch on the meter for all the texts.
  if (as === "query") return embeddingBatch(ctx, "search_lookup", () => Promise.all(texts.map(async (t) => tag(false)(await (deps.query ?? embedQuery)(t.slice(0, 2000), ctx.region).catch(() => null)))));
  const made = await embeddingBatch(ctx, "search_lookup", () => (deps.embed ?? embedDocuments)(texts.map((content) => ({ content, title: QUESTION_TITLE })), ctx.region)).catch(() => texts.map(() => null));
  return texts.map((_, i) => tag(false)(made[i]));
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
  await embedNote(ctx, note, deps);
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
  if (answering && !isOldVectorsRetired()) await setBrandMapVectorStatus(ctx, { kind: "question", ref: id, status: "answered" }, deps.db).catch(() => undefined);
  // Its meaning, or whether articles may use it, changed: the stored embedding follows.
  if (updated.status !== "asked" && (patch.text !== undefined || patch.status !== undefined)) await embedNote(ctx, updated, deps);
  // Brand search: a note ticked as naming a customer leaves it at once (decision 40); otherwise it follows.
  if (updated.canName) {
    if (patch.canName === true) await unindexNote(ctx, id, deps);
  } else if (patch.text !== undefined || patch.status !== undefined || patch.canName !== undefined) await indexNote(ctx, updated, deps);
  return { ok: true, value: updated };
}

export async function removeNote(ctx: TenantContext, id: string, deps: NotesDeps = {}): Promise<NotesResult<null>> {
  if (!(await getNote(ctx, id, deps))) return { ok: false, status: 404, error: "not_found" };
  await notesOf(ctx, deps).delete(id);
  await removeBrandMapVector(ctx, "note", id, deps.db).catch(() => undefined);
  await removeBrandMapVector(ctx, "question", id, deps.db).catch(() => undefined);
  await unindexNote(ctx, id, deps);
  return { ok: true, value: null };
}

/** The brand's rest setting (BRAND_NOTES_REST_ENABLED): the defaults when it has none, or it can't be read. */
export async function readNotesRest(ctx: TenantContext, deps: NotesDeps = {}): Promise<NotesRest> {
  const tenant = await getTenantById(ctx.tenantId, deps.db).catch(() => null);
  return NotesRestSchema.parse(tenant?.brandNotesRest ?? {});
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
 * article, dated now, unless it rests for that article (written recently, used up, or another
 * draft took it first) and a person didn't choose it (`force`). One the article was already
 * written with keeps its written use. Each claim reads the note fresh, so of two drafts taking the
 * same note at once only one holds it. The ids the article holds, in the order asked.
 */
export async function holdNotes(
  ctx: TenantContext,
  ids: string[],
  article: NoteArticle,
  opts: { rest?: Partial<NotesRest> | null; force?: boolean } = {},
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

/** Kept notes linked to any of these brand map subjects. */
export async function notesForSubjects(ctx: TenantContext, subjectIds: string[], deps: NotesDeps = {}): Promise<BrandNote[]> {
  const ids = [...new Set(subjectIds.filter(Boolean))].slice(0, 30);
  if (!ids.length) return [];
  const found = await notesOf(ctx, deps).find({ where: [["subjectIds", "array-contains-any", ids]], limit: 50 });
  return found.filter((n) => n.status === "kept");
}

/**
 * The kept notes nearest some text in meaning (or a query vector already made from it by noteVectors,
 * null when that failed), most similar first; [] when embeddings are down. On brand search a note
 * that may name a customer is never among them (decision 40).
 */
export async function nearestNotes(
  ctx: TenantContext,
  text: string,
  opts: { limit: number; minSim?: number; vector?: NoteVector | null },
  deps: NotesDeps = {},
): Promise<Array<{ note: BrandNote; sim: number }>> {
  const onIndex = readsIndex();
  const vector = opts.vector !== undefined ? usable(opts.vector) : usable((await noteVectors(ctx, [text], "query", deps))[0]);
  if (!vector) return [];
  const near = onIndex
    ? (await nearestFamily(ctx, ["note"], vector, { statuses: ["kept"], limit: opts.limit, minScore: opts.minSim }, deps).catch(() => [])).map((h) => ({ ref: h.ref, sim: h.score }))
    : await nearestBrandMapRecords(ctx, { kind: "note", vector, limit: opts.limit, statuses: ["kept"], minSim: opts.minSim }, deps.vectors).catch(() => []);
  const notes = await Promise.all(near.map(async (n) => ({ note: await getNote(ctx, n.ref, deps), sim: n.sim })));
  return notes.filter((n): n is { note: BrandNote; sim: number } => n.note !== null && n.note.status === "kept" && !(onIndex && n.note.canName));
}

/** Questions aren't saved when the brand is this close to its backstop: room stays for real notes. */
export const QUESTION_HEADROOM = 200;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const asArticle = (a: NoteArticle): NoteArticle => ({
  ref: a.ref.slice(0, 200),
  title: oneLine(a.title).slice(0, BRAND_NOTE_LIMITS.MAX_ARTICLE_TITLE),
});

/** How a question is embedded, so a question about to be asked compares like for like with one kept. */
export const QUESTION_TITLE = "A question for the team";

/**
 * Embed open questions' questions in one call (best effort) for brand_map_vectors, each searched by
 * whether it is answered. Vectors already made for the same questions on that store's model
 * (`given`, by question) are used as they are; brand search's never are.
 */
async function embedQuestions(ctx: TenantContext, notes: BrandNote[], deps: NotesDeps, given?: Map<string, number[]>): Promise<void> {
  if (!notes.length || isOldVectorsRetired()) return;
  try {
    const all = given && notes.every((n) => given.has(n.question ?? ""));
    const vectors = all
      ? notes.map((n) => given.get(n.question ?? "")!)
      : await embeddingBatch(ctx, "search_index", () =>
          (deps.embed ?? embedDocuments)(
            notes.map((n) => ({ content: n.question ?? "", title: QUESTION_TITLE })),
            ctx.region,
          ),
        );
    await Promise.all(
      notes.map((n, i) => {
        const v = vectors[i];
        return v ? writeBrandMapVector(ctx, { kind: "question", ref: n.id, status: n.status === "asked" ? "asked" : "answered" }, v, deps.db) : null;
      }),
    );
  } catch (err) {
    console.warn("[brand-notes] embedding questions failed", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
}

/**
 * Keep an article's questions for its team as open questions, linked to it. [] when the brand is
 * near its backstop: the article still shows them, they just aren't kept.
 */
export async function askQuestions(
  ctx: TenantContext,
  args: { questions: string[]; article: NoteArticle; /** Their vectors (noteVectors "question"), in the same order, when already made. */ vectors?: NoteVector[] | null },
  deps: NotesDeps = {},
): Promise<BrandNote[]> {
  const notes = notesOf(ctx, deps);
  const clean = (q: string) => oneLine(q).slice(0, BRAND_NOTE_LIMITS.MAX_QUESTION);
  // Only the old store's own vectors are reused for it; with note reads on it embeds apart.
  const oldModel = args.vectors?.length === args.questions.length && args.vectors.every((v) => !v.onIndex);
  const given = oldModel ? new Map(args.questions.map((q, i) => [clean(q), args.vectors![i]!.values])) : undefined;
  const questions = [...new Set(args.questions.map(clean).filter(Boolean))];
  if (!questions.length) return [];
  if ((await notes.count()) + questions.length > BRAND_NOTE_LIMITS.MAX_NOTES - QUESTION_HEADROOM) return [];
  const at = nowIso(deps);
  const made = await Promise.all(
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
  await embedQuestions(ctx, made, deps, given);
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
 * cleared, it is an open question again. The answer's meaning is embedded when the person is done
 * typing (`done`) or when it first becomes a note, never on every keystroke.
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
  if (wasOpen !== !answered && !isOldVectorsRetired()) {
    await setBrandMapVectorStatus(ctx, { kind: "question", ref: id, status: answered ? "answered" : "asked" }, deps.db).catch(() => undefined);
  }
  if (!answered) await removeBrandMapVector(ctx, "note", id, deps.db).catch(() => undefined);
  else if (wasOpen || opts.done) await embedNote(ctx, updated, deps);
  // Brand search follows on the same beats: its question's status moves with no embedding, and its note comes or goes.
  if (wasOpen !== !answered || (answered && opts.done)) await indexNote(ctx, updated, deps);
  return { ok: true, value: updated };
}

/**
 * Questions close in meaning to a query vector (noteVectors "query"), most similar first, leaving
 * out some ids: open ones by default, or answered ones too (`statuses`).
 */
export async function nearestOpenQuestions(
  ctx: TenantContext,
  given: NoteVector,
  opts: { limit: number; minSim?: number; exclude?: Iterable<string>; statuses?: Array<"asked" | "answered"> },
  deps: NotesDeps = {},
): Promise<Array<{ note: BrandNote; sim: number }>> {
  const vector = usable(given);
  if (!vector) return [];
  const exclude = new Set(opts.exclude ?? []);
  const statuses = opts.statuses ?? ["asked"];
  const limit = opts.limit + exclude.size;
  // On brand search a question's ref is note_{id}; the brand map's own questions are never kept here.
  const near = readsIndex()
    ? (await nearestFamily(ctx, ["question"], vector, { statuses, limit, minScore: opts.minSim, keep: (h) => noteIdOfQuestionRef(h.ref) !== null }, deps).catch(() => [])).map((h) => ({
        ref: noteIdOfQuestionRef(h.ref)!,
        sim: h.score,
      }))
    : await nearestBrandMapRecords(ctx, { kind: "question", vector, limit, statuses, minSim: opts.minSim }, deps.vectors).catch(() => []);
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
  given: NoteVector,
  opts: { questionSim: number; noteSim: number },
  deps: NotesDeps = {},
): Promise<boolean> {
  const vector = usable(given);
  if (!vector) return false;
  if (readsIndex()) {
    const [questions, notes] = await Promise.all([
      nearestFamily(ctx, ["question"], vector, { statuses: ["asked", "answered"], limit: 1, minScore: opts.questionSim, keep: (h) => noteIdOfQuestionRef(h.ref) !== null }, deps).catch(() => []),
      nearestFamily(ctx, ["note"], vector, { statuses: ["kept"], limit: 1, minScore: opts.noteSim }, deps).catch(() => []),
    ]);
    return questions.length > 0 || notes.length > 0;
  }
  const [questions, notes] = await Promise.all([
    nearestBrandMapRecords(ctx, { kind: "question", vector, limit: 1, statuses: ["asked", "answered"], minSim: opts.questionSim }, deps.vectors).catch(() => []),
    nearestBrandMapRecords(ctx, { kind: "note", vector, limit: 1, statuses: ["kept"], minSim: opts.noteSim }, deps.vectors).catch(() => []),
  ]);
  return questions.length > 0 || notes.length > 0;
}

/** Notes by id, in the order asked; one that is gone (or another brand's) is left out. */
export async function notesById(ctx: TenantContext, ids: string[], deps: NotesDeps = {}): Promise<BrandNote[]> {
  const found = await Promise.all([...new Set(ids)].slice(0, 20).map((id) => getNote(ctx, id, deps).catch(() => null)));
  return found.filter((n): n is BrandNote => n !== null);
}
