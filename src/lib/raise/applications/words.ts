import type { AnswerLimit } from "./types";

/**
 * Every string people see on Content › Raise kit › Applications, its pages, Vizzy's card and the
 * help page, in one place so the help page quotes the screen. House style: no dashes, no AI tells.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Dec", or "" for a date that doesn't read. */
export function shortDay(iso: string | null | undefined): string {
  const d = new Date(iso ?? "");
  return Number.isNaN(d.getTime()) ? "" : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const limitWords = (limit: AnswerLimit) => `${limit.n.toLocaleString("en-GB")} ${limit.unit === "words" ? "words" : "characters"}`;

export const APPLICATION_WORDS = {
  tab: "Applications",
  heading: "Applications",
  /** The tab's lead line: it offers Vizzy's drafts only while Vizzy can answer applications. */
  lead: (vizzy: boolean) =>
    vizzy
      ? "Paste an accelerator's or grant's questions, ask Vizzy to draft answers from your deck and numbers, check them, then copy each one into the form. YouGrow never submits anything."
      : "Paste an accelerator's or grant's questions, write an answer to each and check it, then copy each one into the form. YouGrow never submits anything.",
  newApplication: "New application",
  nameLabel: "Programme name",
  namePlaceholder: "For example, Spring accelerator",
  pasteLabel: "Questions, one per line",
  pasteHint: "Paste the form's questions, one per line. Add a limit like (500) or (100 words).",
  create: "Create",
  cancel: "Cancel",
  none: "No applications yet. Press New application and paste the form's questions.",
  counts: (answered: number, total: number) => `${total} question${total === 1 ? "" : "s"} · ${answered} answered`,
  edited: (day: string) => (day ? `Edited ${day}` : ""),
  full: (limit: number) => `You have ${limit} applications. Delete one to start another.`,
  memberNote: "Only an admin can change applications. You can read and copy the answers.",
  notIncluded: "The Raise kit isn't in your plan, so applications are read only.",
  back: "All applications",
  ask: "Ask Vizzy to answer them",
  askPrompt: (name: string) => `Answer the questions in my application "${name}".`,
  starterTitle: "No questions yet",
  starterLead: "Paste your form's questions below, or start from questions most applications ask.",
  useStarter: "Use these questions",
  addQuestions: "Add questions",
  question: "Question",
  answer: "Answer",
  answerPlaceholder: "Write an answer, or ask Vizzy to draft one.",
  save: "Save",
  saved: "Saved",
  /** After New application, when the person must read a notice before the page opens (capNotice). */
  openIt: "Open the application",
  copy: "Copy",
  copied: "Copied",
  copyAll: "Copy all answers",
  removeQuestion: "Remove question",
  /** The connected cap table's figures, once for the whole application (RAISE_CAP_TABLE_ENABLED). */
  capTable: "From your cap table",
  /** Neither ask for the cap table got an answer: the answers stay checked without it, and the page says so. */
  capLost: "We couldn't check the numbers against your cap table just now. Check any figures before you share them.",
  capTryAgain: "Try again",
  deleteApplication: "Delete application",
  deleteConfirm: "Delete this application and its answers? This can't be undone.",
  deleteYes: "Yes, delete it",
  byVizzy: "Vizzy",
  length: (n: number, limit: AnswerLimit | null) => (limit ? `${n.toLocaleString("en-GB")} / ${limitWords(limit)}` : `${n.toLocaleString("en-GB")} characters`),
  answeredBy: (by: string, day: string) => (day ? `${by}, ${day}` : by),
  neverSubmits: "YouGrow never submits anything. Copy each answer into the form yourself.",
  vizzySavedWhileEditing: "Vizzy saved new answers while you were editing. Copy anything you changed, then reload the page to see them.",
} as const;

/** What each check says under an answer. Warnings only: the answer is kept and can be copied. */
export const WARNING_WORDS = {
  figures: (figures: readonly string[]) =>
    `${figures.length === 1 ? `"${figures[0]}" isn't` : `${figures.slice(0, 3).map((f) => `"${f}"`).join(", ")} aren't`} in your deck or your numbers. Check it before you send.`,
  over_limit: (n: number, limit: AnswerLimit) => `${n.toLocaleString("en-GB")} ${limit.unit === "words" ? "words" : "characters"}, over the limit of ${limitWords(limit)}.`,
  gap: "A gap to fill before you send.",
  dashes: "Has a dash used as punctuation. Use a full stop or a comma instead.",
  ai_tells: (phrases: readonly string[]) => `Has a phrase that reads as written by AI: ${phrases.slice(0, 3).map((p) => `"${p}"`).join(", ")}.`,
  /** Added to the figures warning when the brand's cap table couldn't be read for this check. */
  capUnchecked: (tool: string) => ` If this is from your cap table, it couldn't be checked${tool ? ` against ${tool}` : ""}.`,
} as const;

/** "question 2", "questions 2 and 5", "questions 2, 3 and 5". */
export function questionNumbers(ns: readonly number[]): string {
  if (ns.length <= 1) return `question ${ns[0] ?? ""}`.trim();
  return `questions ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
}

const answersWord = (n: number) => (n === 0 ? "no answers" : n === 1 ? "1 answer" : `${n} answers`);

/** Vizzy's card in the chat after it saves answers. */
export const APPLICATION_CARD_WORDS = {
  note: "Drafts only. Check each answer and copy it into the form yourself.",
  /** When Vizzy left answers someone on the team wrote. */
  left: (saved: number, ns: readonly number[]) => {
    const it = ns.length === 1 ? "it" : "them";
    return `Vizzy saved ${answersWord(saved)} and left ${questionNumbers(ns)} as your team wrote ${it}. Ask Vizzy if you want ${it} replaced.`;
  },
  cta: "Open the application",
  answered: "answered",
  questions: "questions",
  saved: "saved",
  toCheck: "to check",
} as const;

export const APPLICATION_MESSAGES: Readonly<Record<string, string>> = {
  not_found: "That application isn't here any more. Go back to all applications.",
  not_included: APPLICATION_WORDS.notIncluded,
  forbidden: APPLICATION_WORDS.memberNote,
  application_limit: "You have as many applications as a brand can keep. Delete one to start another.",
  stale_version: "Someone saved this application after you opened it. Reload the page to see their changes, then try again.",
  rate_limited: "Too many changes at once. Wait a minute and try again.",
  invalid_input: "That can't be saved. Check the name and the questions, then try again.",
  name_needed: "Give the application a name.",
};

export function applicationMessage(error: string | undefined): string {
  return (error && APPLICATION_MESSAGES[error]) || "Something went wrong. Try again.";
}
