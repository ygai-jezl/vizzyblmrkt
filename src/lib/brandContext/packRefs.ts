import { hashedRef, inputRef } from "@/lib/agents/inputs";
import type { ContextPack } from "./pack";

/**
 * The context pack's refs of the inputs (STAMP_INPUTS_ENABLED, src/lib/agents/inputs.ts), and the
 * pack as replies send it, with those refs taken off. Server only.
 */

/** The pack's parts made of lines. */
export const LINE_PARTS = ["map", "strategy", "ideas", "yours", "theirs", "research", "numbers", "learned"] as const;

/**
 * What the pack read, as refs of the inputs: the question and subject it is about, each line's own
 * ref (a search hit, a Learned list entry), and for a line with no id a hash of its source, link,
 * date and words, so a changed line shows. Ids and hashes only.
 */
export function packRefs(pack: ContextPack): string[] {
  const refs: Array<string | null> = [inputRef("q", pack.about.questionId), inputRef("sub", pack.about.subjectId)];
  for (const key of LINE_PARTS) for (const l of pack[key] ?? []) refs.push(l.ref ?? hashedRef("cl", l.source, l.url, l.at, l.text));
  return refs.filter((r): r is string => r !== null);
}

/** The pack with every line's ref taken off, as any reply sends it. */
export function withoutRefs<T extends Partial<Pick<ContextPack, (typeof LINE_PARTS)[number]>>>(pack: T): T {
  const out = { ...pack };
  for (const key of LINE_PARTS) {
    const lines = out[key];
    if (lines) out[key] = lines.map(({ ref: _ref, ...line }) => line) as T[typeof key];
  }
  return out;
}
