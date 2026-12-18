import { forTenant, TenantIsolationError, type TenantCollection, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  capFlagsOf,
  capHeldIndexed,
  capHeldWordsOf,
  capNameHeldOf,
  cleanAnswer,
  isRaiseApplicationId,
  newApplicationId,
  newQuestionId,
  oneLine,
  parseRaiseApplication,
  RAISE_APPLICATION_LIMITS as L,
  warmedHold,
  type AnswerLimit,
  type ApplicationQuestion,
  type CapHold,
  type RaiseApplication,
} from "./types";

/**
 * Application drafts in the brand's `raise_docs` store (kind "application"), through forTenant(ctx)
 * only. A save names the version it was made from and is refused as stale when the application has
 * moved on, so two people (or a person and Vizzy) never undo each other. An answer keeps who wrote it:
 * a person's own is never replaced by Vizzy unless the founder asked. Lists read every application of the
 * brand and sort in memory, so no composite index is needed. A brand holds at most 20.
 */

export type AppResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; version?: number; questions?: string[] };

export interface AppStoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const APPLICATIONS_ONLY: WhereClause[] = [["kind", "==", "application"]];

// The store's typed view is the deck's: an application is another kind in the same collection.
const repoOf = (ctx: TenantContext, deps: AppStoreDeps) => forTenant(ctx, deps.db).raiseDocs as unknown as TenantCollection<RaiseApplication>;
const nowOf = (deps: AppStoreDeps) => (deps.now?.() ?? new Date()).toISOString();
const fail = (status: number, error: string, extra: { version?: number; questions?: string[] } = {}): AppResult<never> => ({ ok: false, status, error, ...extra });

