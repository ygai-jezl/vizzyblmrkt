import { BLOCK_LIMITS, type ProofBlock as Proof } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS, sitePageLine } from "@/lib/sites/words";
import type { BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/** Up to three quotes, each with a name and where they're from. While editing, empty quotes show too. */
export function ProofBlock({ block, label, edit }: { block: Proof; label: string; edit?: BlockEdit }) {
  if (edit) {
    return (
      <section className="ygp-proof" aria-label={label}>
        {block.quotes.map((q, i) => {
          const n = i + 1;
          const field = (key: "quote" | "name" | "from", text: string, max: number, multiline = false) =>
            edit({ blockId: block.id, path: `quotes.${i}.${key}`, value: q[key], label: sitePageLine(text, { n }), max, multiline });
          return (
            <figure key={i} className="ygp-quote">
              <blockquote>{field("quote", F.quote, BLOCK_LIMITS.quote, true)}</blockquote>
              <figcaption>
                {field("name", F.quoteName, BLOCK_LIMITS.quoteName)}, {field("from", F.quoteFrom, BLOCK_LIMITS.quoteFrom)}
              </figcaption>
            </figure>
          );
        })}
      </section>
    );
  }
  const quotes = block.quotes.filter((q) => q.quote !== "");
  return (
    <section className="ygp-proof" aria-label={label}>
      {quotes.map((q, i) => (
        <figure key={i} className="ygp-quote">
          <blockquote>{q.quote}</blockquote>
          {q.name || q.from ? <figcaption>{[q.name, q.from].filter(Boolean).join(", ")}</figcaption> : null}
        </figure>
      ))}
    </section>
  );
}
