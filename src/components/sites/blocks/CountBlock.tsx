import { COUNT_TOKEN, type CountBlock as Count } from "@/lib/sites/blocks/schema";

/** One line with how many have joined. Drawn only when there is someone to count. */
export function CountBlock({ block, count }: { block: Count; count: string }) {
  return <p className="ygp-count">{block.line.split(COUNT_TOKEN).join(count)}</p>;
}
