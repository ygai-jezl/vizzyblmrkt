import type { IntroFacts } from "./intro";
import { daysIn } from "./figures";
import type { FollowUpFacts } from "./followUp";

/**
 * What a drafted follow-up may not say, checked in code before anyone sees it: that they answered, met
 * the founder or did something with an earlier message, that a file is with it, a wrong day, the
 * round's size, or that there is no news. YouGrow reads no replies, so only the founder's own news can say any of that. Each rule
 * is about a kind of sentence rather than a list of phrases, and a refusal costs little: the short plain
 * start is offered instead. The founder still reads and sends every one. Pure.
 */

type Matched = { at: number; text: string; word: string };

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());

/** What someone did, in the past: any "-ed" word but the few that aren't, and the common ones that change. */
const DID = "(?!(?:need|feed|proceed|succeed|exceed|speed)\\b)\\p{L}{2,}ed|said|told|read|saw|seen|got|gave|given|found|took|taken|thought|sent|wrote|written|came|met|made|knew|known|felt|had|spoke|spoken|chose|chosen|left|went|kept|put|let me know";
const THEY_DID = new RegExp(`\\byou(?:['\\u2019](?:ve|d)|\\s+(?:have|had))?\\s+(?:(?:already|also|just|kindly|recently|then|since|both|never|not|\\p{L}+ly)\\s+)*(${DID})\\b`, "giu");
/** Before "you", these make it a question, a wish or a condition: "if you've read it", "not sure you saw it". */
const NOT_SAID_YET = /\b(?:if|whether|unless|until|once|when|in case|did|have|had|hope|sure|would|could|should)\s+$/i;

