import { isEverydayName } from "@/lib/audience/identityScrubber";
import { withoutOwn } from "@/lib/loops/editLoops/articleText";
import { textRefusalOf } from "@/lib/loops/textCheck";
import { fieldNames, holdsNamed, joinNameSets } from "@/lib/raise/said/introNames";
import { removedTotal, scanText } from "../sessions/scan";
import { RuleWordsSchema } from "./types";

/**
 * What a rule for coding agents may say, and whether it lets them act without asking (Work task 68).
 * Every rule goes through both on its way in and again when a person edits it. Pure: the caller reads
 * the team's names.
 */

/** Why a rule's words can't be kept. */
export type RuleRefusal = "shape" | "contact" | "secret" | "name";

/**
 * Whether these words can be a rule: one line of 1 to 200 characters, with no link, address, handle
 * or phone number, nothing the coding sessions' scan reads as a key or password, and no teammate's
 * name. Refused, never cleaned and kept, so a person always reads the words as they were offered. `team` is the names of the brand's team now, and `own` the names of
 * its brands, which a rule may say even when a teammate's account carries one.
 */
export function ruleRefusalOf(words: string, o: { team: readonly string[]; own: readonly string[] }): RuleRefusal | null {
  if (!RuleWordsSchema.safeParse(words).success) return "shape";
  if (textRefusalOf(words)) return "contact";
  if (removedTotal(scanText(words).removed) > 0) return "secret";
  // A teammate's account can carry the brand's own name, which is no one's. A name that is also a
  // word ("Will") counts only where it is written as a name, so "agents will" stays.
  const own = o.own.map((n) => n.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const team = o.team.filter((n) => !own.some((x) => x.toLowerCase() === n.trim().toLowerCase()));
  const names = joinNameSets(...team.map((name) => fieldNames({ name, firm: "", introducer: "" }, isEverydayName).names));
  return holdsNamed(withoutOwn(words, own), names, { rule: true }) ? "name" : null;
}

/** What an agent would do, in the forms a rule tells it to (ACT_NAMES). */
const ACT = String.raw`(?:(?:force[- ]?|auto[- ]?)?(?:push(?:es|ing)?|merg(?:es?|ing))|(?:re)?deploy(?:s|ing)?|publish(?:es|ing)?|releas(?:es?|ing)(?! notes?\b)|roll(?:s|ing)? out|send(?:s|ing)?|delet(?:es?|ing)|approv(?:es?|ing)|(?:(?:turn|flip)(?:s|ing)? (?:[^,.;]{0,40}?\b)?|(?<!\b(?:a|an|the|its|our|your|each|every|one) )switch(?:es|ing)? (?:(?:it|them|the|this)\b[^,.;]{0,40}?\b)?)(?:on|off))`;
/** The same acts as a sentence says them, each with how it is told apart in what ACT found. */
const ACT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/push/i, "push"],
  [/merg/i, "merge"],
  [/deploy/i, "deploy"],
  [/publish/i, "publish"],
  [/releas/i, "release"],
  [/^roll/i, "roll out a change"],
  [/^send/i, "send anything"],
  [/^delet/i, "delete anything"],
  [/^approv/i, "approve anything"],
  [/^(?:turn|flip|switch)/i, "turn a switch on or off"],
];
/** Said straight before an act, it forbids it: "never push", "don't merge or deploy". */
const FORBIDS = new RegExp(String.raw`\b(?:never|don['’]?t|do not|must not|mustn['’]?t|cannot|can['’]?t|avoid|not)\s+(?:(?:ever|${ACT}|or|and|nor)[\s,]+)*$`, "i");
/** A word that asks, or that waits for a yes. */
const ASK = String.raw`(?:ask(?:s|ed|ing)?|confirm(?:s|ed|ing|ation)?|check(?:s|ing)? with|permission|sign[- ]?off|go[- ]ahead|approval|approved|(?:i|we|they|someone|person|admin|owner|team)\s+approves?|(?:an?|my|our|your|the|their)\s+ok(?:ay)?|(?:says?|said|a|for)\s+yes)`;
/** Before an asking word, it takes the asking away: "without asking", "no need to ask", "don't wait for approval". */
const UNASKED = new RegExp(String.raw`\b(?:without|no need|never|don['’]?t|do not|not|no|skip(?:ping)?|instead of|rather than|stop(?:ping)?)\b(?:\s+[\w'’]+){0,3}?\s+$`, "i");
/** Straight before an act, it makes the act a moment and not a task: "deploy to staging after each merge". */
const MOMENT = /\b(?:after|before|until|since|upon|following)\s+(?:an?|the|each|every|any)\s+$/i;
/** "Once the checks pass," at the start says when, not what to do. */
const WHEN = /^\s*(?:after|once|when|whenever|before|until|if|as soon as|unless|while)\b[^,]*,/i;

const found = (text: string, source: string): Array<{ at: number; end: number }> => [...text.matchAll(new RegExp(String.raw`\b${source}\b`, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length }));

/** The acts the words tell an agent to do: not one they forbid, nor one that only says when. */
function actsIn(words: string): Array<{ at: number; end: number }> {
  const when = WHEN.exec(words)?.[0].length ?? 0;
  return found(words, ACT).filter((a) => a.at >= when && !FORBIDS.test(words.slice(0, a.at)) && !MOMENT.test(words.slice(0, a.at)));
}

/** Those acts as a sentence says them, each once: "push", "merge". Empty when the words name none this reads. */
export function actNames(words: string): string[] {
  return [...new Set(actsIn(words).flatMap((a) => ACT_NAMES.find(([re]) => re.test(words.slice(a.at, a.end)))?.[1] ?? []))];
}

/**
 * Whether the words read as letting agents act without asking: they tell an agent to do one of ACT,
 * and nothing in them says to ask first. It leans towards yes, because a label put on by mistake
 * costs one more tap and one left off hides what is being allowed. It reads English only, which is
 * why whoever offers a rule also says so itself (`saidActs`).
 */
export function readsAsActing(words: string): boolean {
  const acts = actsIn(words);
  if (!acts.length) return false;
  const asks = found(words, ASK).filter((a) => !UNASKED.test(words.slice(0, a.at)));
  // Asking counts where it comes before the act ("ask before you push") or says it comes first ("push, but ask first").
  return !acts.every((act) => asks.some((a) => a.at < act.at || /^\s*(?:\w+\s+){0,2}(?:first|before)\b/i.test(words.slice(a.end))));
}

/** Whether the words say to ask first, with nothing in them taking it away. */
const saysToAsk = (words: string): boolean => found(words, ASK).some((a) => !UNASKED.test(words.slice(0, a.at)));

/**
 * The label a rule carries. What offered it said so, or the words read so: either is enough. Once a
 * person has written an asking word into it, what was said about the old words no longer stands.
 */
export function letsAgentsAct(words: string, saidActs: boolean): boolean {
  return readsAsActing(words) || (saidActs && !saysToAsk(words));
}
