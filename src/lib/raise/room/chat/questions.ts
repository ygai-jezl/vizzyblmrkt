import { createHash } from "node:crypto";
import { answerFaqFor, countFaqQuestion, questionKey, undoFaqAnswer, type FaqQuestion } from "@/lib/raise/said/faq";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { DECLINE_KINDS, ROOM_CHAT_LIMITS as L, ROOM_QUESTION_ID, type DeclineKind, type RoomOutcome, type RoomQuestion } from "./types";

/**
 * Ask the room's questions for the team (ROOM_QUESTIONS_ENABLED), only through forTenant(ctx). Every
 * change to a question is one transaction on its own row (claim), so two people never write over each
 * other, and a row another brand holds is never found.
 *
 * - A person's questions are read newest first, (tenantId, personId, createdAt desc).
 * - Review and the month's counts read the brand's newest questions, (tenantId, createdAt desc).
 * - Answer it: a team member's own words go on the row, shown under the question on the investor's
 *   room page while that link is theirs. Into the FAQ only in the words the team member confirms
 *   (offered without the person's name, firm, email, link or phone number), never for a question that
 *   tried to give the chat orders, and never over an FAQ answer someone changed since they looked.
 *   The row is joined to the FAQ question in the same transaction that keeps the answer, and the FAQ
 *   counts it only when that transaction joined it, so a retry never counts twice.
 * - Right or Wrong on an answer it gave, kept on the row, never shown to the investor.
 * - Not now takes a question it couldn't answer out of Review; it stays on their page.
 * - Vizzy's draft goes on the row for a team member to check in Answer it; never into the FAQ by itself.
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

/** A person's questions, newest first: at most ROOM_CHAT_LIMITS.personRead. */
export async function readPersonQuestions(ctx: TenantContext, personId: string, deps: QuestionDeps = {}): Promise<{ rows: RoomQuestion[]; capped: boolean }> {
  const rows = await repoOf(ctx, deps).find({ where: [["personId", "==", personId]], orderBy: [["createdAt", "desc"]], limit: L.personRead });
  return { rows, capped: rows.length >= L.personRead };
}

/** The brand's questions since `from`, newest first, at most ROOM_CHAT_LIMITS.recentRead. */
export async function readRecentQuestions(ctx: TenantContext, from: Date, deps: QuestionDeps = {}): Promise<RoomQuestion[]> {
  return repoOf(ctx, deps).find({ where: [["createdAt", ">=", from.toISOString()]], orderBy: [["createdAt", "desc"]], limit: L.recentRead });
}

export async function readRoomQuestion(ctx: TenantContext, id: string, deps: QuestionDeps = {}): Promise<RoomQuestion | null> {
  if (!ROOM_QUESTION_ID.test(id)) return null;
  return repoOf(ctx, deps).getById(id).catch(() => null);
}

/** The first FAQ question an answer quoted, else null: where a Wrong points. Pure. */
export const quotedFaq = (q: Pick<RoomQuestion, "outcome" | "sources">): string | null => (q.outcome === "answered" ? (q.sources.find((s) => s.kind === "faq" && s.faq)?.faq ?? null) : null);

/** Whether an answer it gave rests on the deck. Pure. */
export const fromDeck = (q: Pick<RoomQuestion, "outcome" | "sources">) => q.outcome === "answered" && q.sources.some((s) => s.kind === "deck");

/** Whether an answer it gave rests on Your story, at the top of the room page (RAISE_ROOM_STORY_ENABLED). Pure. */
export const fromStory = (q: Pick<RoomQuestion, "outcome" | "sources">) => q.outcome === "answered" && q.sources.some((s) => s.kind === "story");

/**
 * The FAQ question a room question is the same as: the one it joined, else the one with the same
 * words (sameQuestion). Never the one an answer quoted: one FAQ answer can answer different questions.
 * Null when none. Pure.
 */
