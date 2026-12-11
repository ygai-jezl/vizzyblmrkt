import { createHash } from "node:crypto";
import { faqQuestionFor, answerFaqQuestion, questionKey, readFaq, type FaqQuestion } from "@/lib/raise/said/faq";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { approvedAnswer } from "./pack";
import { DECLINE_KINDS, ROOM_CHAT_LIMITS as L, ROOM_QUESTION_ID, type DeclineKind, type RoomOutcome, type RoomQuestion } from "./types";

/**
 * Ask the room's questions for the team (ROOM_QUESTIONS_ENABLED), only through forTenant(ctx). Every
 * change is one transaction on the question's own row (claim), so two people never write over each
 * other, and a row another brand holds is never found.
 *
 * - A person's questions are read by equality on personId (no composite index), newest first.
 * - Review and the month's counts read the brand's newest questions, (tenantId, createdAt desc).
 * - Answer it: a team member's own words go on the row, shown under the question on the investor's
 *   room page, and into the FAQ as a person's answer, so Ask the room can answer the next investor.
 *   The FAQ question is the one with the same words, or a new one; the row keeps its id (faqId), so
 *   one question is counted in the FAQ once. Only for a question it couldn't answer.
 * - Right or Wrong on an answer it gave, kept on the row, never shown to the investor.
 * - Not now takes a question it couldn't answer out of Review; it stays on their page.
 * - Vizzy's draft for a question it couldn't answer goes on its FAQ question as Vizzy's, never over a
 *   person's answer, and is used only once a person accepts it.
 * Nothing here is ever shown to another investor, and a person's erase deletes their rows.
 */

const DAY_MS = 86_400_000;

export interface QuestionDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const nowOf = (deps: QuestionDeps) => deps.now?.() ?? new Date();
const repoOf = (ctx: TenantContext, deps: QuestionDeps) => forTenant(ctx, deps.db).roomQuestions;

/** A question it couldn't answer: passed on, or over a cap. Answer it and Review are for these. */
export const UNANSWERED: readonly RoomOutcome[] = ["handed_off", "capped"];
export const isUnanswered = (q: Pick<RoomQuestion, "outcome">) => UNANSWERED.includes(q.outcome);

/** A person's questions, newest first: at most ROOM_CHAT_LIMITS.personRead read, by equality only. */
export async function readPersonQuestions(ctx: TenantContext, personId: string, deps: QuestionDeps = {}): Promise<{ rows: RoomQuestion[]; capped: boolean }> {
  const rows = await repoOf(ctx, deps).find({ where: [["personId", "==", personId]], limit: L.personRead });
  return { rows: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), capped: rows.length >= L.personRead };
}

/** The brand's questions since `from`, newest first, at most ROOM_CHAT_LIMITS.recentRead. */
export async function readRecentQuestions(ctx: TenantContext, from: Date, deps: QuestionDeps = {}): Promise<RoomQuestion[]> {
  return repoOf(ctx, deps).find({ where: [["createdAt", ">=", from.toISOString()]], orderBy: [["createdAt", "desc"]], limit: L.recentRead });
}

export async function readRoomQuestion(ctx: TenantContext, id: string, deps: QuestionDeps = {}): Promise<RoomQuestion | null> {
  if (!ROOM_QUESTION_ID.test(id)) return null;
  return repoOf(ctx, deps).getById(id).catch(() => null);
}

/** The first FAQ question an answer quoted, else null. Pure. */
export const quotedFaq = (q: Pick<RoomQuestion, "outcome" | "sources">): string | null => (q.outcome === "answered" ? (q.sources.find((s) => s.kind === "faq" && s.faq)?.faq ?? null) : null);

/** Whether an answer it gave rests on the deck. Pure. */
export const fromDeck = (q: Pick<RoomQuestion, "outcome" | "sources">) => q.outcome === "answered" && q.sources.some((s) => s.kind === "deck");

/**
 * The FAQ question a room question belongs to: the one it joined, the one its answer quoted, else the
 * one with the same words. Null when none. Pure.
 */
export function faqOf(q: Pick<RoomQuestion, "faqId" | "outcome" | "sources" | "question">, faq: readonly FaqQuestion[]): FaqQuestion | null {
  const byId = (id: string | null | undefined) => (id ? (faq.find((f) => f.id === id) ?? null) : null);
  const key = questionKey(q.question);
  return byId(q.faqId) ?? byId(quotedFaq(q)) ?? (key ? (faq.find((f) => questionKey(f.q) === key) ?? null) : null);
}

// --- What the team does with one question -------------------------------------------------------

