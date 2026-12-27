import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { zoneOf } from "@/lib/views/evaluate";
import type { Contact, RaiseIntroDraft } from "@/lib/types/contact";
import { RAISE_INTRO_KEEP } from "@/lib/types/contact";
import type { PersonMessage } from "@/lib/types/personMessage";
import { measureOf, type MeasureKey } from "@/lib/metrics/measures";
import type { MetricBlock, RaiseDoc, SectionKey } from "@/lib/raise/docs/types";
import { termsIn } from "@/lib/raise/updates/checks";
import { daysIn, figuresOf } from "./figures";
import type { IntroFacts } from "./intro";
import { LINKEDIN_NOTE_MAX } from "./links";
import { readMessages } from "./messages";
import { toThem, wentBy } from "./messageView";
import { numbersOn } from "./oldNumbers";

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

/** Whether where they are on the board means nobody has answered: someone with no Stage hasn't started. The Stage itself is never given to the model: "First meeting" invites one. Pure. */
export const stillWaiting = (o: { preset: string | null } | null | undefined, set: boolean): boolean => (o ? !!o.preset && WAITING.has(o.preset) : !set);

export interface FollowUpFacts {
  /** Nobody has answered yet, as far as the board says. */
  waiting: boolean;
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
  /** The deck's numbers that got better since, each with the window it counts ("over 4 weeks", or none). */
  changed: Array<{ id: string; name: string; was: string; now: string; window: string }>;
  /** Every figure on the deck it may say, as "name: figure": never the round's own. */
  says: string[];
  /** The deck's numbers it may say, those that changed first, kept on it so one the deck changes later is pointed out. */
  numbers: RaiseIntroDraft["numbersFrom"];
}

const words = (m: PersonMessage | undefined): string | null => {
  if (!m?.body.trim()) return null;
  return `${m.subject ? `${m.subject}\n` : ""}${m.body}`.trim().slice(0, EARLIER_MAX);
};

const dayOf = (at: string, timeZone: string | null | undefined): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: zoneOf(timeZone) }).format(new Date(at));

/** The registry's numbers that are better lower, so a rise is no news to send. Any other going up is. */
const LOWER: ReadonlySet<string> = new Set<MeasureKey>(["customerChurn", "netBurn", "debtRepayments"]);

/** The window a number counts, from its own fields, never its words, which are in the deck's language: "over 4 weeks". Empty for one that is as of a day. */
function windowOf(b: MetricBlock): string {
  if (b.meaning !== "typed" && measureOf(b.meaning).kind === "level") return "";
  return b.weeks ? `over ${b.weeks} weeks` : b.days ? `over ${b.days} days` : b.months ? `over ${b.months} months` : "";
}

/** A deck's numbers a follow-up may say: never the round's own, nor one that names terms. */
const sayable = (slides: RaiseDoc["current"]["slides"]): MetricBlock[] =>
  slides
    .filter((s) => !THE_ROUND.has(s.section))
    .flatMap((s) => s.blocks)
    .filter((b) => b.value !== null && !!b.display && !b.none && !ROUND.test(b.name) && !termsIn({ title: "", intro: `${b.name}: ${b.display}`, wins: [], hard: [], help: [] }).length);

/** The same number read again: over the same window, in the same unit and currency. */
const comparable = (a: MetricBlock, b: MetricBlock) => windowOf(a) === windowOf(b) && a.unit === b.unit && (a.currency ?? "") === (b.currency ?? "") && (a.per ?? "") === (b.per ?? "");

/**
 * What got better on the deck since the version that went with their newest message to have one. Only
 * when that is this same deck, and the version is still kept: another deck's figures aren't an earlier
 * reading of this one's. A number that got worse is the founder's to bring up, not a follow-up's.
 */
