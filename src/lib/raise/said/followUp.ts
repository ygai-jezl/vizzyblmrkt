import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { zoneOf } from "@/lib/views/evaluate";
import type { Contact, DeckNumber, RaiseIntroDraft } from "@/lib/types/contact";
import { RAISE_INTRO_KEEP } from "@/lib/types/contact";
import type { PersonMessage } from "@/lib/types/personMessage";
import type { RaiseDoc, SectionKey } from "@/lib/raise/docs/types";
import { termsIn } from "@/lib/raise/updates/checks";
import { daysIn, figuresOf } from "./figures";
import type { IntroFacts } from "./intro";
import { LINKEDIN_NOTE_MAX } from "./links";
import { readMessages } from "./messages";
import { toThem, wentBy } from "./messageView";
import { numbersChanged, numbersOn } from "./oldNumbers";

/**
 * A follow-up to messages already sent (RAISE_FOLLOWUP_DRAFTS_ENABLED), for the Intro panel: what went
 * before, how many and when, the admin's news, and the deck's numbers that show another figure now than
 * in the version that went. ./intro.ts makes the one model call (prompt raise.follow_up, counted under
 * raise_follow_up and as an intro's credits) and holds its answer to an intro's checks; the short plain
 * start here is used when it fails one. Nothing here is learned from: a follow-up's changes stay out of
 * intro learning (./introPairs.ts). YouGrow never sends it.
 *
 * YouGrow doesn't read replies. Only the stages before anyone answers let it say they haven't
 * (`waiting`); past those it says neither. A note that asked someone else for the intro isn't one of
 * the messages to them, so with only those there is nothing to follow up.
 */

export const FOLLOW_UP_PROMPT = { id: "raise.follow_up", version: 1 } as const;
/** A LinkedIn message to someone they already wrote to there: kept short, though LinkedIn's note limit doesn't apply. */
export const FOLLOW_UP_LINKEDIN_MAX = 600;
const EARLIER_MAX = 1200;
const CHANGED_MAX = 3;
/** The stages where nobody has answered yet, by preset, on either board. A stage the team made says nothing. */
const WAITING: ReadonlySet<string> = new Set(["research", "contacted", "plan", "applied"]);
/** Slides whose numbers are the round's own: its size, what it pays for and how a loan is repaid. */
const THE_ROUND: ReadonlySet<SectionKey> = new Set(["ask", "use_of_funds", "repayment"]);
const ROUND = /\b(?:raise|raising|round)\b/i;

/** Where they are on the board: its own words for it, and whether that means they haven't answered. */
export interface FollowUpStage {
  label: string | null;
  waiting: boolean;
}

/** Someone with no Stage hasn't started. Pure. */
export const followUpStage = (o: { label: string; preset: string | null } | null | undefined, set: boolean): FollowUpStage => ({ label: o?.label ?? null, waiting: o ? !!o.preset && WAITING.has(o.preset) : !set });

export interface FollowUpFacts {
  stage: FollowUpStage;
  /** Messages sent to them so far, as far as is kept. */
  sent: number;
  /** The day of the last one, as "9 December". */
  lastDay: string;
  /** An email went before, so an email follow-up is a reply; a LinkedIn note went before, so a LinkedIn one is a message, not a note. */
  emailed: boolean;
  onLinkedIn: boolean;
  /** The words of the first and the last, when they were kept; `last` null when it's the first. */
  first: string | null;
  last: string | null;
  news: string;
  changed: Array<{ id: string; name: string; was: string; now: string }>;
  /** The deck's numbers it may say, those that changed first, kept on it so one the deck changes later is pointed out. */
  numbers: RaiseIntroDraft["numbersFrom"];
}

const words = (m: PersonMessage | undefined): string | null => {
  if (!m?.body.trim()) return null;
  return `${m.subject ? `${m.subject}\n` : ""}${m.body}`.trim().slice(0, EARLIER_MAX);
};

const dayOf = (at: string, timeZone: string | null | undefined): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: zoneOf(timeZone) }).format(new Date(at));

type Counted = DeckNumber & { periodWords?: string };
/** A deck's numbers a follow-up may say changed: never the round's own, nor one that names terms. */
const sayable = (slides: RaiseDoc["current"]["slides"]): Counted[] =>
  numbersOn({ current: { slides: slides.filter((s) => !THE_ROUND.has(s.section)) } }).filter((n) => !ROUND.test(n.name) && !termsIn({ title: "", intro: `${n.name}: ${n.display}`, wins: [], hard: [], help: [] }).length);

/** The window a number counts ("4 week" of "last 4 weeks"): one over 12 weeks now hasn't grown from one over 4. */
const windowOf = (n: Counted) => /(\d+)[\s-]*(day|week|month|year)/i.exec(n.periodWords ?? "")?.slice(1).join(" ").toLowerCase() ?? "";

