import { BLOCK_LIMITS, type ProblemBlock as Problem } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/** The problem the idea solves: a heading and a paragraph. The page draws it once it has a heading. */
export function ProblemBlock({ block, edit }: { block: Problem; edit?: BlockEdit }) {
  return (
    <section className="ygp-problem" aria-labelledby="ygp-problem">
      <h2 id="ygp-problem" className="ygp-h2">
        {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.sectionHeading, max: BLOCK_LIMITS.sectionHeading, multiline: false })}
      </h2>
      {block.body || edit ? <p className="ygp-text">{fieldOf(edit, { blockId: block.id, path: "body", value: block.body, label: F.paragraph, max: BLOCK_LIMITS.paragraph, multiline: true })}</p> : null}
    </section>
  );
}