export type QuestionError = "not_found" | "not_answered" | "unanswered_only" | "faq_full" | "empty" | "long" | "answered_by_person";
type Done = { ok: true; row: RoomQuestion } | { ok: false; error: QuestionError };

/** Claim the row, run `plan` on its freshest state; a QuestionError from plan refuses with nothing written. */
async function change(ctx: TenantContext, id: string, plan: (row: RoomQuestion) => Partial<RoomQuestion> | QuestionError, deps: QuestionDeps): Promise<Done> {
  if (!ROOM_QUESTION_ID.test(id)) return { ok: false, error: "not_found" };
  let refused: QuestionError | null = null;
  const row = await repoOf(ctx, deps)
    .claim(id, (current) => {
      const p = plan(current);
      if (typeof p === "string") {
        refused = p;
        return null;
      }
      return p as Partial<Omit<RoomQuestion, "id" | "tenantId">>;
    })
    .catch(() => null);
  if (refused) return { ok: false, error: refused };
  return row ? { ok: true, row } : { ok: false, error: "not_found" };
}

/**
 * The FAQ question a room question joins: the one it joined before (when it is still there), else the
 * one with the same words, or a new one. Counted in the FAQ only the first time it joins.
 */
async function joinFaq(ctx: TenantContext, row: RoomQuestion, deps: QuestionDeps): Promise<FaqQuestion | "faq_full" | null> {
  const now = nowOf(deps);
  if (row.faqId) {
    const kept = (await readFaq(ctx, deps.db)).find((f) => f.id === row.faqId);
    if (kept) return kept;
  }
  const f = await faqQuestionFor(ctx, row.question, { count: !row.faqId, db: deps.db, now });
  if (f) return f;
  // Nothing left of the words (only a link or an email address): no FAQ question, and that's fine.
  return row.question.replace(/\S+@\S+\.\S+/g, "").replace(/https?:\/\/\S+/gi, "").trim() ? "faq_full" : null;
}

/**
 * Answer it, on a question it couldn't answer: the team member's own words under the question on the
 * investor's room page, and on its FAQ question as theirs. Answering again changes both.
 */
export async function answerRoomQuestion(ctx: TenantContext, id: string, raw: string, deps: QuestionDeps = {}): Promise<Done> {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return { ok: false, error: "empty" };
  if (text.length > L.answer) return { ok: false, error: "long" };
  const row = await readRoomQuestion(ctx, id, deps);
  if (!row) return { ok: false, error: "not_found" };
  if (!isUnanswered(row)) return { ok: false, error: "unanswered_only" };
  const faq = await joinFaq(ctx, row, deps);
  if (faq === "faq_full") return { ok: false, error: "faq_full" };
  const at = nowOf(deps).toISOString();
  const by = ctx.userId ?? "unknown";
  if (faq) await answerFaqQuestion(ctx, { id: faq.id, answer: text, by }, { db: deps.db, now: nowOf(deps) });
  return change(ctx, id, (current) => (isUnanswered(current) ? { ...(faq ? { faqId: faq.id } : {}), answer: { text, by, at } } : "unanswered_only"), deps);
}

/** Right, Wrong or neither (null) on an answer it gave. */
export async function setRoomVerdict(ctx: TenantContext, id: string, verdict: "right" | "wrong" | null, deps: QuestionDeps = {}): Promise<Done> {
  const at = nowOf(deps).toISOString();
  return change(
    ctx,
    id,
    (current) => {
      if (current.outcome !== "answered") return "not_answered";
      return { verdict: verdict ? { right: verdict === "right", by: ctx.userId ?? "unknown", at } : null };
    },
    deps,
  );
}

/** Not now: a question it couldn't answer leaves Review. It stays on the person's page. */
export async function setRoomQuestionAside(ctx: TenantContext, id: string, deps: QuestionDeps = {}): Promise<Done> {
  const at = nowOf(deps).toISOString();
  return change(ctx, id, (current) => (isUnanswered(current) ? { notNow: { by: ctx.userId ?? "unknown", at } } : "unanswered_only"), deps);
}

/**
 * Vizzy's draft for a question it couldn't answer: on its FAQ question, marked as Vizzy's, so it is
 * used only once a person accepts it. Never over a person's answer. The caller checks the words.
 */
