import { BLOCK_LIMITS, type HowItWorksBlock as HowItWorks } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS, sitePageLine } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * How it works: a heading, then 2 to 4 steps, numbered in order, each a title and a line. A step
 * without a title is left out of the page; while editing, every step shows so each can be filled.
 */
export function HowItWorksBlock({ block, edit }: { block: HowItWorks; edit?: BlockEdit }) {
  const steps = edit ? block.steps.map((step, i) => ({ step, i })) : block.steps.map((step, i) => ({ step, i })).filter(({ step }) => step.title !== "");
  const heading = block.heading || edit;
  return (
    <section className="ygp-steps" aria-labelledby={heading ? "ygp-steps" : undefined}>
      {heading ? (
        <h2 id="ygp-steps" className="ygp-h2">
          {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.sectionHeading, max: BLOCK_LIMITS.sectionHeading, multiline: false })}
        </h2>
      ) : null}
      <ol className="ygp-list">
        {steps.map(({ step, i }) => (
          <li key={i} className="ygp-item">
            <h3 className="ygp-h3">{fieldOf(edit, { blockId: block.id, path: `steps.${i}.title`, value: step.title, label: sitePageLine(F.stepTitle, { n: i + 1 }), max: BLOCK_LIMITS.stepTitle, multiline: false })}</h3>
            {step.line || edit ? <p>{fieldOf(edit, { blockId: block.id, path: `steps.${i}.line`, value: step.line, label: sitePageLine(F.stepLine, { n: i + 1 }), max: BLOCK_LIMITS.stepLine, multiline: true })}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
