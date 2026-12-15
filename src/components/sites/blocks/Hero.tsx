import type { HeroBlock } from "@/lib/sites/blocks/schema";

/** The page's top: a short line, the page's one main heading, a line under it, and a button to the form. */
export function Hero({ block, logoUrl, brandName }: { block: HeroBlock; logoUrl: string | null; brandName: string }) {
  return (
    <section className="ygp-hero" aria-labelledby="ygp-heading">
      {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own logo, from its kit's store, sized by the look's CSS. */}
      {logoUrl ? <img className="ygp-logo" src={logoUrl} alt={brandName} /> : null}
      {block.eyebrow ? <p className="ygp-eyebrow">{block.eyebrow}</p> : null}
      <h1 id="ygp-heading" className="ygp-h1">
        {block.heading}
      </h1>
      {block.lede ? <p className="ygp-lede">{block.lede}</p> : null}
      {block.button ? (
        <a className="ygp-button" href="#join">
          {block.button}
        </a>
      ) : null}
    </section>
  );
}
