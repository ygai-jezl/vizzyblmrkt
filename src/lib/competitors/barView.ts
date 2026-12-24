import type { BlogTheirBar } from "@/lib/types/contentPlan";

/**
 * The bar (CREATE_BLOG_BAR_ENABLED) in words, for the brief and the writer. Pure and client-safe.
 */

type Range = { min: number; max: number } | null | undefined;

const count = (n: number) => n.toLocaleString("en-US");

function range(r: Range, one: string, many: string): string {
  if (!r) return "";
  return r.min === r.max ? `${count(r.min)} ${r.min === 1 ? one : many}` : `${count(r.min)} to ${count(r.max)} ${many}`;
}

/** How deep their articles go: "5 to 7 sections, 1,100 to 1,600 words", "6 sections, 1,400 words", or "" when neither is known. */
export function barDepth(bar: Pick<BlogTheirBar, "sections" | "words"> | null | undefined): string {
  return [range(bar?.sections, "section", "sections"), range(bar?.words, "word", "words")].filter(Boolean).join(", ");
}

/** The box's title on the brief. */
export const BAR_TITLE = "The bar";
/** The pointer under the bar, when the brief has questions none of their articles answer. */
export const BAR_BEAT_NOBODY = "Beat it with stronger evidence from your own proof, and answer what nobody answers below.";
/** The pointer under the bar otherwise. */
export const BAR_BEAT = "Beat it with stronger evidence from your own proof.";

/** "From 3 of their articles": how many articles the bar was worked out from. */
export function barFrom(bar: Pick<BlogTheirBar, "from">): string {
  return `From ${bar.from} of their articles`;
}

/** The bar's lines on the brief, each with its label; a line not known is left out. */
export function barLines(bar: BlogTheirBar | null | undefined): Array<{ label: string; text: string }> {
  if (!bar) return [];
  return [
    { label: "How deep they go", text: barDepth(bar) },
    { label: "What they argue", text: bar.argue.trim() },
    { label: "Their evidence", text: bar.evidence.trim() },
  ].filter((l) => l.text);
}
