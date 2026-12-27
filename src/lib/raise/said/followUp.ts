import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { zoneOf } from "@/lib/views/evaluate";
import type { Contact, DeckNumber, RaiseIntroDraft } from "@/lib/types/contact";
import { RAISE_INTRO_KEEP } from "@/lib/types/contact";
import type { PersonMessage } from "@/lib/types/personMessage";
import { readRaiseDoc } from "@/lib/raise/docs/store";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import type { IntroFacts } from "./intro";
import { LINKEDIN_NOTE_MAX } from "./links";
import { readMessages } from "./messages";
import { wentBy } from "./messageView";
import { numbersChanged, numbersOn } from "./oldNumbers";

/**
 * A follow-up to messages already sent (RAISE_FOLLOWUP_DRAFTS_ENABLED), for the Intro panel: what went
 * before, how many and when, the admin's news, and the deck's numbers that show another figure now than
 * in the version that went. ./intro.ts makes the one model call (prompt raise.follow_up, counted under
 * raise_follow_up and as an intro's credits) and holds its answer to an intro's checks; the short plain
 * start here is used when it fails one. Nothing here is learned from: a follow-up's changes stay out of
 * intro learning (./introPairs.ts). YouGrow never sends it.
 */

export const FOLLOW_UP_PROMPT = { id: "raise.follow_up", version: 1 } as const;
/** A LinkedIn message to someone they already wrote to there: kept short, though LinkedIn's note limit doesn't apply. */
export const FOLLOW_UP_LINKEDIN_MAX = 600;
const EARLIER_MAX = 1200;
const CHANGED_MAX = 3;

export interface FollowUpFacts {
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
  changed: Array<{ name: string; was: string; now: string }>;
  /** The numbers the draft is given, kept on it so one the deck changes later is pointed out. */
  numbers: RaiseIntroDraft["numbersFrom"];
}

const words = (m: PersonMessage | undefined): string | null => {
  if (!m?.body.trim()) return null;
  return `${m.subject ? `${m.subject}\n` : ""}${m.body}`.trim().slice(0, EARLIER_MAX);
};

const dayOf = (at: string, timeZone: string | null | undefined): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: zoneOf(timeZone) }).format(new Date(at));

/** What the deck said in the version that went with their newest message to have one, or null when it isn't kept. */
async function numbersThen(ctx: TenantContext, messages: readonly PersonMessage[], doc: RaiseDoc, db?: FirestoreLike): Promise<DeckNumber[] | null> {
  const m = messages.find((x) => x.docId && x.n);
  if (!m) return null;
  const went = m.docId === doc.id ? doc : await readRaiseDoc(ctx, m.docId!, { db }).catch(() => null);
  const version = went?.versions.find((v) => v.n === m.n);
  return version ? numbersOn({ current: version }) : null;
}

/** The facts for a follow-up, or null when no message to them is kept. */
export async function followUpFacts(
  ctx: TenantContext,
  personId: string,
  o: { contact: Pick<Contact, "raiseIntro" | "raiseMessages">; doc: RaiseDoc | null; news: string; timeZone: string | null | undefined },
  deps: { db?: FirestoreLike } = {},
): Promise<FollowUpFacts | null> {
  const { messages } = await readMessages(ctx, personId, { db: deps.db, contact: o.contact });
  if (!messages.length) return null;
  const then = o.doc ? await numbersThen(ctx, messages, o.doc, deps.db) : null;
  const changed = then && o.doc ? numbersChanged(then, numbersOn(o.doc), CHANGED_MAX) : [];
  const numbers = changed.map(({ now }) => ({ id: now.id, name: now.name, display: now.display })).slice(0, RAISE_INTRO_KEEP.numbers);
  return {
    sent: messages.length,
    lastDay: dayOf(messages[0]!.at, o.timeZone),
    emailed: wentBy(messages, "email"),
    onLinkedIn: wentBy(messages, "linkedin"),
    first: words(messages[messages.length - 1]),
    last: messages.length > 1 ? words(messages[0]) : null,
    news: o.news,
    changed: changed.map((c) => ({ name: c.now.name, was: c.was, now: c.now.display })),
    numbers: o.doc && numbers.length ? { docId: o.doc.id, n: o.doc.version, numbers } : undefined,
  };
}

/** The lines the figures in a follow-up must come from, beside the intro's own facts: the day they wrote, news, and what changed. Pure. */
export const followUpFigures = (f: FollowUpFacts): string[] => [f.lastDay, f.news, ...f.changed.flatMap((c) => [c.was, c.now])];

/** The most a LinkedIn follow-up can hold: a connection note's limit until something went to them there. Pure. */
export const followUpRoom = (f: Pick<FollowUpFacts, "onLinkedIn">): number => (f.onLinkedIn ? FOLLOW_UP_LINKEDIN_MAX : LINKEDIN_NOTE_MAX);

/** What the prompt is given; `privacy` is the line code adds under a LinkedIn one, which takes room. Pure. */
export function followUpPrompt(f: FollowUpFacts, facts: IntroFacts, channel: "email" | "linkedin", privacy: string | null = null): Record<string, string> {
  const room = followUpRoom(f) - (privacy ? privacy.length + 2 : 0);
  return {
    brand_name: facts.brand.replace(/"/g, "'"),
    channel_rule:
      channel === "linkedin"
        ? f.onLinkedIn
          ? `a LinkedIn message to someone who has accepted the founder's request: no subject needed (return ""), the body at most ${room} characters, 2 to 4 short sentences.`
          : `a note with a LinkedIn connection request, to someone the founder has only emailed: no subject needed (return ""), the body at most ${room} characters, 2 short sentences.`
        : f.emailed
          ? "an email in reply to the founder's own earlier one: a subject of at most 8 words, and a body of 2 to 4 short sentences."
          : "an email to someone the founder has only written to on LinkedIn: a subject of at most 8 words, and a body of 2 to 4 short sentences.",
    step_rule:
      f.sent > 1
        ? `They have had ${f.sent} messages and this is one more: keep it to 2 or 3 sentences, and make it easy to say it isn't a fit.`
        : "This is the first follow-up: ask the same small thing as before, in other words.",
    first_name: facts.firstName || "(unknown)",
    firm: facts.firm || "(unknown)",
    fund: facts.fund.map((l) => `- ${l}`).join("\n") || "(none)",
    cover: facts.cover || "(none)",
    last_day: f.lastDay,
    first_message: f.first ?? "(its words weren't kept)",
    last_message: f.sent > 1 ? (f.last ?? "(its words weren't kept)") : "(the same one)",
    news: f.news || "(none)",
    changed: f.changed.map((c) => `- ${c.name}: ${c.now} now, ${c.was} then`).join("\n") || "(none)",
  };
}

/** The short plain start when the model can't write one, or its answer fails a check: facts and the admin's own news only. Pure. */
export function plainFollowUp(f: FollowUpFacts, facts: IntroFacts): { subject: string; body: string } {
  const hi = facts.firstName ? `Hi ${facts.firstName},` : "Hi,";
  const [c] = f.changed;
  const since = f.news ? ` ${f.news.replace(/[.!?]*$/, "")}.` : c ? ` One thing has changed since then. ${c.name}: ${c.now} now, ${c.was} then.` : "";
  const ask = f.sent > 1 ? "If it isn't a fit, just say so and I'll leave it there." : "Would a short call be useful?";
  return { subject: `Following up from ${facts.brand}`.slice(0, 120), body: `${hi}\n\nI wrote on ${f.lastDay} about ${facts.brand}.${since} ${ask}` };
}