/**
 * What changed on the deck since the version that went with their newest message to have one. Only when
 * that is this same deck, and the version is still kept: another deck's figures aren't an earlier
 * reading of this one's.
 */
function changedSince(messages: readonly PersonMessage[], doc: RaiseDoc): FollowUpFacts["changed"] {
  const went = messages.find((x) => x.docId && x.n);
  const version = went?.docId === doc.id ? doc.versions.find((v) => v.n === went.n) : undefined;
  if (!version) return [];
  const then = sayable(version.slides);
  const now = sayable(doc.current.slides).filter((n) => {
    const before = then.find((t) => t.id === n.id) ?? then.find((t) => t.name === n.name);
    return !before || windowOf(before) === windowOf(n);
  });
  return numbersChanged(then, now, CHANGED_MAX).map((c) => ({ id: c.now.id, name: c.now.name, was: c.was, now: c.now.display }));
}

/** The facts for a follow-up, or null when no message that went to them is kept. */
export async function followUpFacts(
  ctx: TenantContext,
  personId: string,
  o: { contact: Pick<Contact, "raiseIntro" | "raiseMessages">; doc: RaiseDoc | null; news: string; stage: FollowUpStage; timeZone: string | null | undefined },
  deps: { db?: FirestoreLike } = {},
): Promise<FollowUpFacts | null> {
  const messages = toThem((await readMessages(ctx, personId, { db: deps.db, contact: o.contact })).messages);
  if (!messages.length) return null;
  const changed = o.doc ? changedSince(messages, o.doc) : [];
  const rest = o.doc ? numbersOn(o.doc).filter((n) => !changed.some((c) => c.id === n.id)) : [];
  const numbers = [...changed.map((c) => ({ id: c.id, name: c.name, display: c.now })), ...rest.map(({ id, name, display }) => ({ id, name, display }))].slice(0, RAISE_INTRO_KEEP.numbers);
  return {
    stage: o.stage,
    sent: messages.length,
    lastDay: dayOf(messages[0]!.at, o.timeZone),
    emailed: wentBy(messages, "email"),
    onLinkedIn: wentBy(messages, "linkedin"),
    first: words(messages[messages.length - 1]),
    last: messages.length > 1 ? words(messages[0]) : null,
    news: o.news,
    changed,
    numbers: o.doc && numbers.length ? { docId: o.doc.id, n: o.doc.version, numbers } : undefined,
  };
}

/** The lines the figures in a follow-up must come from, beside the intro's own facts: news, and what changed. An old figure only beside the one that replaced it, so it never reads as now. Pure. */
export function followUpFigures(f: FollowUpFacts, text: string): string[] {
  const said = figuresOf(text, true);
  return [f.news, ...f.changed.flatMap((c) => (figuresOf(c.now, true).every((k) => said.includes(k)) ? [c.was, c.now] : [c.now]))];
}

/** Words that only fit someone who answered, or that say what they did with an earlier message. */
const ANSWERED = [
  /\b(?:thanks|thank you)(?: so much| again)? for (?:getting back|coming back|replying|responding|writing back|(?:your|the) (?:quick |kind )?(?:reply|response|answer|e?mail|message|note|interest|time|call|chat|meeting))\b/i,
  /\b(?:great|good|lovely|nice) (?:meeting|speaking|talking|chatting|hearing)\b/i,
  /(?:^|[.!?\n]\s*|\bit was |\bwas )(?:so )?(?:great|good|lovely|nice) to (?:meet|speak|talk|chat|hear)\b/i,
  /\bas (?:we )?(?:discussed|agreed)\b|\bas you (?:said|mentioned|asked|suggested|know)\b|\bwhen we (?:met|spoke|talked|last spoke)\b|\bour (?:call|chat|meeting|conversation)\b/i,
  /\byou (?:opened|read|saw|viewed|looked at|liked|enjoyed)\b/i,
];
/** "raising £750k", "a £500k round": the round's size, which goes in the deck and never in a message. */
const ROUND_SIZE = /\b(?:raise|raising|round)\b[^.!?\n]{0,60}?(?:[£$€₹]|\b[A-Z]{3}\s?)\d|(?:[£$€₹]|\b[A-Z]{3}\s?)\d[^.!?\n]{0,40}?\bround\b/;
const CALL = /\b\d{1,2}(?:\s*(?:-|to|or)\s*\d{1,2})?[\s-]*(?:minutes?|mins?)\b/gi;

/**
 * Why an answer can't be used as a follow-up, before an intro's own checks: words that say they answered
 * or read something, a day the founder didn't write on, or the round's size. News the admin typed may
 * hold any of them, and then so may the message. Pure.
 */
