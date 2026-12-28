import { createHash } from "node:crypto";
import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { LoopStampSchema, type LoopStamp } from "@/lib/types/loopStamp";

/**
 * The FAQ (RAISE_REASONS_ENABLED): the questions investors asked, kept as one Raise kit doc per brand
 * (kind "faq" in raise_docs, so no new collection), each with how many times it was asked and an
 * answer the founder writes or Vizzy drafts. A question asked again (the same words, any case or
 * punctuation) adds to its count. No investor's name, email or firm is kept on a question: Vizzy
 * says the question only, and code takes out an email address or a web link. Vizzy reads and edits
 * it from chat; an admin removes a question or an answer on Content › Raise kit.
 */

export const FAQ_LIMITS = { questions: 40, question: 200, answer: 1200, add: 5 } as const;
const L = FAQ_LIMITS;

export const FAQ_QUESTION_ID = /^fq_[a-z0-9]{8}$/;

const QuestionSchema = z.object({
  id: z.string().regex(FAQ_QUESTION_ID),
  q: z.string().min(1).max(L.question),
  count: z.number().int().min(1),
  answer: z.string().max(L.answer).optional(),
  /** "vizzy" for a drafted answer, else the member who wrote it. */
  answerBy: z.string().max(128).optional(),
  /** What made Vizzy's drafted answer (its loop stamp), kept with LOOPS_ENABLED on; gone when a person writes one. */
  made: LoopStampSchema.optional().catch(undefined),
  at: z.string().max(40),
});
export type FaqQuestion = z.infer<typeof QuestionSchema>;

export const FaqDocSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  kind: z.literal("faq"),
  questions: z.array(QuestionSchema).max(L.questions),
  updatedAt: z.string(),
});
export type FaqDoc = z.infer<typeof FaqDocSchema>;

