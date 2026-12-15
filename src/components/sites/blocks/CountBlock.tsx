import { BLOCK_LIMITS, COUNT_TOKEN, type CountBlock as Count } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import type { BlockEdit } from "./edit";

/**
 * One line with how many have joined. Drawn only when there is someone to count. While editing,
 * the line shows as typed, with {count} where the number goes.
 */
export function CountBlock({ block, count, edit }: { block: Count; count: string; edit?: BlockEdit }) {
  if (edit) {
    return (
      <p className="ygp-count">
        {edit({ blockId: block.id, path: "line", value: block.line, label: SITE_EDITOR_WORDS.fields.countLine, max: BLOCK_LIMITS.countLine, multiline: false })}
      </p>
    );
  }
  return <p className="ygp-count">{block.line.split(COUNT_TOKEN).join(count)}</p>;
}
