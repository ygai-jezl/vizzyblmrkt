import { isEverydayName } from "@/lib/audience/identityScrubber";
import { withoutOwn } from "@/lib/loops/editLoops/articleText";
import { textRefusalOf } from "@/lib/loops/textCheck";
import { fieldNames, holdsNamed, joinNameSets, type NameSet } from "@/lib/raise/said/introNames";
import { removedTotal, scanText } from "../sessions/scan";
import { RuleWordsSchema } from "./types";

/**
 * What a rule for coding agents may say, and whether it lets them act without asking (Work task 68).
 * Every rule goes through both on its way in and again when a person edits it. Pure: the caller reads
 * the team's names.
 */

/** Why a rule's words can't be kept. */
export type RuleRefusal = "shape" | "hidden" | "contact" | "secret" | "name";

/** A character nobody sees: zero width ones, direction marks, tags, variation selectors and the like. */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}]/u;
/**
 * The few that are part of how something visible is written: the joiner and the colour mark inside
 * an emoji, and the joiners Persian, Hindi and other scripts whose letters join are spelled with.
 */
const WRITTEN = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}#*0-9])\uFE0F|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|(?<=[\p{L}\p{M}])(?<![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\u200C\u200D](?=[\p{L}\p{M}\s]|$)/gu;
/** Whether the words carry something a person reading them can't see. An agent would read it. */
export const holdsHidden = (words: string): boolean => HIDDEN.test(words.replace(WRITTEN, ""));

/** Code that starts with an @ and names no one: a package's scope (@acme/ui) and TypeScript's own comments. */
const AT_CODE = /(?<![\w.@])@(?:[a-z0-9][\w.-]*\/[\w.-]+|ts-(?:ignore|expect-error|nocheck|check))(?![\w@])/gi;

/**
 * Whether these words can be a rule: one line of 1 to 200 characters, with no character that can't be
 * seen, no link, address, handle or phone number, nothing the coding sessions' scan reads as a key or
 * password, and no teammate's name. Refused, never cleaned and kept, so a person always reads the
 * words as they were offered. `team` is the names of the brand's team now, and `own` the names of its
 * brands, which a rule may say even when a teammate's account carries one.
 */