export function faqOf(q: Pick<RoomQuestion, "faqId" | "question">, faq: readonly FaqQuestion[]): FaqQuestion | null {
  const joined = q.faqId ? faq.find((f) => f.id === q.faqId) : undefined;
  if (joined) return joined;
  const key = questionKey(q.question);
  return key ? (faq.find((f) => questionKey(f.q) === key) ?? null) : null;
}

// --- The FAQ wording Answer it offers -------------------------------------------------------------

const EMAIL = /\S+@\S+\.\S+/g;
const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
/**
 * A phone number by its shape, never a run of years or grouped figures: a leading + and at least 7
 * digits; a number starting 0 in groups (07700 900123, 020 7946 0958); or (555) 010-0199 and
 * 555-010-0199.
 */
const PHONES = [/\+\s?\d(?:[\s().-]*\d){6,}/g, /\(\d{3}\)\s?\d{3}[\s.-]\d{4}\b/g, /\b\d{3}[.-]\d{3}[.-]\d{4}\b/g, /(?<![\d,.()-])0\d{2,4}(?:[\s.-]\d{3,6}){1,2}(?![\d,.])/g];
/**
 * Words a name or a firm's name can share with an ordinary question ("Will the price go up?", "use the
 * seed fund"): never taken out alone, only as part of the whole name. Lower case.
 */
