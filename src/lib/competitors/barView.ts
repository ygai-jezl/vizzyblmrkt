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
