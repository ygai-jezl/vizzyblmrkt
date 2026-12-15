import type { ProofBlock as Proof } from "@/lib/sites/blocks/schema";

/** Up to three quotes, each with a name and where they're from. */
export function ProofBlock({ block, label }: { block: Proof; label: string }) {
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