function changedSince(messages: readonly PersonMessage[], doc: RaiseDoc): FollowUpFacts["changed"] {
  const went = messages.find((x) => x.docId && x.n);
  const version = went?.docId === doc.id ? doc.versions.find((v) => v.n === went.n) : undefined;
  if (!version) return [];
  const then = sayable(version.slides);
  const out: FollowUpFacts["changed"] = [];
  for (const now of sayable(doc.current.slides)) {
    const was = then.find((t) => t.id === now.id) ?? then.find((t) => t.name === now.name);
    if (!was || was.display === now.display || !comparable(was, now) || out.some((c) => c.name === now.name)) continue;
    const lower = LOWER.has(now.about ?? now.meaning);
    if (lower ? now.value! < was.value! : now.value! > was.value!) out.push({ id: now.id, name: now.name, was: was.display, now: now.display, window: windowOf(now) });
  }
  return out.slice(0, CHANGED_MAX);
}

/** The facts for a follow-up, or null when no message that went to them is kept. */
export async function followUpFacts(
  ctx: TenantContext,
  personId: string,
  o: { contact: Pick<Contact, "raiseIntro" | "raiseMessages" | "firstName">; doc: RaiseDoc | null; news: string; waiting: boolean; timeZone: string | null | undefined },
  deps: { db?: FirestoreLike } = {},
): Promise<FollowUpFacts | null> {
  const messages = toThem((await readMessages(ctx, personId, { db: deps.db, contact: o.contact })).messages, o.contact.firstName);
  if (!messages.length) return null;
  const changed = o.doc ? changedSince(messages, o.doc) : [];
  const rest = o.doc ? numbersOn(o.doc).filter((n) => !changed.some((c) => c.id === n.id)) : [];
  const numbers = [...changed.map((c) => ({ id: c.id, name: c.name, display: c.now })), ...rest.map(({ id, name, display }) => ({ id, name, display }))].slice(0, RAISE_INTRO_KEEP.numbers);
  return {
    waiting: o.waiting,
    sent: messages.length,
    lastDay: dayOf(messages[0]!.at, o.timeZone),
    emailed: wentBy(messages, "email"),
    onLinkedIn: wentBy(messages, "linkedin"),
    first: words(messages[messages.length - 1]),
    last: messages.length > 1 ? words(messages[0]) : null,
    news: o.news,
    changed,
    says: o.doc ? sayable(o.doc.current.slides).map((b) => `${b.name}: ${b.display}`) : [],
    numbers: o.doc && numbers.length ? { docId: o.doc.id, n: o.doc.version, numbers } : undefined,
  };
}

/** The lines the figures in a follow-up must come from, in place of the intro's deck numbers: news, the deck's sayable ones, and what changed with its window. An old figure only beside the one that replaced it, so it never reads as now. Pure. */
export function followUpFigures(f: FollowUpFacts, text: string): string[] {
  const said = figuresOf(text, true);
  return [f.news, ...f.says, ...f.changed.flatMap((c) => [c.window, ...(figuresOf(c.now, true).every((k) => said.includes(k)) ? [c.was, c.now] : [c.now])])];
}

const TALK = "(?:calls?|chats?|meetings?|conversations?|discussions?)";
const SPOKE = "(?:met|spoke|spoken|talked|chatted|discussed|agreed|connected)";
/**
 * Words that only fit someone who answered, met them or was sent something else, or that say what they
 * did with an earlier message. "Our chat widget" and "we talked to 40 shops" are none of these.
 */