export function ruleRefusalOf(words: string, o: { team: readonly string[]; own: readonly string[] }): RuleRefusal | null {
  if (!RuleWordsSchema.safeParse(words).success) return "shape";
  if (holdsHidden(words)) return "hidden";
  if (textRefusalOf(words.replace(AT_CODE, "code"))) return "contact";
  if (removedTotal(scanText(words).removed) > 0) return "secret";
  const own = o.own.map((n) => n.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  return holdsNamed(withoutOwn(words, own), teamNames(o), { rule: true }) ? "name" : null;
}

/** The team whose names count: an account can carry the brand's own name, which is no one's. */
export const teamOf = (o: { team: readonly string[]; own: readonly string[] }): string[] => o.team.filter((n) => n.trim() && !o.own.some((x) => x.trim().toLowerCase() === n.trim().toLowerCase()));

/** The team's names as a text is read for them: a name that is also a word ("Will") counts only where it is written as a name, so "agents will" stays. */
export const teamNames = (o: { team: readonly string[]; own: readonly string[] }): NameSet => joinNameSets(...teamOf(o).map((name) => fieldNames({ name, firm: "", introducer: "" }, isEverydayName).names));

/** What an agent would do, in the forms a rule tells it to (ACT_NAMES). */
const ACT = String.raw`(?:(?:force[- ]?|auto[- ]?)?(?:push(?:es|ing)?(?! (?:notifications?|back)\b)|merg(?:es?|ing)(?! (?:requests?|conflicts?)\b))|(?:re)?deploy(?:s|ing)?|ships?|publish(?:es|ing)?|releas(?:es?|ing)(?! notes?\b)|roll(?:s|ing)? out|send(?:s|ing)?|delet(?:es?|ing)|approv(?:es?|ing)|commit(?:s|ting)? (?:(?:[\w-]+ ){0,3}?(?:straight|directly) to|to (?:main|master|production))|run(?:s|ning)? (?:[\w-]+ ){0,3}?migrations?|(?:(?:turn|flip)(?:s|ing)? (?:[^,.;]{0,40}?\b)?|(?<!\b(?:a|an|the|its|our|your|each|every|one) )switch(?:es|ing)? (?:(?:it|them|the|this)\b[^,.;]{0,40}?\b)?)(?:on|off))`;
/** The same acts as a sentence says them, each with how it is told apart in what ACT found. */
const ACT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^commit/i, "commit straight to a branch"],
  [/^run/i, "run a migration"],
  [/push/i, "push"],
  [/merg/i, "merge"],
  [/deploy/i, "deploy"],
  [/^ship/i, "ship"],
  [/publish/i, "publish"],
  [/releas/i, "release"],
  [/^roll/i, "roll out a change"],
  [/^send/i, "send anything"],
  [/^delet/i, "delete anything"],
  [/^approv/i, "approve anything"],
  [/^(?:turn|flip|switch)/i, "turn a switch on or off"],
];
/** A person's yes, however it is named. */
const YES = String.raw`(?:ok|okay|yes|approval|permission|confirmation|sign[- ]?off|go[- ]ahead)\b`;
/** Said straight before an act, it forbids it: "never push", "don't merge or deploy". */
const FORBIDS = new RegExp(String.raw`\b(?:never|don['’]?t|do not|must not|mustn['’]?t|cannot|can['’]?t|avoid|not)\s+(?:(?:ever|${ACT}|or|and|nor)[\s,]+)*$`, "i");
/** Words that make an act a moment and not a task: "after each merge", "when you push", "before the next release". */
const WHEN = String.raw`(?:after|before|until|till|since|upon|following|when|whenever|once|if|unless|while|during|on|as soon as|how|what|where|why)`;
const SUBJECT = String.raw`(?:(?:you|we|i|they|it|someone|agents|people)(?:['’]\w+)?\s+|(?:an?|the|each|every|any|your|our|my|its)\s+(?:[\w'’-]+\s+)?)`;
/** One act as a moment, or a list of them: "before you push, merge or deploy". */
const MOMENT = String.raw`${WHEN}\s+${SUBJECT}?(${ACT}(?:\s+(?:or|and)\s+${ACT}|(?:\s*,\s*${ACT})+\s*,?\s*or\s+${ACT})?)`;
/** Before an act said of someone else ("once a pull request merges", "anything that deletes"), it only describes. */
const DESCRIBES = new RegExp(String.raw`\b(?:${WHEN}|that|which|who)\b[^,.;:]*$`, "i");
/** Asking someone, or having their yes, before going on. */
const ASK = String.raw`(?:ask(?:s|ed|ing)?|(?:check|confirm|agree|clear)(?:s|ed|ing)? (?:it |this )?with|(?:gets?|getting|needs?|waits? for|waiting for|with|after|until|once you have) (?:[\w'’-]+ ){0,3}?${YES}|(?:i|we|they|someone|somebody|person|owner|admin|lead|reviewer|teammate|team)(?: has| have|['’]ve)? (?:approve[sd]?(?! (?:the|a|an|each|every|your|our|my) (?:build )?plans?\b)|agree[sd]?|(?:says?|said) (?:yes|ok|okay|so)))`;
/** Something a person is asked for that is no yes: "never ask for a key", "don't ask people to paste one", "don't ask two questions at once". */
const ASKED_ELSE = String.raw`(?! (?:[\w'’-]+ ){0,3}?(?:for|about) (?!(?:[\w'’-]+ ){0,2}?${YES}))(?! (?:[\w'’-]+ ){1,3}?to (?!approve|confirm|check|agree|sign|say))(?! (?:[\w'’-]+ ){0,4}?questions?\b)`;
/** Words that take the asking away: "without asking", "no need to ask", "don't wait for approval". */
const UNASKED = String.raw`(?:without (?:first |even |ever )?(?:asking|checking (?:with|in|first)|confirming|(?:(?:any|an?|my|our|your|the|their|further|prior|explicit) )*${YES})|(?:no|never|don['’]?t|do not|not|needn['’]?t|no longer|skip|stop) (?:(?:need|have|want|bother|even|ever) |to )*(?:ask(?:ing)?\b${ASKED_ELSE}|(?:check|confirm)(?:ing)? with|(?:wait(?:ing)? for |get(?:ting)? )?(?:(?:any|an?|my|our|your|the|their) )*${YES}))`;
/** Earlier in the same sentence, it turns that round: "never push without asking". */
const FORBIDDEN_BEFORE = /\b(?:never|don['’]?t|do not|must not|mustn['’]?t|cannot|can['’]?t|avoid|not|nobody|no one)\b[^.;:]*$/i;
/** Straight before an asking word, it takes it away in words UNASKED doesn't list. */
const NOT_ASKED = /\b(?:without|no need|never|don['’]?t|do not|not|instead of|rather than|stop|skip)\s+(?:[\w'’]+\s+){0,3}$/i;

interface Found {
  at: number;
  end: number;
}
const found = (text: string, source: string): Found[] => [...text.matchAll(new RegExp(String.raw`\b${source}`, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length }));
const overlap = (a: Found, b: Found): boolean => a.at < b.end && b.at < a.end;
/** Where the sentence or the "but" that holds `at` starts, so an ask in one never answers for an act in another. */
const partOf = (text: string, at: number): number => [...text.slice(0, at).matchAll(/[.;:]|\bbut\b/gi)].at(-1)?.index ?? 0;

interface Read {
  /** The acts the words tell an agent to do, that nothing in them says to ask about first. */
  acts: Found[];
  /** Acts named only as a moment, as in "don't ask before you push". */
  moments: Found[];
  /** Where the words take the asking away. */
  unasked: Found[];
  /** The words say to ask, or forbid an act, somewhere. */
  guarded: boolean;
}

function read(raw: string): Read {
  // One space between words, so the patterns can be read.
  const words = raw.replace(/\s+/g, " ");
  const before = (f: Found) => words.slice(0, f.at);
  const unasked = found(words, UNASKED).filter((u) => !FORBIDDEN_BEFORE.test(words.slice(partOf(words, u.at), u.at)));
  const asks = found(words, String.raw`${ASK}\b`).filter((a) => !unasked.some((u) => overlap(a, u)) && !NOT_ASKED.test(before(a)));
  const spans = [...words.matchAll(new RegExp(String.raw`\b${MOMENT}\b`, "gi"))].map((m) => ({ at: m.index + m[0].length - m[1]!.length, end: m.index + m[0].length }));
  const all = found(words, String.raw`${ACT}\b`).filter((a) => !asks.some((k) => overlap(a, k)));
  const forbidden = all.filter((a) => FORBIDS.test(before(a)));
  const isMoment = (a: Found) => spans.some((s) => overlap(a, s)) || (/s$/i.test(words.slice(a.at, a.end)) && DESCRIBES.test(before(a)));
  const allowed = all.filter((a) => !forbidden.includes(a));
  /** Whether an ask answers for this act: said to come first, or said before it in the same part, or as its condition after it. */
  const asked = (act: Found) =>
    asks.some((k) => {
      const next = words.slice(k.end);
      if (/^(?: [\w'’]+){0,3} (?:first|before(?:hand)?)\s*(?:[.,;!]|$)/i.test(next) || /^(?: [\w'’]+){0,2} first\b/i.test(next)) return true;
      // Its own moment: "ask before you push" says nothing about a merge.
      if (/^(?: [\w'’]+){0,3} (?:before|about) /i.test(next)) return false;
      if (partOf(words, k.at) !== partOf(words, act.at)) return false;
      return k.at < act.at || /\b(?:after|once|when|if|with|until|unless)(?: [\w'’-]+){0,3} $/i.test(before(k)) || /^(?:with|after|until|once)\b/i.test(words.slice(k.at));
    });
  return {
    acts: allowed.filter((a) => !isMoment(a) && !asked(a)),
    moments: allowed.filter(isMoment),
    unasked,
    guarded: !unasked.length && (asks.length > 0 || (forbidden.length > 0 && allowed.every(isMoment))),
  };
}

/** What agents would do without asking, as a sentence says it, each once: "push", "merge". Empty when the words name none this reads. */
export function actNames(words: string): string[] {
  const r = read(words);
  const text = words.replace(/\s+/g, " ");
  // "Don't ask before you push" names its act as a moment, after the words that take the asking away.
  const told = [...r.acts, ...r.moments.filter((m) => r.unasked.some((u) => u.at < m.at))].sort((a, b) => a.at - b.at);
  return [...new Set(told.flatMap((a) => ACT_NAMES.find(([re]) => re.test(text.slice(a.at, a.end)))?.[1] ?? []))];
}

/**
 * Whether the words read as letting agents act without asking: they take the asking away, or tell an
 * agent to do one of ACT with nothing in them that says to ask a person first. It leans towards yes,
 * because a label put on by mistake costs one more tap and one left off hides what is being allowed.
 * It reads English only, which is why whoever offers a rule also says so itself (`saidActs`).
 */
export function readsAsActing(words: string): boolean {
  const r = read(words);
  return r.unasked.length > 0 || r.acts.length > 0;
}

/** The label a rule is offered with: what offered it said so, or the words read so. Either is enough. */
export const letsAgentsAct = (words: string, saidActs: boolean): boolean => saidActs || readsAsActing(words);

/**
 * The label after a person writes new words. What was said about the old ones stands until the new
 * ones say to ask, or only forbid.
 */
export const stillLetsAct = (words: string, saidActs: boolean): boolean => readsAsActing(words) || (saidActs && !read(words).guarded);
