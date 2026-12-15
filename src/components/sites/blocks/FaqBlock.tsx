import { BLOCK_LIMITS, type FaqBlock as Faq } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS, sitePageLine } from "@/lib/sites/words";
import type { BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * Up to eight questions, each opening to its answer. While editing, every question shows open
 * (empty ones too), since a question that folds away can't be typed into.
 */
export function FaqBlock({ block, heading, edit }: { block: Faq; heading: string; edit?: BlockEdit }) {
  if (edit) {
    return (
      <section className="ygp-faq" aria-labelledby="ygp-faq">
        <h2 id="ygp-faq" className="ygp-h2">
          {heading}
        </h2>
        {block.items.map((q, i) => {
          const n = i + 1;
          return (
            <div key={i} className="ygp-faq-item">
              <p className="ygp-faq-q">{edit({ blockId: block.id, path: `items.${i}.question`, value: q.question, label: sitePageLine(F.question, { n }), max: BLOCK_LIMITS.question, multiline: false })}</p>
              <p>{edit({ blockId: block.id, path: `items.${i}.answer`, value: q.answer, label: sitePageLine(F.answer, { n }), max: BLOCK_LIMITS.answer, multiline: true })}</p>
            </div>
          );
        })}
      </section>
    );
  }
  const items = block.items.filter((q) => q.question !== "" && q.answer !== "");
  return (
    <section className="ygp-faq" aria-labelledby="ygp-faq">
      <h2 id="ygp-faq" className="ygp-h2">
        {heading}
      </h2>
      {items.map((q, i) => (
        <details key={i}>
          <summary>{q.question}</summary>
          <p>{q.answer}</p>
        </details>
      ))}
    </section>
  );
}