/** Every application of the brand, most recently edited first. */
export async function listApplications(ctx: TenantContext, deps: AppStoreDeps = {}): Promise<RaiseApplication[]> {
  const rows = await repoOf(ctx, deps).find({ where: APPLICATIONS_ONLY, limit: L.listed });
  return rows
    .flatMap((r) => {
      const a = parseRaiseApplication(r);
      return a ? [a] : [];
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export async function readApplication(ctx: TenantContext, id: string, deps: AppStoreDeps = {}): Promise<RaiseApplication | null> {
  if (!isRaiseApplicationId(id)) return null;
  return parseRaiseApplication(await repoOf(ctx, deps).getById(id));
}

export interface NewApplication {
  name: string;
  questions: Array<{ q: string; limit?: AnswerLimit }>;
  /** The person's user id. */
  by: string;
  /** The hold for the name (capHoldOf); left out, the name isn't held. */
  capHold?: CapHold;
}

/** A new application. Refused at 20. */
export async function createApplication(ctx: TenantContext, input: NewApplication, deps: AppStoreDeps = {}): Promise<AppResult<RaiseApplication>> {
  const name = oneLine(input.name, L.name);
  if (!name) return fail(400, "name_needed");
  const repo = repoOf(ctx, deps);
  if ((await repo.count(APPLICATIONS_ONLY)) >= L.applications) return fail(409, "application_limit");
  const at = nowOf(deps);
  const questions = input.questions.slice(0, L.questions).map((x) => ({ id: newQuestionId(), q: oneLine(x.q, L.question), ...(x.limit ? { limit: x.limit } : {}) }));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = newApplicationId();
    const held = capNameHeldOf(undefined, name, input.capHold);
    const doc = parseRaiseApplication({ id, tenantId: ctx.tenantId, kind: "application", name, questions, version: 1, createdAt: at, createdBy: input.by, updatedAt: at, updatedBy: input.by, ...(held ? { capNameHeld: true } : {}) });
    if (!doc) return fail(400, "invalid_input");
    try {
      const { id: _i, tenantId: _t, ...data } = doc;
      await repo.create(id, data);
    } catch (err) {
      if (err instanceof TenantIsolationError) continue;
      throw err;
    }
    return { ok: true, value: doc };
  }
  return fail(500, "id_collision");
}

/** A question as the page sends it: its id when it is already kept, none when it is new. */
export interface QuestionEdit {
  id?: string;
  q: string;
  limit?: AnswerLimit | null;
  answer: string;
}

export interface ApplicationChange {
  baseVersion: number;
  name?: string;
  /** The whole list, in order: a kept question left out is removed. */
  questions?: QuestionEdit[];
  /** The person's user id. */
  by: string;
  /** The save's hold out of brand search (capHoldOf); left out, no new or changed answer is held. */
  capHold?: CapHold;
  /** The application as the caller read it just before (its version check), so the hold's work ahead of the save reads it no second time. */
  current?: RaiseApplication;
}

/**
 * The questions after a person's save: an answer they changed is theirs from now; one they left
 * keeps who wrote it, and whether it is held out of brand search (capFlagsOf). Pure.
 */
export function editedQuestions(was: readonly ApplicationQuestion[], edits: readonly QuestionEdit[], by: string, at: string, capHold?: CapHold, heldName?: string): ApplicationQuestion[] {
  const kept = new Map(was.map((q) => [q.id, q]));
  // Words held before the save, an answer's or the name's (`heldName`), stay held wherever they go.
  const heldWords = capHeldWordsOf(was, heldName);
  const seen = new Set<string>();
  const out: ApplicationQuestion[] = [];
  for (const e of edits.slice(0, L.questions)) {
    const q = oneLine(e.q, L.question);
    if (!q) continue;
    const before = e.id && !seen.has(e.id) ? kept.get(e.id) : undefined;
    const id = before?.id ?? newQuestionId();
    seen.add(id);
    const answer = cleanAnswer(e.answer);
    const limit = e.limit === undefined ? before?.limit : (e.limit ?? undefined);
    const sameAnswer = !!before && (before.answer ?? "") === answer;
    const who = !answer ? {} : sameAnswer ? { by: before!.by, at: before!.at } : { by, at };
    out.push({ id, q, ...(limit ? { limit } : {}), ...(answer ? { answer } : {}), ...(who.by ? { by: who.by } : {}), ...(who.at ? { at: who.at } : {}), ...capFlagsOf(before, answer, capHold, heldWords) });
  }
  return out;
}

const sameQuestions = (a: readonly ApplicationQuestion[], b: readonly ApplicationQuestion[]) => JSON.stringify(a) === JSON.stringify(b);

/** A person's save: the application, whether it wrote a new version, and whether it held words brand search may have indexed (capHeldIndexed). */
export interface ApplicationSaved {
  application: RaiseApplication;
  saved: boolean;
  heldIndexed: boolean;
}

/**
 * A save's hold, warmed before its transaction with every answer and name it may weigh: the stored
 * application's, read once outside the transaction, and the save's own (`texts`). Undefined with no hold.
 */
async function warmHoldFor(ctx: TenantContext, id: string, hold: CapHold | undefined, texts: readonly string[], deps: AppStoreDeps, current?: RaiseApplication): Promise<CapHold | undefined> {
  // No cap table offered: nothing to weigh ahead, and the transaction asks only what a held answer's changed words need.
  if (!hold || hold.idle) return hold;
  const now = current?.id === id ? current : await readApplication(ctx, id, deps).catch(() => null);
  const stored = now ? [...now.questions.map((q) => q.answer ?? ""), now.name, oneLine(now.name, L.name)] : [];
  return warmedHold(hold, [...stored, ...texts]);
}

/** Save a person's change in one transaction. A stale version is a 409 with the version now. */
export async function saveApplication(ctx: TenantContext, id: string, change: ApplicationChange, deps: AppStoreDeps = {}): Promise<AppResult<ApplicationSaved>> {
  if (!isRaiseApplicationId(id)) return fail(404, "not_found");
  if (change.name !== undefined && !oneLine(change.name, L.name)) return fail(400, "name_needed");
  let outcome = fail(404, "not_found") as AppResult<ApplicationSaved>;
  const at = nowOf(deps);
  // The hold's work before the transaction (S8-6): inside it, only lookups.
  const capHold = await warmHoldFor(ctx, id, change.capHold, [...(change.questions ?? []).map((q) => cleanAnswer(q.answer ?? "")), ...(change.name !== undefined ? [oneLine(change.name, L.name)] : [])], deps, change.current);
  await repoOf(ctx, deps).claim(id, (raw) => {
    const a = parseRaiseApplication(raw);
    if (!a) {
      outcome = fail(404, "not_found");
      return null;
    }
    if (a.version !== change.baseVersion) {
      outcome = fail(409, "stale_version", { version: a.version });
      return null;
    }
    const name = change.name !== undefined ? oneLine(change.name, L.name) : a.name;
    const questions = change.questions ? editedQuestions(a.questions, change.questions, change.by, at, capHold, a.capNameHeld ? a.name : undefined) : a.questions;
    // The name is held by the answers' rule, a held answer's words in it too; a lifted hold is written as false, so the stored flag goes.
    const nameHeld = capNameHeldOf(a, name, capHold, capHeldWordsOf(a.questions));
    if (name === a.name && sameQuestions(questions, a.questions) && nameHeld === (a.capNameHeld === true)) {
      outcome = { ok: true, value: { application: a, saved: false, heldIndexed: false } };
      return null;
    }
    const nameFlag = nameHeld || a.capNameHeld !== undefined ? { capNameHeld: nameHeld } : {};
    const next = parseRaiseApplication({ ...a, name, questions, ...nameFlag, version: a.version + 1, updatedAt: at, updatedBy: change.by });
    if (!next) {
      outcome = fail(400, "invalid_input");
      return null;
    }
    // A name held now that wasn't: the old entry was titled with the old name, whatever the new one is.
    const nameIndexed = nameHeld && a.capNameHeld !== true;
    outcome = { ok: true, value: { application: next, saved: true, heldIndexed: capHeldIndexed(a.questions, next.questions) || nameIndexed } };
    const { id: _i, tenantId: _t, createdAt: _c, createdBy: _cb, ...patch } = next;
    return patch;
  });
  return outcome;
}

export interface VizzyAnswers {
  baseVersion: number;
  answers: Array<{ questionId: string; answer: string }>;
  /** True only when the founder asked Vizzy to rewrite an answer a person wrote. */
  replace?: boolean;
  /** The save's hold out of brand search (capHoldOf); left out, no new or changed answer is held. */
  capHold?: CapHold;
  /** The application as the caller read it just before (its version check), so the hold's work ahead of the save reads it no second time. */
  current?: RaiseApplication;
}

/** A question Vizzy's save left as it was because a person wrote its answer: its id and its number on the page. */
export interface SkippedQuestion {
  id: string;
  n: number;
}

export interface VizzyAnswersSaved {
  application: RaiseApplication;
  saved: number;
  /** Answers this save left as they were and now holds out of brand search, for the index to drop. */
  held: number;
  /** Whether the save held the name, unchanged, out of brand search: a save that reads a figure in it holds it, as it does an answer. */
  nameHeld: boolean;
  /** Whether the save held words brand search may have indexed (capHeldIndexed, or the name). */
  heldIndexed: boolean;
  /** The questions left because a person wrote them, in page order; empty with `replace`. */
  skipped: SkippedQuestion[];
}

/**
 * Vizzy's answers, in one transaction, each marked as Vizzy's. Refused as stale when the
 * application moved on, and when a question isn't there. An answer a person wrote is left as it is
 * without `replace`, and the rest still save: `skipped` names the questions left, for Vizzy to ask
 * the founder about.
 */
export async function saveVizzyAnswers(ctx: TenantContext, id: string, input: VizzyAnswers, deps: AppStoreDeps = {}): Promise<AppResult<VizzyAnswersSaved>> {
  if (!isRaiseApplicationId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as AppResult<VizzyAnswersSaved>;
  const at = nowOf(deps);
  // The hold's work before the transaction (S8-6): inside it, only lookups.
  const capHold = await warmHoldFor(ctx, id, input.capHold, input.answers.map((x) => cleanAnswer(x.answer)), deps, input.current);
  await repoOf(ctx, deps).claim(id, (raw) => {
    const a = parseRaiseApplication(raw);
    if (!a) {
      outcome = fail(404, "not_found");
      return null;
    }
    if (a.version !== input.baseVersion) {
      outcome = fail(409, "stale_version", { version: a.version });
      return null;
    }
    const byId = new Map(a.questions.map((q) => [q.id, q]));
    const unknown = input.answers.filter((x) => !byId.has(x.questionId)).map((x) => x.questionId);
    if (unknown.length) {
      outcome = fail(404, "question_not_found", { questions: unknown.slice(0, 10) });
      return null;
    }
    const personWrote = (q: ApplicationQuestion) => !!(q.answer ?? "").trim() && q.by !== "vizzy";
    const asked = new Set(input.answers.map((x) => x.questionId));
    const skipped = input.replace ? [] : a.questions.flatMap((q, i) => (asked.has(q.id) && personWrote(q) ? [{ id: q.id, n: i + 1 }] : []));
    const left = new Set(skipped.map((x) => x.id));
    const next = new Map<string, string>();
    for (const x of input.answers) {
      const answer = cleanAnswer(x.answer);
      if (answer && !left.has(x.questionId)) next.set(x.questionId, answer);
    }
    let saved = 0;
    let held = 0;
    const heldWords = capHeldWordsOf(a.questions, a.capNameHeld ? a.name : undefined);
    const questions = a.questions.map((q) => {
      const answer = next.get(q.id);
      if (answer === undefined || (answer === q.answer && q.by === "vizzy")) {
        // Words this save leaves as they are: its read may add a hold, as a person's save does, and never lifts one.
        if (q.capHeld || !q.answer || !capFlagsOf(q, q.answer, capHold, heldWords).capHeld) return q;
        held += 1;
        return { ...q, capHeld: true as const };
      }
      saved += 1;
      // The same words keep their hold (capFlagsOf), whoever saves them.
      const { capHeld: _was, ...rest } = q;
      return { ...rest, answer, by: "vizzy", at, ...capFlagsOf(q, answer, capHold, heldWords) };
    });
    const nameHeld = a.capNameHeld !== true && capNameHeldOf(a, a.name, capHold);
    if (!saved && !held && !nameHeld) {
      outcome = { ok: true, value: { application: a, saved: 0, held: 0, nameHeld: false, heldIndexed: false, skipped } };
      return null;
    }
    const doc = parseRaiseApplication({ ...a, questions, ...(nameHeld ? { capNameHeld: true } : {}), version: a.version + 1, updatedAt: at, updatedBy: "vizzy" });
    if (!doc) {
      outcome = fail(400, "invalid_input");
      return null;
    }
    outcome = { ok: true, value: { application: doc, saved, held, nameHeld, heldIndexed: capHeldIndexed(a.questions, doc.questions) || nameHeld, skipped } };
    return { questions: doc.questions, ...(nameHeld ? { capNameHeld: true } : {}), version: doc.version, updatedAt: at, updatedBy: "vizzy" };
  });
  return outcome;
}

/** Delete an application and its answers. */
export async function deleteApplication(ctx: TenantContext, id: string, deps: AppStoreDeps = {}): Promise<AppResult<true>> {
  if (!isRaiseApplicationId(id)) return fail(404, "not_found");
  const repo = repoOf(ctx, deps);
  if (!parseRaiseApplication(await repo.getById(id))) return fail(404, "not_found");
  await repo.delete(id);
  return { ok: true, value: true };
}
