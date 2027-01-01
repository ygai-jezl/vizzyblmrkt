import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { loadSlideBrand } from "./brand";
import { adviceOn, type Advice } from "./checks";
import { altOf, openCovered, type OpenPicture, type Picture } from "./crop";
import { lookInTurn } from "./draw/queue";
import { layOut, type BrandTrouble, type SlideBrand } from "./layout";
import type { Tone } from "./look";
import { measuredPictures } from "./pictures";
import { cutsOn, wordsOn, type CarouselWords } from "./types";
import { viewOf, type SlideView, type ViewImage } from "./view";

/** One slide as it looks, and what somebody has to know about it. */
export interface SlidePreview {
  id: string;
  view: SlideView;
  /** What its pictures show, as the PDF says it. */
  alt: string;
  /** Characters no font of the brand's could draw, and pictures that are gone or can't be opened. */
  missing: string[];
  gone: string[];
  /** What would make it better. */
  advice: Advice[];
  /** Nothing said how sharp one of its pictures' screens was, so whether its words are large enough isn't sure. */
  guessed?: boolean;
}

export interface CarouselPreview {
  slides: SlidePreview[];
  /** The brand's logo on each ground, where a view only names it. It comes with a look at every slide. */
  logos?: Partial<Record<Tone, string>>;
  /** What of Brand couldn't be used as it is. It comes with the logos. */
  brand?: BrandTrouble[];
}

/** A carousel's slides as they look right now, saved or not. `only`: the ids of the ones to look at. */
export async function previewCarousel(ctx: TenantContext, words: CarouselWords, only?: readonly string[]): Promise<CarouselPreview> {
  const brand = await loadSlideBrand(ctx, await getTenantById(ctx.tenantId), words.slides.flatMap(wordsOn));
  return { slides: await lookAt(words, brand, measuredPictures(ctx), only), ...(only ? {} : { logos: logosOf(brand), brand: brand.trouble ?? [] }) };
}

/** Lays slides out without painting them. Their pictures are read first, so a slow one holds up nobody else's turn. */
export async function lookAt({ slides, covers }: CarouselWords, brand: SlideBrand, open: OpenPicture, only?: readonly string[]): Promise<SlidePreview[]> {
  const images = new Map<Uint8Array, ViewImage>();
  for (const tone of ["dark", "light"] as const) {
    const logo = brand.logos[tone];
    if (logo) images.set(logo.image, { logo: tone, width: logo.width, height: logo.height });
  }
  const covered = openCovered(open, { covers });
  const wanted = [...slides.entries()].filter(([, slide]) => !only || only.includes(slide.id));
  const opened = new Map<string, Picture | null>();
  for (const { picture: id } of wanted.flatMap(([, slide]) => cutsOn(slide))) {
    if (!opened.has(id)) opened.set(id, await covered(id));
  }
  return lookInTurn(async () => wanted.map(([index, slide]) => {
    const pictures = new Map<string, Picture>();
    for (const { picture: id } of cutsOn(slide)) {
      const picture = opened.get(id);
      if (!picture) continue;
      pictures.set(id, picture);
      images.set(picture.image, { picture: id, width: picture.width, height: picture.height });
    }
    const { slide: marks, missing, gone } = layOut(slide, { number: index + 1, of: slides.length }, brand, pictures);
    return { id: slide.id, view: viewOf(marks, brand.fonts, images), alt: altOf(slide, pictures), missing, gone, advice: adviceOn(slide, marks.marks, pictures), ...([...pictures.values()].some(({ guessed }) => guessed) ? { guessed: true } : {}) };
  }));
}

function logosOf({ logos }: SlideBrand): Partial<Record<Tone, string>> {
  return Object.fromEntries(Object.entries(logos).flatMap(([tone, logo]) => (logo ? [[tone, `data:image/png;base64,${Buffer.from(logo.image).toString("base64")}`]] : [])));
}