const ANSWERED = [
  /\b(?:thanks|thank you)(?: so much| very much| again)? for (?:getting back|coming back|replying|responding|writing back|meeting|speaking|talking|chatting|sharing|asking|joining|coming|taking the time|(?:your|the) (?:\w+ )?(?:reply|response|answer|e?mail|message|note|interest|call|chat|meeting|feedback|advice|questions?|comments?|thoughts|suggestions?|introduction|intro))\b/i,
  /\b(?:after|based on|following|given|per|on|to) your (?:\w+ )?(?:reply|response|answer|e?mail|message|feedback|advice|questions?|comments?|suggestions?)\b/i,
  /\b(?:great|good|lovely|nice) (?:meeting|speaking|talking|chatting|hearing|connecting|catching up)\b/i,
  /(?:^|[.!?\n]\s*|\bit was |\bwas )(?:so |really )?(?:great|good|lovely|nice) to (?:meet|speak|talk|chat|hear|connect|catch up|see)\b/i,
  /\b(?:enjoyed|loved) (?:meeting|speaking|talking|chatting|our|your)\b/i,
  /\bas (?:we )?(?:discussed|agreed)\b|\bas you (?:know|requested)\b/i,
  new RegExp(`\\b(?:when|since|after|as|where|like) we (?:last |first |have )?${SPOKE}\\b|\\bwe (?:last |first )?(?:spoke|talked|chatted)\\b(?! (?:to|with)\\b)|\\bwe (?:last |first )?met (?:last|on|at|in|earlier|yesterday|for|over|briefly)\\b`, "i"),
  // Followed by the end, a stop or a word that carries on about it, never by what the brand sells.
  new RegExp(`\\bour (?:(?:last|first|recent|previous|earlier|quick|short|brief|initial|intro|great|good|next|lovely) )*${TALK}(?=\\s*(?:[,.;:!?)]|$)|\\s+(?:last|on|in|at|about|and|with|was|this|yesterday|earlier|before|today|went|where|to|we|you|i|the|over)\\b)`, "im"),
  /\byou(?:'ve|\u2019ve|'d|\u2019d| have| had)? (?:said|mentioned|asked|told|suggested|shared|replied|answered|responded|agreed|requested|opened|read|saw|seen|viewed|looked at|liked|enjoyed|passed on)\b/i,
];
const SIGN = "(?:[\u00a3$\u20ac\u20b9]|\\b(?:GBP|USD|EUR|CAD|AUD|NZD|INR|SGD)\\s?)";
/** "raising \u00a3750k", "a \u00a3500k seed round", "seeking \u00a31m": the round's size, which goes in the deck and never in a message. A few words may stand between, and no more: "our seed round, and sales went from \u00a312k" isn't one. */
const ROUND_SIZE = new RegExp(`\\b(?:rais(?:e|ing)|round|fundrais\\w*|seeking|looking for)\\b[,:]?(?:\\s+[^\\s.!?]+){0,3}?\\s+${SIGN}\\d|\\brais(?:e|ing)(?: (?:a|about|around|up to|another|between))*\\s+\\d|${SIGN}\\d\\S*(?:\\s+[^\\s.!?]+){0,2}?\\s+round\\b`, "i");
/** Something sent with it: YouGrow attaches nothing, so only the founder knows. */
const ATTACHED = /\battach(?:ed|ing|ment|ments)?\b|\benclosed\b/i;
/** A time counted back from today. The day the founder wrote is the only past one known. */
const AGO = /\byesterday\b|\b(?:last|earlier this) (?:week|month|year|quarter|night|monday|tuesday|wednesday|thursday|friday|weekend)\b|\b(?:a|an|one|two|three|four|five|six|few|couple of|several|\d+) (?:hours?|days?|weeks?|months?|years?) ago\b/gi;
const CALL = /\b\d{1,2}(?:\s*(?:-|to|or)\s*\d{1,2})?[\s-]*(?:minutes?|mins?)\b/gi;

/**
 * Why an answer can't be used as a follow-up, before an intro's own checks: words that say they answered
 * or met, a file sent with it, a day or a "last week" the founder didn't give, or the round's size. News
 * the admin typed may hold any of them, and so may what the deck's cover says the brand does, and then
 * so may the message. Pure.
 */
export function followUpProblem(d: { subject: string; body: string }, f: FollowUpFacts, facts: Pick<IntroFacts, "cover">): string | null {
  const text = `${d.subject}\n${d.body}`;
  const known = [f.news, facts.cover];
  const says = (re: RegExp) => re.test(text) && !known.some((k) => re.test(k));
  if (ANSWERED.some(says)) return "answered";
  if (says(ATTACHED)) return "attached";
  const days = daysIn(`${f.lastDay}\n${f.news}`);
  if (daysIn(text).some((day) => !days.includes(day))) return "day";
  const ago = (t: string) => [...t.matchAll(AGO)].map((m) => m[0].toLowerCase());
  if (ago(text).some((a) => !ago(f.news).includes(a))) return "day";
  return says(ROUND_SIZE) ? "terms" : null;
}

/** The words with what isn't a figure taken out: the day they wrote, with its year, and how long a call they ask for. Pure. */
export function followUpWords(text: string, f: Pick<FollowUpFacts, "lastDay">): string {
  return text
    .replace(new RegExp(`\\b${f.lastDay},?\\s+(?:19|20)\\d{2}\\b`, "gi"), f.lastDay)
    .replace(new RegExp(`${CALL.source}(?=\\s+of your time\\b)`, "gi"), "a few minutes")
    .replace(/[^.!?\n]*\?/g, (ask) => ask.replace(CALL, "a few minutes"));
}