export async function draftRoomAnswer(ctx: TenantContext, id: string, answer: string, deps: QuestionDeps & { made?: LoopStamp | null } = {}): Promise<{ ok: true; faq: FaqQuestion } | { ok: false; error: QuestionError }> {
  const row = await readRoomQuestion(ctx, id, deps);
  if (!row) return { ok: false, error: "not_found" };
  if (!isUnanswered(row)) return { ok: false, error: "unanswered_only" };
  const faq = await joinFaq(ctx, row, deps);
  if (faq === "faq_full") return { ok: false, error: "faq_full" };
  if (!faq) return { ok: false, error: "empty" };
  if (approvedAnswer(faq)) return { ok: false, error: "answered_by_person" };
  const r = await answerFaqQuestion(ctx, { id: faq.id, answer, by: "vizzy", made: deps.made ?? null }, { db: deps.db, now: nowOf(deps) });
  const saved = r?.find((f) => f.id === faq.id);
  if (!saved) return { ok: false, error: "not_found" };
  if (!row.faqId) await change(ctx, id, (current) => ({ faqId: current.faqId ?? faq.id }), deps);
  return { ok: true, faq: saved };
}

// --- Counts -------------------------------------------------------------------------------------

export interface RoomCounts {
  month: string;
  asked: number;
  answered: number;
  notAnswered: number;
  turnedDown: number;
  overCap: number;
  byKind: Partial<Record<DeclineKind, number>>;
  right: number;
  wrong: number;
  /** More questions this month than one read holds: the numbers are at least these. */
  capped: boolean;
}

/** The month's numbers (UTC), from its questions. Pure. */
export function countQuestions(rows: readonly Pick<RoomQuestion, "outcome" | "declineKind" | "verdict" | "createdAt">[], month: string, capped = false): RoomCounts {
  const out: RoomCounts = { month, asked: 0, answered: 0, notAnswered: 0, turnedDown: 0, overCap: 0, byKind: {}, right: 0, wrong: 0, capped };
  for (const r of rows) {
    if (!r.createdAt.startsWith(month)) continue;
    out.asked += 1;
    if (r.outcome === "answered") out.answered += 1;
    else if (r.outcome === "handed_off") out.notAnswered += 1;
    else if (r.outcome === "capped") out.overCap += 1;
    else if (r.outcome === "declined") {
      out.turnedDown += 1;
      const k = r.declineKind && DECLINE_KINDS.includes(r.declineKind) ? r.declineKind : null;
      if (k) out.byKind[k] = (out.byKind[k] ?? 0) + 1;
    }
    if (r.verdict?.right) out.right += 1;
    else if (r.verdict) out.wrong += 1;
  }
  return out;
}

export async function roomCounts(ctx: TenantContext, deps: QuestionDeps = {}): Promise<RoomCounts> {
  const now = nowOf(deps);
  const month = now.toISOString().slice(0, 7);
  const rows = await readRecentQuestions(ctx, new Date(`${month}-01T00:00:00.000Z`), deps);
  return countQuestions(rows, month, rows.length >= L.recentRead);
}

// --- Asked by three -----------------------------------------------------------------------------

export const ASKED_BY_THREE = { min: 3, days: 30 } as const;

export interface AskedGroup {
  /** "f:<FAQ question id>", or "q:<hash of the words>" for questions in no FAQ question. */
  key: string;
  faqId: string | null;
  /** Different room links (investors) that asked it in the window. */
  links: number;
  /** The newest question's id in the group, to show its words while the FAQ has none. */
  newestId: string;
}

const wordsKey = (q: string) => `q:${createHash("sha256").update(`room_q|${questionKey(q)}`).digest("hex").slice(0, 16)}`;

/**
 * The same question from three or more investors (different room links) in the last 30 days that the
 * deck doesn't answer: questions in one FAQ question (the one they joined, the one their answer
 * quoted, or the one with the same words) are the same; questions in none are the same when their
 * words are (sameQuestion). A question it answered from the deck never counts; nor does one turned
 * down, or one that tried to give orders. Most asked first. Pure.
 */
export function askedByThree(rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], now: Date): AskedGroup[] {
  const from = new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS).toISOString();
  const groups = new Map<string, { faqId: string | null; links: Set<string>; newest: RoomQuestion }>();
  for (const r of rows) {
    if (r.createdAt < from || r.outcome === "declined" || r.trick || fromDeck(r)) continue;
    const f = faqOf(r, faq);
    const key = f ? `f:${f.id}` : questionKey(r.question) ? wordsKey(r.question) : null;
    if (!key) continue;
    const g = groups.get(key) ?? { faqId: f?.id ?? null, links: new Set<string>(), newest: r };
    g.links.add(r.roomLinkId);
    if (r.createdAt > g.newest.createdAt) g.newest = r;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .filter(([, g]) => g.links.size >= ASKED_BY_THREE.min)
    .map(([key, g]) => ({ key, faqId: g.faqId, links: g.links.size, newestId: g.newest.id }))
    .sort((a, b) => b.links - a.links || a.key.localeCompare(b.key));
}
