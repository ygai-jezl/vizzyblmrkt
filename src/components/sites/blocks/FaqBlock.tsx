import type { FaqBlock as Faq } from "@/lib/sites/blocks/schema";

/** Up to eight questions, each opening to its answer. */
export function FaqBlock({ block, heading }: { block: Faq; heading: string }) {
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
