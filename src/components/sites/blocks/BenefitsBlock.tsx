import { BLOCK_LIMITS, type BenefitsBlock as Benefits } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS, sitePageLine } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * Benefits: a heading, then 2 to 4 items, each a title and a line. An item without a title is left
 * out of the page; while editing, every item shows so each can be filled.
 */
export function BenefitsBlock({ block, edit }: { block: Benefits; edit?: BlockEdit }) {
  const items = edit ? block.items.map((item, i) => ({ item, i })) : block.items.map((item, i) => ({ item, i })).filter(({ item }) => item.title !== "");
  const heading = block.heading || edit;
  return (
    <section className="ygp-benefits" aria-labelledby={heading ? "ygp-benefits" : undefined}>
      {heading ? (
        <h2 id="ygp-benefits" className="ygp-h2">
          {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.sectionHeading, max: BLOCK_LIMITS.sectionHeading, multiline: false })}
        </h2>
      ) : null}
      <ul className="ygp-list">
        {items.map(({ item, i }) => (
          <li key={i} className="ygp-item">
            <h3 className="ygp-h3">{fieldOf(edit, { blockId: block.id, path: `items.${i}.title`, value: item.title, label: sitePageLine(F.benefitTitle, { n: i + 1 }), max: BLOCK_LIMITS.benefitTitle, multiline: false })}</h3>
            {item.line || edit ? <p>{fieldOf(edit, { blockId: block.id, path: `items.${i}.line`, value: item.line, label: sitePageLine(F.benefitLine, { n: i + 1 }), max: BLOCK_LIMITS.benefitLine, multiline: true })}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