/** The most a LinkedIn follow-up can hold: a connection note's limit until something went to them there. Pure. */
export const followUpRoom = (f: Pick<FollowUpFacts, "onLinkedIn">): number => (f.onLinkedIn ? FOLLOW_UP_LINKEDIN_MAX : LINKEDIN_NOTE_MAX);

/** "Sign-ups over 4 weeks: 1,240 now, 1,100 then". */
const changedLine = (c: FollowUpFacts["changed"][number]) => `${c.name}${c.window ? ` ${c.window}` : ""}: ${c.now} now, ${c.was} then`;

/** What the prompt is given; `privacy` is the line code adds under a LinkedIn one, which takes room. Pure. */
export function followUpPrompt(f: FollowUpFacts, facts: IntroFacts, channel: "email" | "linkedin", privacy: string | null = null): Record<string, string> {
  // Taken out until none is left: one inside another would close the facts once the inner went.
  const given = (s: string): string => {
    const next = s.replace(/<\s*\/?\s*facts\s*>/gi, "");
    return next === s ? s : given(next);
  };
  const room = followUpRoom(f) - (privacy ? privacy.length + 2 : 0);
  return {
    brand_name: facts.brand.replace(/"/g, "'"),
    who: f.waiting ? "one investor who hasn't answered yet" : "one investor they have written to before, who may have answered since",
    channel_rule:
      channel === "linkedin"
        ? f.onLinkedIn
          ? `a LinkedIn message to someone who has accepted the founder's request: no subject needed (return ""), the body at most ${room} characters, 2 to 4 short sentences.`
          : `a note with a LinkedIn connection request, to someone the founder has only emailed: no subject needed (return ""), the body at most ${room} characters, 2 short sentences.`
        : f.emailed
          ? "an email in reply to the founder's own earlier one: a subject of at most 8 words, and a body of 2 to 4 short sentences."
          : "an email to someone the founder has only written to on LinkedIn: a subject of at most 8 words, and a body of 2 to 4 short sentences.",
    step_rule: !f.waiting
      ? "They are further along than a first message, and nothing here says what they answered: write a warm, short line that offers the next small thing. Never say or hint that it may not be a fit."
      : f.sent > 1
        ? `They have had ${f.sent} messages and this is one more: keep it to 2 or 3 sentences, and make it easy to say it isn't a fit.`
        : "This is the first follow-up: ask the same small thing as before, in other words.",
    first_name: given(facts.firstName) || "(unknown)",
    firm: given(facts.firm) || "(unknown)",
    fund: given(facts.fund.map((l) => `- ${l}`).join("\n")) || "(none)",
    cover: given(facts.cover) || "(none)",
    last_day: f.lastDay,
    first_message: f.first ? given(f.first) : "(its words weren't kept)",
    last_message: f.sent > 1 ? (f.last ? given(f.last) : "(its words weren't kept)") : "(the same one)",
    news: given(f.news) || "(none)",
    changed: given(f.changed.map((c) => `- ${changedLine(c)}`).join("\n")) || "(none)",
  };
}

/** The short plain start when the model can't write one, or its answer fails a check: facts and the admin's own news only. Pure. */
export function plainFollowUp(f: FollowUpFacts, facts: IntroFacts): { subject: string; body: string } {
  const hi = facts.firstName ? `Hi ${facts.firstName},` : "Hi,";
  const [c] = f.changed;
  const since = f.news ? ` ${f.news.replace(/[.!?]*$/, "")}.` : c ? ` One thing has changed since then. ${changedLine(c)}.` : "";
  const ask = !f.waiting ? "Is there anything you'd like to see from me next?" : f.sent > 1 ? "If it isn't a fit, just say so and I'll leave it there." : "Would a short call be useful?";
  return { subject: `Following up from ${facts.brand}`.slice(0, 120), body: `${hi}\n\nI wrote on ${f.lastDay} about ${facts.brand}.${since} ${ask}` };
}
