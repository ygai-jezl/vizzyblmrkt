import { BLOCK_LIMITS, type HeroBlock } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * The page's top: a short line, the page's one main heading, a line under it, and a button to the
 * form. While editing, every field shows (empty ones too, so they can be filled) and the button
 * stays put instead of jumping to the form.
 */
export function Hero({ block, logoUrl, brandName, edit }: { block: HeroBlock; logoUrl: string | null; brandName: string; edit?: BlockEdit }) {
  const field = (path: "eyebrow" | "heading" | "lede" | "button", label: string, multiline = false) =>
    fieldOf(edit, { blockId: block.id, path, value: block[path], label, max: BLOCK_LIMITS[path], multiline });
  return (
    <section className="ygp-hero" aria-labelledby="ygp-heading">
      {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own logo, from its kit's store, sized by the look's CSS. */}
      {logoUrl ? <img className="ygp-logo" src={logoUrl} alt={brandName} /> : null}
      {block.eyebrow || edit ? <p className="ygp-eyebrow">{field("eyebrow", F.eyebrow)}</p> : null}
      <h1 id="ygp-heading" className="ygp-h1">
        {field("heading", F.heading)}
      </h1>
      {block.lede || edit ? <p className="ygp-lede">{field("lede", F.lede, true)}</p> : null}
      {edit ? (
        <span className="ygp-button">{field("button", F.button)}</span>
      ) : block.button ? (
        <a className="ygp-button" href="#join">
          {block.button}
        </a>
      ) : null}
    </section>
  );
}