export function followUpProblem(d: { subject: string; body: string }, f: FollowUpFacts, facts: Pick<IntroFacts, "cover">): string | null {
  const text = `${d.subject}\n${d.body}`;
  if (ANSWERED.some((re) => re.test(text) && !re.test(f.news))) return "answered";
  const days = daysIn(`${f.lastDay}\n${f.news}`);
  if (daysIn(text).some((day) => !days.includes(day))) return "day";
  // A brand that helps others raise money says so on its cover.
  if (ROUND_SIZE.test(text) && ![f.news, facts.cover].some((s) => ROUND_SIZE.test(s))) return "terms";
  return null;
}

/** The words with what isn't a figure taken out: the day they wrote, with its year, and how long a call they ask for. Pure. */
export function followUpWords(text: string, f: Pick<FollowUpFacts, "lastDay">): string {
  return text.replace(new RegExp(`\\b${f.lastDay},?\\s+(?:19|20)\\d{2}\\b`, "gi"), f.lastDay).replace(/[^.!?\n]*\?/g, (ask) => ask.replace(CALL, "a few minutes"));
}

/** The most a LinkedIn follow-up can hold: a connection note's limit until something went to them there. Pure. */
export const followUpRoom = (f: Pick<FollowUpFacts, "onLinkedIn">): number => (f.onLinkedIn ? FOLLOW_UP_LINKEDIN_MAX : LINKEDIN_NOTE_MAX);

/** What the prompt is given; `privacy` is the line code adds under a LinkedIn one, which takes room. Pure. */
export function followUpPrompt(f: FollowUpFacts, facts: IntroFacts, channel: "email" | "linkedin", privacy: string | null = null): Record<string, string> {
  const given = (s: string) => s.replace(/<\s*\/?\s*facts\s*>/gi, "");
  const room = followUpRoom(f) - (privacy ? privacy.length + 2 : 0);
  return {
    brand_name: facts.brand.replace(/"/g, "'"),
    who: f.stage.waiting ? "one investor who hasn't answered yet" : "one investor they have written to before, who may have answered since",
    channel_rule:
      channel === "linkedin"
        ? f.onLinkedIn
          ? `a LinkedIn message to someone who has accepted the founder's request: no subject needed (return ""), the body at most ${room} characters, 2 to 4 short sentences.`
          : `a note with a LinkedIn connection request, to someone the founder has only emailed: no subject needed (return ""), the body at most ${room} characters, 2 short sentences.`
        : f.emailed
          ? "an email in reply to the founder's own earlier one: a subject of at most 8 words, and a body of 2 to 4 short sentences."
          : "an email to someone the founder has only written to on LinkedIn: a subject of at most 8 words, and a body of 2 to 4 short sentences.",
    step_rule: !f.stage.waiting
      ? "They are further along than a first message, and nothing here says what they answered: write a warm, short line that offers the next small thing. Never say or hint that it may not be a fit."
      : f.sent > 1
        ? `They have had ${f.sent} messages and this is one more: keep it to 2 or 3 sentences, and make it easy to say it isn't a fit.`
        : "This is the first follow-up: ask the same small thing as before, in other words.",
    first_name: given(facts.firstName) || "(unknown)",
    firm: given(facts.firm) || "(unknown)",
    stage: given(f.stage.label ?? "") || "(none)",
    fund: given(facts.fund.map((l) => `- ${l}`).join("\n")) || "(none)",
    cover: given(facts.cover) || "(none)",
    last_day: f.lastDay,
    first_message: f.first ? given(f.first) : "(its words weren't kept)",
    last_message: f.sent > 1 ? (f.last ? given(f.last) : "(its words weren't kept)") : "(the same one)",
    news: given(f.news) || "(none)",
    changed: given(f.changed.map((c) => `- ${c.name}: ${c.now} now, ${c.was} then`).join("\n")) || "(none)",
  };
}

/** The short plain start when the model can't write one, or its answer fails a check: facts and the admin's own news only. Pure. */
export function plainFollowUp(f: FollowUpFacts, facts: IntroFacts): { subject: string; body: string } {
  const hi = facts.firstName ? `Hi ${facts.firstName},` : "Hi,";
  const [c] = f.changed;
  const since = f.news ? ` ${f.news.replace(/[.!?]*$/, "")}.` : c ? ` One thing has changed since then. ${c.name}: ${c.now} now, ${c.was} then.` : "";
  const ask = !f.stage.waiting ? "Is there anything you'd like to see from me next?" : f.sent > 1 ? "If it isn't a fit, just say so and I'll leave it there." : "Would a short call be useful?";
  return { subject: `Following up from ${facts.brand}`.slice(0, 120), body: `${hi}\n\nI wrote on ${f.lastDay} about ${facts.brand}.${since} ${ask}` };
}
