import { newId } from "@/lib/carousel/edit";
import { cleanText } from "@/lib/sites/blocks/schema";
import { eachAddress, quotesSomeone, undash } from "@/lib/sites/vizzy/floor";
import { addressesIn, isNamed } from "./given";
import { LINK, plainAddress } from "./links";
import { unmarked } from "./text";
import { RELEASE_LIMITS as L, type ReleaseWords } from "./types";
import { RELEASE_GAPS } from "./words";

/**
 * Holds what an AI wrote in a release to what it was given, whether it wrote all of it (write.ts) or
 * changed some of it (change.ts), so nothing rests on the AI keeping to its prompt:
 * - a quote is always a suggestion, and somebody nobody named is taken off it, which then asks who said it;
 * - somebody's words in a paragraph get a gap after them, as no box asks anybody to agree to those;
 * - an address nobody gave becomes a gap to fill in;
 * - Markdown nobody asked for, and dashes as punctuation, come off.
 * Its numbers are for somebody to look at (checks.ts), and its place and its day are held where they are used. Pure.
 */

/** Square brackets in a wide script are square brackets, and Markdown nobody asked for comes off. */
const withoutMarkup = (said: string) =>
  cleanText(said)
    .replace(/［/g, "[")
    .replace(/］/g, "]")
    .replace(/^(?:#{1,6}|>|[-*+]) +/gm, "")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2");
export const onOneLine = (said: string) => said.replace(/\s*\n\s*/g, " ").trim();

/** `given` is all there is to go by. `people` is what may name somebody to quote, where that is less. */
export function holdTo(given: string, people = given) {
  const addresses = addressesIn(given);
  const isGiven = (address: string) => addresses.has(plainAddress(address));

  const plain = (said: string, max: number): string =>
    undash(eachAddress(withoutMarkup(said).replace(LINK, (link, on: string, to: string) => (isGiven(to) ? link : on)), (address) => (isGiven(address) ? address : address.includes("@") ? RELEASE_GAPS.email : RELEASE_GAPS.web)))
      .slice(0, max)
      .trim();
  /** What the company says in its own voice. Somebody's words belong in a quote, where they are asked to agree to them. */
  const told = (said: string, max: number): string => {
    const words = plain(said, max - RELEASE_GAPS.said.length - 1);
    return quotesSomeone(words, given) ? `${words} ${RELEASE_GAPS.said}` : words;
  };
  return {
    told,
    headline: (said: string): string => onOneLine(told(said, L.headlineMost)).replace(/(?<![.…])[.。]$/, ""),
    /** What somebody says, without marks around it. */
    spoken: (said: string): string => unmarked(onOneLine(plain(said, L.quote))),
    /** Who says it, and nobody when nothing names them. */
    speaker: ({ person, role }: { person: string; role: string }): { person: string; role: string } => {
      const name = onOneLine(person).slice(0, L.person).trim();
      return isNamed(name, people) ? { person: name, role: onOneLine(plain(role, L.role)) } : { person: "", role: "" };
    },
  };
}
export type Hold = ReturnType<typeof holdTo>;

/** A new quote, which nobody has agreed to yet. Null with no words in it. */
export function suggestedQuote(hold: Hold, { text, ...by }: { text: string; person: string; role: string }): Extract<ReleaseWords["blocks"][number], { kind: "quote" }> | null {
  const words = hold.spoken(text);
  return words ? { kind: "quote", id: newId(), words, ...hold.speaker(by), agreed: false } : null;
}
