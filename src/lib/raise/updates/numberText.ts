import { dayWords } from "@/lib/raise/docs/text";
import type { MetricBlock } from "@/lib/raise/docs/types";
import { RAISE_UPDATE_LIMITS as L, type RaiseUpdate, type UpdateNumber } from "./types";
import { CHANGE_WORDS, EMAIL_LABEL_WORDS } from "./words";

/** An update's numbers in words, pure and client safe: the editor and the email both use these. */

/** Whether two blocks are the same number, so one can be compared with the other. */
export function sameNumber(a: MetricBlock, b: MetricBlock): boolean {
  if (a.meaning !== b.meaning || a.unit !== b.unit || (a.currency ?? "") !== (b.currency ?? "")) return false;
  if (a.meaning === "typed") return (a.about ?? a.name) === (b.about ?? b.name);
  return a.grain === b.grain && a.weeks === b.weeks && a.months === b.months && a.days === b.days && (a.launchId ?? "") === (b.launchId ?? "") && (a.productId ?? "") === (b.productId ?? "");
}

/** Two tools count the same number in their own ways, so a figure from one never moved against the other's. */
const otherTool = (a: MetricBlock, b: MetricBlock) => a.source.kind === "connected" && b.source.kind === "connected" && a.source.connector !== b.source.connector;

/** Each number with the same number in the last update sent, when it had a figure and came from the same tool. Pure. */
export function withWas(blocks: readonly MetricBlock[], last: Pick<RaiseUpdate, "numbers" | "month"> | null): UpdateNumber[] {
  return blocks.slice(0, L.numbers).map((block) => {
    const prev = last?.numbers.find((p) => p.block.value !== null && sameNumber(p.block, block) && !otherTool(p.block, block))?.block;
    return prev && prev.value !== null ? { block, was: { value: prev.value, display: prev.display, month: last!.month } } : { block };
  });
}

/** "Up from $5,400 in the October update", the same when both read the same, or null when there's nothing to compare. Pure. */
export function changeWords(n: UpdateNumber): string | null {
  if (!n.was || n.block.value === null) return null;
  if (n.block.display === n.was.display) return CHANGE_WORDS.same(n.was.month);
  if (n.block.value > n.was.value) return CHANGE_WORDS.up(n.was.display, n.was.month);
  if (n.block.value < n.was.value) return CHANGE_WORDS.down(n.was.display, n.was.month);
  return CHANGE_WORDS.same(n.was.month);
}

/** Where a number came from, as the email says it to an investor: "From Stripe, 30 Nov". Pure. */
export function emailLabel(b: Pick<MetricBlock, "source" | "asOf">, brand: string, now: Date = new Date()): string {
  const day = dayWords(b.asOf, now);
  if (b.source.kind === "connected" && b.source.connector) return EMAIL_LABEL_WORDS.tool(b.source.connector, day);
  if (b.source.kind !== "typed") return EMAIL_LABEL_WORDS.own(brand, day);
  return b.source.from ? EMAIL_LABEL_WORDS.typedFrom(b.source.from, day) : EMAIL_LABEL_WORDS.typed(day);
}

