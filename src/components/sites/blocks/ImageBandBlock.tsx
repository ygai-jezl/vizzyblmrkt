import { BLOCK_LIMITS, type ImageBandBlock as ImageBand } from "@/lib/sites/blocks/schema";
import type { ShownPicture } from "@/lib/sites/blocks/pictures";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * One wide picture with a caption. It loads only as it comes near the screen, since it is never
 * the page's top. Visitors see it once it has a picture; while editing, a band with none says so.
 */
export function ImageBandBlock({ block, picture, edit }: { block: ImageBand; picture: ShownPicture | null; edit?: BlockEdit }) {
  return (
    <figure className="ygp-band">
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- the brand's own page picture, served at its stored size.
        <img className="ygp-band-picture" src={picture.src} width={picture.width} height={picture.height} alt={picture.alt} loading="lazy" decoding="async" />
      ) : (
        <p className="ygp-band-empty">{SITE_EDITOR_WORDS.noPicture}</p>
      )}
      {block.caption || edit ? (
        <figcaption className="ygp-caption">{fieldOf(edit, { blockId: block.id, path: "caption", value: block.caption, label: F.caption, max: BLOCK_LIMITS.caption, multiline: false })}</figcaption>
      ) : null}
    </figure>
  );
}