const COMMON = new Set(
  (
    "a an and are as at be best bill black brown by can capital chase do does early east fair field first for fund funds general global go gold grant green he hi if me my no or so up us " +
    "group growth has have hill holdings hope how in invest investment investments investors is it joy king labs lake long make mark may more new " +
    "next north of on one park partner partners price rich river rose seed short sky south stage stone the to venture ventures was we west what when " +
    "where white who why will with wood young your"
  ).split(" "),
);
const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (x: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(x)}(?:'s|’s|'|’)?(?=$|[^\\p{L}\\p{N}])`, "giu");

/**
 * The words Answer it offers for the FAQ: the question without an email address, a link, a phone
 * number, or the person's own names or firm (`names`): each name of two words or more as written, and
 * each word of 2 letters or more that isn't an ordinary word too (COMMON), any case, with a possessive,
 * so Jo, Ed, Al, Li, Wu and Yu go.
 * So "Will Price" goes, but never "Will the price go up"; "Meadow Seed Fund" goes, but never "the seed
 * fund". The team member checks and confirms them; nothing goes into the FAQ without that. Pure.
 */
export function faqWording(question: string, names: readonly (string | null | undefined)[]): string {
  let out = question.replace(EMAIL, " ").replace(LINK, " ");
  for (const p of PHONES) out = out.replace(p, " ");
  const given = names.map((n) => n?.trim().replace(/\s+/g, " ") ?? "").filter(Boolean);
  const whole = given.filter((n) => n.includes(" "));
  const parts = given.flatMap((n) => n.split(" ")).filter((x) => x.length >= 2 && !COMMON.has(x.toLowerCase()));
  for (const n of [...new Set([...whole, ...parts])].sort((a, b) => b.length - a.length)) out = out.replace(word(n), "$1 ");
  const tidy = out
    .replace(/\s+([,.?!;:])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/^[\s,.;:!-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return asQuestion(tidy).slice(0, 200);
}

// --- What's left once a name is out ---------------------------------------------------------------

/**
 * Words an opening greeting or introduction is made of once a name is out ("Hi, here:", "I'm from.",
 * "Dear team,", "this is", "my name is", "quick question:"). A leading clause made only of these,
 * ending in , . : ; ! or a spaced hyphen, goes; never one ending in a question mark, one with any other
 * word ("Hello Fresh,"), or one that starts like a question ("Is this, or is that").
 */
const FILLER = new Set(
  (
    "hi hello hey hiya dear greetings good morning afternoon evening there team all everyone folks here from this is it's its " +
    "i'm im i am at with of my name name's and me again just a quick question one small"
  ).split(" "),
);
/** A clause that starts like a question is part of it, never an opening. */
const ASKS = new Set("is are am was were do does did can could will would should shall may might must has have had what how why when where who whom whose which".split(" "));
const OPENING = /^\s*([^,.:;!?\u2013\u2014-]*?)\s*(?:[,.:;!]+|\s-\s)\s*/u;
/**
 * A sign off after the question, and nothing else after it: "Thanks!", "Many thanks,", "Thanks in
 * advance", "Thank you", "Cheers", "Best,", "Best regards", "Kind regards", "All the best". Never a tail
 * with a question mark, and never "Best case and worst case?" or "Thanks to it, is runway...".
 */
const SIGN_OFF =
  /([?.!])\s+(?:(?:best|kind|warm|warmest)\s+(?:regards|wishes)|regards|all the best|best\s*,|many thanks|thanks(?:\s+(?:again|in advance|so much|a lot))?|thank you(?:\s+(?:again|in advance|so much))?|cheers)[\s,.!]*$/iu;

/**
 * The words as a question: an opening greeting or introduction that the names left empty goes, a
 * sign off after the question goes, and the first letter is a capital unless the first word has its
 * own ("iPhone"). Words that are part of the question never go, and a message that is only a greeting
 * stays as it was for the team to word. Pure.
 */
function asQuestion(text: string): string {
  let out = text.replace(SIGN_OFF, "$1");
  for (let i = 0; i < 4; i++) {
    const m = OPENING.exec(out);
    if (!m) break;
    const words = m[1]!.toLowerCase().replace(/\u2019/g, "'").split(/\s+/).filter(Boolean);
    if (words.length && ASKS.has(words[0]!)) break;
    if (!words.every((w) => FILLER.has(w))) break;
    const rest = out.slice(m[0].length);
    if (!rest.trim()) break;
    out = rest;
  }
  const first = out.split(/\s/)[0] ?? "";
  return out && !/\p{Lu}/u.test(first.slice(1)) ? out.charAt(0).toUpperCase() + out.slice(1) : out;
}

// --- What the team does with one question -------------------------------------------------------

export type QuestionError = "not_found" | "not_answered" | "unanswered_only" | "faq_full" | "empty" | "long" | "stale" | "faq_exists" | "trick";
/** An FAQ question as it is now, handed back with "stale" or "faq_exists" so the team member can see it and send again. */
export type FaqNow = Pick<FaqQuestion, "id" | "q" | "answer">;
type Done = { ok: true; row: RoomQuestion } | { ok: false; error: QuestionError; existing?: FaqNow };

/** Claim the row and run `plan` on its freshest state; a QuestionError from plan refuses with nothing written. */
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

export interface AnswerInput {
  answer: string;
  /** The FAQ question's words the team member confirmed; empty: their room page only, not the FAQ. */
  faqQuestion?: string | null;
  /** The FAQ question they were shown and its answer (null for none): a different answer now refuses with "stale". */
  faqSeen?: { id: string; answer: string | null } | null;
}

/**
 * Answer it, on a question it couldn't answer: the team member's own words under the question on the
 * investor's room page, and, in the words they confirmed, on its FAQ question as theirs. Answering
 * again changes both. A question that tried to give the chat orders is answered on their page only.
 */
export async function answerRoomQuestion(ctx: TenantContext, id: string, input: AnswerInput, deps: QuestionDeps = {}): Promise<Done> {
  const text = input.answer.replace(/\r\n?/g, "\n").trim();
  if (!text) return { ok: false, error: "empty" };
  if (text.length > L.answer) return { ok: false, error: "long" };
  const row = await readRoomQuestion(ctx, id, deps);
  if (!row) return { ok: false, error: "not_found" };
  if (!isUnanswered(row)) return { ok: false, error: "unanswered_only" };
  const wording = input.faqQuestion?.trim() ?? "";
  if (wording && row.trick) return { ok: false, error: "trick" };
  const now = nowOf(deps);
  const by = ctx.userId ?? "unknown";
  let faq: Extract<Awaited<ReturnType<typeof answerFaqFor>>, { ok: true }> | null = null;
  if (wording) {
    const r = await answerFaqFor(ctx, { joinedId: row.faqId ?? null, wording, answer: text, by, expect: input.faqSeen ?? null }, { db: deps.db, now });
    if (!r.ok) return { ok: false, error: r.error, ...("existing" in r ? { existing: r.existing } : {}) };
    faq = r;
  }
  // The answer and the join in one transaction on the row. The FAQ counts the question only through
  // this outcome: one more on an existing FAQ question when this request joined it, and a new FAQ
  // question kept only when it did. A row erased, or answered by Ask the room, meanwhile undoes the
  // FAQ write.
  let joinedNow = false;
  let joinedElsewhere = false;
  const done = await change(
    ctx,
    id,
    (current) => {
      if (!isUnanswered(current)) return "unanswered_only";
      joinedNow = !!faq && !current.faqId;
      joinedElsewhere = !!faq && !!current.faqId && current.faqId !== faq.question.id;
      return { ...(joinedNow ? { faqId: faq!.question.id } : {}), answer: { text, by, at: now.toISOString() } };
    },
    deps,
  );
  if (faq) {
    const write = { id: faq.question.id, answer: text, count: faq.question.count, created: faq.created, previous: faq.previous };
    if (!done.ok || (faq.created && !joinedNow) || joinedElsewhere) await undoFaqAnswer(ctx, write, { db: deps.db, now });
    else if (joinedNow && !faq.created) await countFaqQuestion(ctx, faq.question.id, { db: deps.db, now });
  }
  return done;
}

/** Right, Wrong or neither (null) on an answer it gave. */
export async function setRoomVerdict(ctx: TenantContext, id: string, verdict: "right" | "wrong" | null, deps: QuestionDeps = {}): Promise<Done> {
  const at = nowOf(deps).toISOString();
  return change(ctx, id, (current) => (current.outcome !== "answered" ? "not_answered" : { verdict: verdict ? { right: verdict === "right", by: ctx.userId ?? "unknown", at } : null }), deps);
}

/** Not now: a question it couldn't answer leaves Review. It stays on the person's page. */
export async function setRoomQuestionAside(ctx: TenantContext, id: string, deps: QuestionDeps = {}): Promise<Done> {
  const at = nowOf(deps).toISOString();
  return change(ctx, id, (current) => (isUnanswered(current) ? { notNow: { by: ctx.userId ?? "unknown", at } } : "unanswered_only"), deps);
}

/**
 * Vizzy's draft for a question it couldn't answer: kept on the row, for a team member to check and
 * send in Answer it. Never into the FAQ by itself, never for a question that tried to give orders, and
 * never once a team member answered. The caller checks the words.
 */
export async function draftRoomAnswer(ctx: TenantContext, id: string, answer: string, deps: QuestionDeps & { made?: LoopStamp | null } = {}): Promise<Done> {
  const text = answer.trim().slice(0, L.answer);
  if (!text) return { ok: false, error: "empty" };
  const at = nowOf(deps).toISOString();
  return change(
    ctx,
    id,
    (current) => {
      if (!isUnanswered(current) || current.answer) return "unanswered_only";
      if (current.trick) return "trick";
      return { draft: { text, at, ...(deps.made ? { made: deps.made as unknown as Record<string, unknown> } : {}) } };
    },
    deps,
  );
}

// --- Counts -------------------------------------------------------------------------------------

export interface RoomCounts {
  month: string;
  asked: number;
  answered: number;
  notAnswered: number;
  turnedDown: number;
  overCap: number;
  /** Of the not answered and over a cap ones, how many the team answered on their page. Ask the room's own answers stay in `answered`. */
  teamAnswered: number;
  byKind: Partial<Record<DeclineKind, number>>;
  right: number;
  wrong: number;
  /** More questions this month than one read holds: the numbers are at least these. */
  capped: boolean;
}

/** The month's numbers (UTC), from its questions. Pure. */
export function countQuestions(rows: readonly Pick<RoomQuestion, "outcome" | "declineKind" | "verdict" | "createdAt" | "answer">[], month: string, capped = false): RoomCounts {
  const out: RoomCounts = { month, asked: 0, answered: 0, notAnswered: 0, turnedDown: 0, overCap: 0, teamAnswered: 0, byKind: {}, right: 0, wrong: 0, capped };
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
    if ((r.outcome === "handed_off" || r.outcome === "capped") && r.answer) out.teamAnswered += 1;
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

export const ASKED_BY_THREE = { min: 3, days: 30, words: 20 } as const;

export interface AskedGroup {
  /** "f:<FAQ question id>", or "q:<hash of the words>" for questions in no FAQ question. */
  key: string;
  faqId: string | null;
  /** The hash of each different wording in the group, so a card is known again whichever way it is keyed. */
  words: string[];
  /** Different investors (people) that asked it in the window: a new link is the same investor. */
  people: number;
  /** The newest question's id in the group, to show its words and for Vizzy to read it. */
  newestId: string;
}

/** A question's words as a hash, never the words. */
export const wordsHash = (q: string) => createHash("sha256").update(`room_q|${questionKey(q)}`).digest("hex").slice(0, 16);

/**
 * Whether a question counts toward Asked by three: one it couldn't answer, or answered other than from
 * the deck or from Your story, which starts from the deck's own headlines and is on every page. Pure.
 */
export const countsTowardThree = (r: Pick<RoomQuestion, "outcome" | "sources" | "trick" | "cap">) => r.outcome !== "declined" && !r.trick && r.cap !== "link" && !fromDeck(r) && !fromStory(r);

/**
 * The same question from three or more investors (different people) in the last 30 days that the deck
 * doesn't answer: questions joined to one FAQ question, or with its words, are the same; questions in
 * none are the same when their words are (sameQuestion). A question answered from the deck, or from
 * Your story, never counts; nor does one turned down, one over its link's cap, or one that tried to give orders. Most
 * asked first. Pure.
 */
export function askedByThree(rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], now: Date): AskedGroup[] {
  const from = new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS).toISOString();
  const groups = new Map<string, { faqId: string | null; people: Set<string>; words: Set<string>; newest: RoomQuestion }>();
  for (const r of rows) {
    if (r.createdAt < from || !countsTowardThree(r) || !questionKey(r.question)) continue;
    const f = faqOf(r, faq);
    const hash = wordsHash(r.question);
    const key = f ? `f:${f.id}` : `q:${hash}`;
    const g = groups.get(key) ?? { faqId: f?.id ?? null, people: new Set<string>(), words: new Set<string>(), newest: r };
    g.people.add(r.personId);
    g.words.add(hash);
    if (f) g.words.add(wordsHash(f.q));
    if (r.createdAt > g.newest.createdAt) g.newest = r;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .filter(([, g]) => g.people.size >= ASKED_BY_THREE.min)
    .map(([key, g]) => ({ key, faqId: g.faqId, words: [...g.words].slice(0, ASKED_BY_THREE.words), people: g.people.size, newestId: g.newest.id }))
    .sort((a, b) => b.people - a.people || a.key.localeCompare(b.key));
}

/** What a person's export holds of one question: never the team's internal marks or who on the team did what. Pure. */
export function roomQuestionForExport(r: RoomQuestion): Record<string, unknown> {
  const { verdict: _v, notNow: _n, draft: _d, faqId: _f, answer, ttlAt: _t, tenantId: _tenant, ...rest } = r;
  return { ...rest, ...(answer?.text ? { answer: { text: answer.text, at: answer.at } } : {}) };
}
