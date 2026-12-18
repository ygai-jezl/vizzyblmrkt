import { z } from "zod";

/**
 * Application drafts (RAISE_APPLICATIONS_ENABLED): an accelerator's or grant's questions, pasted by
 * the founder, with an answer to each that Vizzy drafts in the chat or the team writes. One record
 * per application in the brand's `raise_docs` store, kind "application", beside its decks. YouGrow
 * never submits anything: the team copies each answer into the form. Pure and client safe.
 */

export const RAISE_APPLICATION_LIMITS = {
  /** Applications a brand can hold at once. */
  applications: 20,
  /** The most a list reads. */
  listed: 100,
  name: 80,
  questions: 30,
  question: 400,
  answer: 5000,
  /** A pasted block of questions. */
  paste: 15_000,
  /** The biggest limit a question can carry. */
  limit: 20_000,
  /** Answers Vizzy saves in one call. */
  answersPerCall: 10,
} as const;

const L = RAISE_APPLICATION_LIMITS;

export const RAISE_APPLICATION_ID = /^rap_[a-z0-9]{12}$/;
export const APPLICATION_QUESTION_ID = /^aq_[a-z0-9]{8}$/;
export const isRaiseApplicationId = (id: unknown): id is string => typeof id === "string" && RAISE_APPLICATION_ID.test(id);

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function randomId(prefix: string, n: number): string {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${prefix}${out}`;
}
export const newApplicationId = () => randomId("rap_", 12);
export const newQuestionId = () => randomId("aq_", 8);

export const LIMIT_UNITS = ["chars", "words"] as const;
export type LimitUnit = (typeof LIMIT_UNITS)[number];

/** A question's length limit, from its "(500)" or "(100 words)" on the pasted line. */
export const AnswerLimitSchema = z.object({ n: z.number().int().min(1).max(L.limit), unit: z.enum(LIMIT_UNITS) });
export type AnswerLimit = z.infer<typeof AnswerLimitSchema>;

export const ApplicationQuestionSchema = z.object({
  id: z.string().regex(APPLICATION_QUESTION_ID),
  q: z.string().min(1).max(L.question),
  limit: AnswerLimitSchema.optional(),
  answer: z.string().max(L.answer).optional(),
  /** "vizzy" for Vizzy's answer, else the member who wrote it. */
  by: z.string().max(128).optional(),
  /** When the answer was written. */
  at: z.string().max(40).optional(),
  /**
   * True when the answer held one of the brand's cap table figures when it was saved, or the cap
   * table couldn't be read whole to tell (RAISE_CAP_TABLE_ENABLED): brand search then holds the
   * question only, until the answer's words change. Never the figure.
   */
  capHeld: z.boolean().optional(),
});
export type ApplicationQuestion = z.infer<typeof ApplicationQuestionSchema>;

/**
 * A save's hold out of brand search (capHoldOf in src/lib/raise/capTable/applications.ts): whether a
 * new or changed answer is held (`decide`), whether an answer holds a figure this save read
 * (`matches`), whether this save read the cap table whole (`whole`), and whether a held answer whose
 * words changed still holds a figure that could be a cap table figure (`keeps`), whatever this save read.
 */
export interface CapHold {
  decide: (answer: string) => boolean;
  matches: (answer: string) => boolean;
  whole: boolean;
  keeps: (answer: string) => boolean;
  /**
   * True when no cap table is offered (the switch off, or no connection): nothing is weighed ahead
   * of a save, only what a held answer's changed words ask when they are saved (warmedHold).
   */
  idle?: true;
}

/** A function of some words that weighs each text once, then looks it up. */
const once = <T>(f: (s: string) => T): ((s: string) => T) => {
  const seen = new Map<string, T>();
  return (s) => {
    if (!seen.has(s)) seen.set(s, f(s));
    return seen.get(s) as T;
  };
};

/**
 * The same hold, each text weighed once, warmed with a save's words (`texts`) before its transaction
 * opens, so the work inside it is lookups only. Round 8 S8-6: rechecking 30 answers of 5,000
 * characters took about 2 seconds of CPU inside the transaction. A text the warm missed is weighed
 * when asked, so the result is the same either way.
 */
export function warmedHold(hold: CapHold, texts: Iterable<string>): CapHold {
  const warm: CapHold = { whole: hold.whole, decide: once(hold.decide), matches: once(hold.matches), keeps: once(hold.keeps) };
  for (const t of texts) {
    if (!t) continue;
    warm.matches(t);
    warm.keeps(t);
    warm.decide(t);
  }
  return warm;
}

/**
 * The words of every held answer in an application before a save: the hold goes with an answer's
 * words, not its question, so words moved to another question, or to one deleted and added again,
 * keep it (capFlagsOf). Pure.
 */
export const capHeldWordsOf = (questions: readonly Pick<ApplicationQuestion, "answer" | "capHeld">[], heldName?: string): ReadonlySet<string> =>
  new Set([...questions.flatMap((q) => (q.capHeld === true && q.answer ? [q.answer] : [])), ...(heldName ? [heldName] : [])]);

/**
 * Whether a save held an answer whose last entry in brand search may have had words: a question held
 * after the save that had words, not held, before it, whether its words changed or not, or words an
 * answer had, not held, before the save that an answer has, held, after it (moved to another
 * question). Brand search then drops the application's old entry before it embeds the question only
 * (indexApplicationAfterSave), so an embedding that fails never leaves the old words behind. Pure.
 */
export function capHeldIndexed(before: readonly QuestionHold[], after: readonly QuestionHold[]): boolean {
  const open = before.filter((q) => q.capHeld !== true && !!q.answer);
  const words = new Set(open.map((q) => q.answer));
  const ids = new Set(open.flatMap((q) => (q.id ? [q.id] : [])));
  return after.some((q) => q.capHeld === true && !!q.answer && (words.has(q.answer) || (!!q.id && ids.has(q.id))));
}
type QuestionHold = Pick<ApplicationQuestion, "answer" | "capHeld"> & { id?: string };

/**
 * An answer's hold flag after a save (one rule for every path). An unchanged answer keeps its hold,
 * and is held too when it holds a figure this save read. A change to the answer's words decides it
 * again: on a save that read the cap table whole, the new words decide alone, so a hold they don't
 * earn is lifted; on any other save (the cap table read in part or not at all, the connection gone or
 * the switch off), a held answer also stays held while its new words still hold a figure that could
 * be one, and words equal to any answer held before the save (`heldWords`, capHeldWordsOf), under any
 * question, stay held. With no hold to ask, a held answer stays held. Pure.
 */
export function capFlagsOf(
  before: Pick<ApplicationQuestion, "answer" | "capHeld"> | undefined,
  answer: string,
  hold: CapHold | undefined,
  heldWords?: ReadonlySet<string>,
): Pick<ApplicationQuestion, "capHeld"> {
  if (!answer) return {};
  const same = !!before && (before.answer ?? "") === answer;
  const kept = before?.capHeld === true && !hold?.whole && (hold ? hold.keeps(answer) : true);
  const carried = !hold?.whole && !!heldWords?.has(answer);
  const held = carried || (same ? before!.capHeld === true || !!hold?.matches(answer) : !!hold?.decide(answer) || kept);
  return held ? { capHeld: true } : {};
}

export const RaiseApplicationSchema = z.object({
  id: z.string().regex(RAISE_APPLICATION_ID),
  tenantId: z.string(),
  kind: z.literal("application"),
  name: z.string().min(1).max(L.name),
  questions: z.array(ApplicationQuestionSchema).max(L.questions),
  version: z.number().int().min(1),
  createdAt: z.string(),
  createdBy: z.string().max(128),
  updatedAt: z.string(),
  updatedBy: z.string().max(128),
  /**
   * True when the name holds a cap table figure, decided by the same rule as an answer (capFlagsOf)
   * when it is set and on each save (RAISE_CAP_TABLE_ENABLED): brand search then titles the
   * application "Application", never the name.
   */
  capNameHeld: z.boolean().optional(),
});
export type RaiseApplication = z.infer<typeof RaiseApplicationSchema>;

/**
 * The name's hold after a save, by the answers' rule (capFlagsOf): the name as it was and whether it
 * was held, and the name now. A name that is a held answer's words (`heldWords`), as a name keeps
 * them (one line, cut to its length), stays held on a save with no whole read too. Pure.
 */
export const capNameHeldOf = (before: Pick<RaiseApplication, "name" | "capNameHeld"> | undefined, name: string, hold: CapHold | undefined, heldWords?: ReadonlySet<string>): boolean =>
  capFlagsOf(before ? { answer: before.name, capHeld: before.capNameHeld } : undefined, name, hold, heldWords && new Set([...heldWords].map((w) => oneLine(w, L.name)))).capHeld === true;

export function parseRaiseApplication(raw: unknown): RaiseApplication | null {
  const r = RaiseApplicationSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/** One line of text, tidied: no line breaks or runs of spaces. */
export function oneLine(s: string, max: number): string {
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

/** An answer, tidied: Windows line breaks and trailing spaces gone, cut to the limit. */
export function cleanAnswer(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, ""))
    .join("\n")
    .trim()
    .slice(0, L.answer);
}

// A limit at the end of a line: "(500)", "(500 characters)", "(500 character limit)", "(max 300 words)",
// "(up to 300 words)", "[300 chars]", "(1,000 characters max)". Groups: the words before, the number, the unit.
const LIMIT_AT_END = /\s*[([]\s*((?:max(?:imum)?|up\s+to|limit)\.?:?\s*)?(\d[\d,]*)\s*(characters?|chars?|words?)?\s*(?:limit|max(?:imum)?\.?)?\s*[)\]]\s*$/i;
// "1. ", "2) ", "Q3: ", "- ", "* ", "• " at the start of a line: only with a space after, so "1.5 million users" keeps its number.
const NUMBERING = /^\s*(?:q(?:uestion)?\s*\d{1,3}\s*[.):]|\d{1,3}[.)]|[-*•·])(?:\s+|\s*$)/i;
// A year such as "(2019)" or "(2024)" is part of the question, not a limit of 2,019 characters.
const isBareYear = (m: RegExpExecArray) => !m[1] && !m[3] && /^\d{4}$/.test(m[2]!) && Number(m[2]) >= 1900 && Number(m[2]) <= 2100;

/** A pasted line as a question and its limit, or null when nothing is left. Pure. */
export function questionFromLine(line: string): { q: string; limit?: AnswerLimit } | null {
  let text = line.replace(NUMBERING, "");
  let limit: AnswerLimit | undefined;
  const m = LIMIT_AT_END.exec(text);
  if (m && !isBareYear(m)) {
    const n = Number(m[2]!.replace(/,/g, ""));
    if (Number.isInteger(n) && n >= 1 && n <= L.limit) {
      limit = { n, unit: /^w/i.test(m[3] ?? "") ? "words" : "chars" };
      text = text.slice(0, m.index);
    }
  }
  const q = oneLine(text, L.question);
  return q ? { q, ...(limit ? { limit } : {}) } : null;
}

/** Pasted questions, one per line, numbering taken off and each line's limit read. At most 30. Pure. */
export function questionsFromPaste(text: string): Array<{ q: string; limit?: AnswerLimit }> {
  return text
    .slice(0, L.paste)
    .split(/\r?\n/)
    .map(questionFromLine)
    .filter((x): x is { q: string; limit?: AnswerLimit } => x !== null)
    .slice(0, L.questions);
}

/** An answer's length in the unit its limit counts: characters (spaces count), or words. Pure. */
export function answerLength(answer: string, unit: LimitUnit = "chars"): number {
  if (unit === "words") return answer.trim() ? answer.trim().split(/\s+/).length : 0;
  return Array.from(answer).length;
}

/** True when an answer is over its question's limit. Pure. */
export function overLimit(answer: string, limit: AnswerLimit | undefined): boolean {
  return !!limit && answerLength(answer, limit.unit) > limit.n;
}

/**
 * Questions most applications ask, in our own words, offered when an application has none yet.
 * Never any accelerator's own form: the founder pastes theirs.
 */
export const STARTER_QUESTIONS: readonly string[] = [
  "What does your company do, in a sentence or two?",
  "Who are your customers, and what problem do you solve for them?",
  "Where are you today: building, launched or selling?",
  "What numbers show it's working?",
  "Who is on the team, and why are you the people to build this?",
  "Who else solves this problem, and how are you different?",
  "Why is now the right time for this?",
  "How much are you raising, and what will it pay for?",
];

/** What a person's answer is checked for, and what Vizzy is told after it saves one. */
export const WARNING_CODES = ["figures", "over_limit", "gap", "dashes", "ai_tells"] as const;
export type WarningCode = (typeof WARNING_CODES)[number];
export interface AnswerWarning {
  code: WarningCode;
  text: string;
}

/** Who wrote an answer, as the page says it. */
export type AnsweredBy = "Vizzy" | "You" | "A teammate";

export interface QuestionView {
  id: string;
  q: string;
  limit: AnswerLimit | null;
  answer: string;
  by: AnsweredBy | null;
  at: string | null;
  /** The answer's length in its limit's unit (characters with no limit). */
  length: number;
  warnings: AnswerWarning[];
}

/**
 * The connected cap table for a whole application (RAISE_CAP_TABLE_ENABLED): `later`, not read yet,
 * so the page asks for it (ApplicationCapTable); `read`, its figures, each labelled with the tool
 * and the day it is as of; `unread`, why there are none, and whether asking again may help.
 */
/** The cap table as an application shows it: `line` on a read says some of it couldn't be read. */
export type ApplicationCapState = { state: "later" } | { state: "read"; figures: string[]; line?: string } | { state: "unread"; line: string; again: boolean };

export interface ApplicationView {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
  questions: QuestionView[];
  answered: number;
  /** The connected cap table, offered once for the whole application. Absent when there is nothing to offer. */
  capTable?: ApplicationCapState;
}

/** The cap table for an application, which its page asks for after it opens, with each answer checked against it. */
export interface ApplicationCapTable {
  /** The version the answers were checked against: the page uses those checks only while it shows that version. */
  version: number;
  capTable: ApplicationCapState | { state: "none" };
  questions: Array<Pick<QuestionView, "id" | "warnings">>;
}

export interface ApplicationSummary {
  id: string;
  name: string;
  total: number;
  answered: number;
  updatedAt: string;
}

export const answeredCount = (questions: readonly Pick<ApplicationQuestion, "answer">[]): number => questions.filter((q) => (q.answer ?? "").trim()).length;

export const summaryOf = (a: RaiseApplication): ApplicationSummary => ({ id: a.id, name: a.name, total: a.questions.length, answered: answeredCount(a.questions), updatedAt: a.updatedAt });

/** Every answer, each under its question, for Copy all. Unanswered questions are left out. Pure. */
export function allAnswersText(questions: readonly Pick<QuestionView, "q" | "answer">[]): string {
  return questions
    .filter((q) => q.answer.trim())
    .map((q) => `${q.q}\n${q.answer.trim()}`)
    .join("\n\n");
}