/** The brand's one FAQ doc: its id from the brand, so it is never made twice. */
export function faqDocId(tenantId: string): string {
  return `rq_${createHash("sha256").update(`faq|${tenantId}`).digest("hex").slice(0, 12)}`;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const newQuestionId = () => {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `fq_${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;
};

/** How two questions compare: lower case, letters and digits only. */
export const sameQuestion = (a: string, b: string) => norm(a) === norm(b);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A question's words as sameQuestion compares them, for grouping questions asked the same way. */
export const questionKey = (s: string): string => norm(s);

/** A question as kept: one line, no email address or link, cut to length. Empty when nothing is left. */
export function cleanQuestion(q: string): string {
  return q
    .replace(/\S+@\S+\.\S+/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, L.question);
}

/** The questions most asked first, then newest. Pure. */
export function sortedQuestions(list: readonly FaqQuestion[]): FaqQuestion[] {
  return [...list].sort((a, b) => b.count - a.count || b.at.localeCompare(a.at));
}

/** Questions added: one asked again adds to its count; a new one is added while there is room. Pure. */
export function withAsked(list: readonly FaqQuestion[], asked: readonly string[], at: string): { questions: FaqQuestion[]; added: number; counted: number; full: number } {
  const out = list.map((q) => ({ ...q }));
  let added = 0;
  let counted = 0;
  let full = 0;
  for (const raw of asked.slice(0, L.add)) {
    const q = cleanQuestion(raw);
    if (!q) continue;
    const same = out.find((x) => sameQuestion(x.q, q));
    if (same) {
      same.count += 1;
      same.at = at;
      counted += 1;
    } else if (out.length < L.questions) {
      out.push({ id: newQuestionId(), q, count: 1, at });
      added += 1;
    } else full += 1;
  }
  return { questions: out, added, counted, full };
}

const repoOf = (ctx: TenantContext, db?: FirestoreLike) => forTenant(ctx, db).raiseDocs;

/** The brand's FAQ questions, most asked first; none when it has no FAQ yet. */
export async function readFaq(ctx: TenantContext, db?: FirestoreLike): Promise<FaqQuestion[]> {
  const raw = await repoOf(ctx, db).getById(faqDocId(ctx.tenantId));
  const p = FaqDocSchema.safeParse(raw);
  return p.success ? sortedQuestions(p.data.questions) : [];
}

/** The same, or null when an FAQ is kept and doesn't read, so nobody is told it is empty. */
export async function readFaqChecked(ctx: TenantContext, db?: FirestoreLike): Promise<FaqQuestion[] | null> {
  const raw = await repoOf(ctx, db).getById(faqDocId(ctx.tenantId));
  if (!raw) return [];
  const p = FaqDocSchema.safeParse(raw);
  return p.success ? sortedQuestions(p.data.questions) : null;
}

type Change = (questions: FaqQuestion[]) => FaqQuestion[] | null;

/** One change to the FAQ in a transaction, making it the first time. Null from `change`: nothing written. */
async function changeFaq(ctx: TenantContext, change: Change, at: string, db?: FirestoreLike): Promise<FaqQuestion[]> {
  const id = faqDocId(ctx.tenantId);
  let out: FaqQuestion[] = [];
  await repoOf(ctx, db).upsert(
    id,
    () => {
      out = change([]) ?? [];
      return { kind: "faq", questions: out, updatedAt: at } as unknown as Omit<RaiseDoc, "id" | "tenantId">;
    },
    (current) => {
      const p = FaqDocSchema.safeParse(current);
      const next = change(p.success ? p.data.questions : []);
      out = next ?? (p.success ? p.data.questions : []);
      return next ? ({ questions: next, updatedAt: at } as unknown as Partial<RaiseDoc>) : null;
    },
  );
  return sortedQuestions(out);
}

export async function addFaqQuestions(ctx: TenantContext, asked: readonly string[], opts: { db?: FirestoreLike; now?: Date } = {}) {
  const at = (opts.now ?? new Date()).toISOString();
  let result = { added: 0, counted: 0, full: 0 };
  const questions = await changeFaq(
    ctx,
    (list) => {
      const r = withAsked(list, asked, at);
      result = { added: r.added, counted: r.counted, full: r.full };
      return r.added + r.counted ? r.questions : null;
    },
    at,
    opts.db,
  );
  return { questions, ...result };
}

export type AnswerFaqResult =
  | { ok: true; question: FaqQuestion; created: boolean; previous: Pick<FaqQuestion, "answer" | "answerBy" | "made"> | null }
  | { ok: false; error: "faq_full" | "empty" }
  | { ok: false; error: "stale" | "faq_exists"; existing: Pick<FaqQuestion, "id" | "q" | "answer"> };

/**
 * Answer it's FAQ write (Ask the room, ROOM_QUESTIONS_ENABLED), in one transaction: the FAQ question
 * the room question joined (`joinedId`, while it is still there), else the one with the words the team
 * member confirmed (sameQuestion), else a new one in those words while there is room, gets their
 * answer. `expect` is the FAQ question they were shown and its answer. A newer answer is never written
 * over unseen: when the one found is the one they were shown and its answer changed since, "stale";
 * when it is another one that already has an answer, "faq_exists". Either way it hands back that FAQ
 * question as it is now, so they can see it and send again against it. A new one starts at a count of
 * 1, for the room question that joins it; the caller undoes it (undoFaqAnswer) when that join doesn't
 * happen, and adds one to an existing one only when it does.
 */
export async function answerFaqFor(
  ctx: TenantContext,
  input: { joinedId?: string | null; wording: string; answer: string; by: string; expect: { id: string; answer: string | null } | null },
  opts: { db?: FirestoreLike; now?: Date } = {},
): Promise<AnswerFaqResult> {
  const q = cleanQuestion(input.wording);
  const answer = input.answer.trim().slice(0, L.answer);
  if (!q || !answer) return { ok: false, error: "empty" };
  const at = (opts.now ?? new Date()).toISOString();
  let out: AnswerFaqResult = { ok: false, error: "empty" };
  await changeFaq(
    ctx,
    (list) => {
      const found = (input.joinedId ? list.find((x) => x.id === input.joinedId) : undefined) ?? list.find((x) => sameQuestion(x.q, q));
      if (found) {
        const now = found.answer?.trim() ?? "";
        const shown = input.expect?.id === found.id;
        if (now !== answer && now !== (shown ? (input.expect!.answer?.trim() ?? "") : "")) {
          out = { ok: false, error: shown ? "stale" : "faq_exists", existing: { id: found.id, q: found.q, ...(found.answer ? { answer: found.answer } : {}) } };
          return null;
        }
        const { answer: oldAnswer, answerBy: oldBy, made: oldMade, ...rest } = found;
        const next: FaqQuestion = { ...rest, answer, answerBy: input.by };
        out = { ok: true, question: next, created: false, previous: { ...(oldAnswer ? { answer: oldAnswer } : {}), ...(oldBy ? { answerBy: oldBy } : {}), ...(oldMade ? { made: oldMade } : {}) } };
        return list.map((x) => (x.id === found.id ? next : x));
      }
      if (list.length >= L.questions) {
        out = { ok: false, error: "faq_full" };
        return null;
      }
      const made: FaqQuestion = { id: newQuestionId(), q, count: 1, answer, answerBy: input.by, at };
      out = { ok: true, question: made, created: true, previous: null };
      return [...list, made];
    },
    at,
    opts.db,
  );
  return out;
}

/**
 * Undo an Answer it write whose room question didn't take it (the question was erased, answered by
 * Ask the room meanwhile, or joined elsewhere by another tab): a question it made goes, an answer it
 * changed goes back to what it was. Only while the FAQ still holds this write's answer and the count
 * this write left (`count`), so it never undoes someone's later change, and never removes or reverts
 * a question another room question has joined since.
 */
export async function undoFaqAnswer(
  ctx: TenantContext,
  w: { id: string; answer: string; count: number; created: boolean; previous: Pick<FaqQuestion, "answer" | "answerBy" | "made"> | null },
  opts: { db?: FirestoreLike; now?: Date } = {},
): Promise<void> {
  const at = (opts.now ?? new Date()).toISOString();
  await changeFaq(
    ctx,
    (list) => {
      const found = list.find((x) => x.id === w.id);
      if (!found || (found.answer?.trim() ?? "") !== w.answer.trim() || found.count !== w.count) return null;
      if (w.created) return list.filter((x) => x.id !== w.id);
      const { answer: _a, answerBy: _b, made: _m, ...rest } = found;
      return list.map((x) => (x.id === w.id ? { ...rest, ...(w.previous ?? {}) } : x));
    },
    at,
    opts.db,
  );
}

/** One more ask on a question, when a room question joins it. False when it is gone. */
export async function countFaqQuestion(ctx: TenantContext, id: string, opts: { db?: FirestoreLike; now?: Date } = {}): Promise<boolean> {
  const at = (opts.now ?? new Date()).toISOString();
  let found = false;
  await changeFaq(
    ctx,
    (list) => {
      if (!list.some((x) => x.id === id)) return null;
      found = true;
      return list.map((x) => (x.id === id ? { ...x, count: x.count + 1, at } : x));
    },
    at,
    opts.db,
  );
  return found;
}

/** Set or clear one question's answer; null when there is no such question. */
export async function answerFaqQuestion(ctx: TenantContext, input: { id: string; answer: string; by: string; made?: LoopStamp | null }, opts: { db?: FirestoreLike; now?: Date } = {}): Promise<FaqQuestion[] | null> {
  const at = (opts.now ?? new Date()).toISOString();
  let found = false;
  const answer = input.answer.trim().slice(0, L.answer);
  const questions = await changeFaq(
    ctx,
    (list) => {
      const i = list.findIndex((q) => q.id === input.id);
      if (i < 0) return null;
      found = true;
      return list.map((q, j) => {
        if (j !== i) return q;
        const { answer: _a, answerBy: _b, made: _m, ...rest } = q;
        return answer ? { ...rest, answer, answerBy: input.by, ...(input.made ? { made: input.made } : {}) } : rest;
      });
    },
    at,
    opts.db,
  );
  return found ? questions : null;
}

/** Take one question out; null when there is no such question. */
export async function removeFaqQuestion(ctx: TenantContext, id: string, opts: { db?: FirestoreLike; now?: Date } = {}): Promise<FaqQuestion[] | null> {
  const at = (opts.now ?? new Date()).toISOString();
  let found = false;
  const questions = await changeFaq(
    ctx,
    (list) => {
      if (!list.some((q) => q.id === id)) return null;
      found = true;
      return list.filter((q) => q.id !== id);
    },
    at,
    opts.db,
  );
  return found ? questions : null;
}