/** Their side of a conversation. "I'd love your feedback" asks for it; "your feedback was helpful" says it came. */
const THEIR_ANSWER = /\byour\s+(?:\p{L}+\s+){0,3}?(repl(?:y|ies)|responses?|answers?|feedback|advice|interest|questions?|comments?|suggestions?|introductions?|intros?|decision|e-?mails?|messages?|notes?)\b/giu;
const ASKS_FOR = /\b(?:look(?:ing)? forward|love|like|welcome|appreciate|value|glad|grateful|keen|happy|hear|have|get|send|share|answer|take|any|would|could|can|what's|is)\b(?:\s+[^\s,;]+){0,5}\s*$/i;
const CAME_FIRST = /\b(?:in (?:answer|reply|response) to|after|following|since|given|based on|per|thanks(?: \p{L}+){0,2} for|thank you(?: \p{L}+){0,2} for|got|had|received|read|saw|appreciated|loved)\s+(?:all\s+)?$/iu;
const WOULD_HELP = /^\s+(?:would|could|will|is welcome|on\b|about\b)/i;

/** "Thanks for ..." names what they did, unless it is for their time or for reading this. */
const THANKS = /\b(?:thanks|thank you)(?:\s+(?:so much|very much|again|a lot|both|\p{Lu}\p{L}+))*,?\s+for\s+(?!(?:your|the)\s+time\b(?!\s+(?:on|at|in|last|yesterday|earlier))|reading(?:\s+this)?\s*(?:[.,!\n]|$)|considering\b)(?:(?:your|the|a|all|getting|coming|taking|very|kind|quick)\s+)*(\p{L}+)/giu;

const TALK = "calls?|chats?|meetings?|conversations?|discussions?";
const SPOKE = "met|spoke|spoken|talked|chatted|discussed|agreed|connected";
/** Words that only fit people who have met or talked. "Our chat widget" and "we talked to 40 shops" are neither. */
const WE_TALKED = [
  /\b(?:great|good|lovely|nice|enjoyed|loved|pleasure|after|since|from|when|while)\s+(meeting|speaking|talking|chatting|connecting|catching up|hearing)\b(?!\s+(?:to|with)\s+(?!you\b))/giu,
  /(?:^|[.!?\n]\s*|\bwas |\bbeen )(?:so |really |such )?(?:great|good|lovely|nice|(?:a |an )?(?:real )?(?:pleasure|honou?r|delight)) to (?:finally )?(meet|speak|talk|chat|hear|connect|catch up|see)\b/giu,
  new RegExp(`\\bas (?:we |you )?(discussed|agreed|promised|requested|mentioned|know)\\b`, "giu"),
  new RegExp(`\\b(?:when|since|after|as|where|like) we (?:last |first |have |had )?(${SPOKE})\\b|\\bwe (?:last |first )?(spoke|talked|chatted)\\b(?! (?:to|with)\\b)|\\bwe (?:last |first )?(met) (?:last|on|at|in|earlier|yesterday|for|over|briefly)\\b`, "giu"),
  // Followed by the end, a stop or a word that carries on about it, never by what the brand sells.
  new RegExp(`\\bour (?:(?:last|first|recent|previous|earlier|quick|short|brief|initial|intro|great|good|lovely) )*(${TALK})(?=\\s*(?:[,.;:!?)]|$)|\\s+(?:last|on|in|at|about|and|with|was|this|yesterday|earlier|before|today|went|where|to|we|you|i|the|over|from)\\b)`, "gimu"),
  /** The deck "was viewed", "has been opened": what someone did with it, with nobody named. */
  /\b(?:was|were|been|got)\s+(viewed|opened|read|seen|downloaded|forwarded|received|passed on)\b/giu,
];

const matches = (re: RegExp, s: string): Matched[] => [...s.matchAll(re)].map((m) => ({ at: m.index ?? 0, text: m[0], word: (m.slice(1).find(Boolean) ?? m[0]).toLowerCase() }));

/** Every word in a sentence that says what they did or that the two have talked. */
function theirSide(s: string): string[] {
  const did = matches(THEY_DID, s).filter((m) => !NOT_SAID_YET.test(s.slice(0, m.at)));
  const answer = matches(THEIR_ANSWER, s).filter((m) => {
    const before = s.slice(0, m.at);
    return CAME_FIRST.test(before) || !(ASKS_FOR.test(before) || WOULD_HELP.test(s.slice(m.at + m.text.length)));
  });
  return [...did, ...answer, ...matches(THANKS, s), ...WE_TALKED.flatMap((re) => matches(re, s))].map((m) => m.word);
}

/** The same thing in another form: "asked" and "asking", "met" and "meeting". */
const SAME: Readonly<Record<string, string>> = { met: "meet", spoke: "speak", spoken: "speak", said: "say", told: "tel", saw: "see", seen: "see", got: "get", gave: "giv", given: "giv", took: "tak", taken: "tak", sent: "send", wrote: "writ", written: "writ", came: "com", found: "find", thought: "think", note: "note", notes: "note" };
const stem = (w: string) => {
  if (SAME[w]) return SAME[w];
  const cut = w.replace(/(?:ings?|ed|es|s|e)$/, "").replace(/(\p{L})\1$/u, "$1").replace(/y$/, "i");
  return (cut.length < 3 ? w : cut).slice(0, 5);
};
const stems = (text: string) => new Set((text.toLowerCase().match(/\p{L}+/gu) ?? []).map(stem));

const MONEY = "(?:[\\u00a3$\\u20ac\\u20b9]|\\b(?:GBP|USD|EUR|CAD|AUD|NZD|INR|SGD)\\s?)";
/** "raising £750k", "a £500k seed round", "seeking £1m": the round's size, which goes in the deck and never in a message. A few words may stand between, and no more: "our seed round, and sales went from £12k" isn't one. */
const ROUND_SIZE = new RegExp(`\\b(?:rais(?:e|ed|ing)|round|fundrais\\w*|seeking|looking for)\\b[,:]?(?:\\s+[^\\s.!?]+){0,3}?\\s+${MONEY}\\d|\\brais(?:e|ing)(?: (?:a|about|around|up to|another|between))*\\s+\\d|${MONEY}\\d\\S*(?:\\s+[^\\s.!?]+){0,2}?\\s+round\\b`, "i");
/** Something sent with it: YouGrow attaches nothing, so only the founder knows. "Happy to attach it" is an offer. */
const ATTACHED = /\battach(?:ed|ing|ments?)\b|(?<!\b(?:shall|should|can|could|may|if) )\bI attach\b|\benclos(?:ed|ing)\b/i;

/** "I have no new updates", "nothing new to report": true, and no reason for an investor to read on. "No need to update a sheet" and "nothing new to install" are about what the brand sells. */
const NOTHING_NEW = new RegExp(
  "\\b(?:no|without|(?:don|haven)['\\u2019]t(?: have| got)?|do not have|have not got)(?:\\s+(?:any|an?|new|recent|real|big|major|further|other|fresh|specific|particular|great)){0,2}\\s+(?:updates?|news)\\b" +
    "|\\b(?:nothing|not much)(?:\\s+\\p{L}+)?\\s+(?:changed|to (?:report|add|share)|new(?!\\s+to\\s+(?!(?:report|add|share|tell|say)\\b)))\\b|\\blittle has changed\\b",
  "iu",
);

const MONTH = "January|February|March|April|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec";
/** A time counted back from today. */
const AGO = /\byesterday\b|\b(?:last|earlier this|the other|the past) (?:day|week|month|year|quarter|night|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b[\p{L}\d]+ (?:hours?|days?|weeks?|fortnights?|months?|years?) (?:ago|back)\b/giu;
/** Any other way to say when: a weekday or a month on its own. */
const WHEN = new RegExp(`\\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b|\\b(?:in|on|of|since|early|late|mid|this)\\s+(?:${MONTH}|May)\\b`, "i");
/** Where a sentence says the founder wrote: "I wrote", "we emailed you", "my last note". "We sent 400 trays" isn't one. */
const I_WROTE = /\b(?:I|we)(?:['\u2019](?:ve|d)|\s+(?:have|had))?\s+(?:\p{L}+\s+)?(?:wrote|written|emailed|e-mailed|messaged|reached out|got in touch|contacted you|followed up)\b|\bI(?:['\u2019](?:ve|d)|\s+(?:have|had))?\s+(?:sent|dropped|shared)\b|\bmy (?:\p{L}+ )?(?:e-?mail|message|note)\b/iu;

/** "3rd of December" and "3 December" are one day to daysIn. */
const plainDays = (t: string) => t.replace(/\b(\d{1,2})(?:st|nd|rd|th)?\s+of\s+/gi, "$1 ");

/** A day or an "ago" the founder didn't give, or any word but the right day for when they last wrote. */
function wrongDay(text: string, f: Pick<FollowUpFacts, "lastDay" | "news">): boolean {
  const last = daysIn(f.lastDay);
  const known = [...last, ...daysIn(plainDays(f.news))];
  const ago = (t: string) => [...t.matchAll(AGO)].map((m) => m[0].toLowerCase());
  const said = ago(f.news);
  if (daysIn(plainDays(text)).some((d) => !known.includes(d)) || ago(text).some((a) => !said.includes(a))) return true;
  const [day, month] = f.lastDay.split(" ");
  const theDay = new RegExp(`\\b(?:on |of )?(?:the )?(?:${day}(?:st|nd|rd|th)? ${month!.slice(0, 3)}\\p{L}*|${month!.slice(0, 3)}\\p{L}* ${day}(?:st|nd|rd|th)?)`, "giu");
  return sentencesOf(text).some((raw) => {
    const s = plainDays(raw).replace(theDay, "");
    const m = I_WROTE.exec(s);
    if (!m) return false;
    // Up to where the sentence turns to something else, so news in the same sentence keeps its own time.
    const end = m.index + m[0].length;
    const when = s.slice(0, end) + s.slice(end).split(/[,;:]|\band\b|\bbut\b/i)[0]!;
    return ago(when).length > 0 || WHEN.test(when) || daysIn(when).length > 0;
  });
}

/** Why an answer can't be used as a follow-up, before an intro's own checks; null when it can. */
export function followUpProblem(d: { subject: string; body: string }, f: FollowUpFacts, facts: Pick<IntroFacts, "cover">): string | null {
  const text = `${d.subject}\n${d.body}`;
  const each = sentencesOf(text);
  const told = stems(f.news);
  if (each.some((s) => theirSide(s).some((w) => !told.has(stem(w))))) return "answered";
  if (ATTACHED.test(text) && !ATTACHED.test(f.news)) return "attached";
  if (wrongDay(text, f)) return "day";
  if (NOTHING_NEW.test(text) && !NOTHING_NEW.test(f.news)) return "nothing_new";
  // A brand that helps others raise may say so. Its own round is another thing, whatever its cover says.
  const others = ROUND_SIZE.test(facts.cover);
  return !ROUND_SIZE.test(f.news) && each.some((s) => ROUND_SIZE.test(s) && !(others && !/\b(?:we|our|I)\b/i.test(s))) ? "terms" : null;
}

const CALL = "\\b\\d{1,2}(?:\\s*(?:-|to|or)\\s*\\d{1,2})?[\\s-]*(?:minutes?|mins?)\\b";
const ASKED_FOR = new RegExp(`(\\b(?:spare|grab|I(?:['\\u2019]d| would) (?:love|like|appreciate|value))(?:\\s+(?:just|only|about|around|even|you for|a quick))*\\s+)${CALL}`, "gi");

/** The words with what isn't a figure taken out: the day they wrote, with its year, and how long a call they ask for. Pure. */
export function followUpWords(text: string, f: Pick<FollowUpFacts, "lastDay">): string {
  return text
    .replace(new RegExp(`\\b${f.lastDay},?\\s+(?:19|20)\\d{2}\\b`, "gi"), f.lastDay)
    .replace(new RegExp(`${CALL}(?=\\s+of your time\\b)`, "gi"), "a few minutes")
    .replace(ASKED_FOR, "$1a few minutes")
    .replace(/[^.!?\n]*\?/g, (ask) => ask.replace(new RegExp(CALL, "gi"), "a few minutes"));
}
