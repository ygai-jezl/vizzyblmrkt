import { useEffect, useState } from "react";
import type { CarouselPreview, SlidePreview } from "@/lib/carousel/preview";
import { cutsOn, type CarouselSlide, type CarouselWords } from "@/lib/carousel/types";

/** How a carousel's slides look, as far as the server has said. */
export interface Looks {
  /** The latest of each slide, by its id: for a moment after a change, still the one before it. */
  slides: ReadonlyMap<string, SlidePreview>;
  logos: NonNullable<CarouselPreview["logos"]>;
  /** What of Brand couldn't be used as it is. */
  brand: NonNullable<CarouselPreview["brand"]>;
  /** Why the last change doesn't show, as the server names it. */
  why?: string;
}

/** What a slide's pictures were like when it was drawn: what's covered on them, and what Brand said about them. */
type On = { covers?: CarouselWords["covers"]; pictures?: unknown };

/** After the last key. */
export const SOON_MS = 150;
/** After it didn't work. */
export const LATER_MS = 3_000;

/**
 * Keeps how the slides look in step with what they say. It asks for the ones that changed, one
 * request at a time, so a slow answer never piles up behind fast typing or shows over a newer one.
 */
export function slideLooker(url: string, onChange: (looks: Looks) => void) {
  const drawn = new Map<string, { slide: CarouselSlide; number: number; of: number; on: On; look: SlidePreview }>();
  let logos: Looks["logos"] | null = null;
  let brand: Looks["brand"] = [];
  let words: CarouselWords = { title: "", slides: [] };
  let on: On = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [asking, stopped] = [false, false];

  /** Those that say something new, or whose number has changed, or that show a picture when something about the pictures has. */
  const behind = ({ slides }: CarouselWords) =>
    slides.flatMap((slide, i) => {
      const last = drawn.get(slide.id);
      const same = last?.slide === slide && last.number === i + 1 && last.of === slides.length;
      return same && (!cutsOn(slide).length || (last.on.covers === on.covers && last.on.pictures === on.pictures)) ? [] : [slide.id];
    });

  function askIn(ms: number): void {
    clearTimeout(timer);
    if (!asking && !stopped && behind(words).length) timer = setTimeout(() => void ask(), ms);
  }

  async function ask(): Promise<void> {
    const [asked, askedOn] = [words, on];
    asking = true;
    // The first answer brings the logos too, so it has to be about every slide.
    const body = JSON.stringify({ carousel: asked, ...(logos ? { only: behind(asked) } : {}) });
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as (Partial<CarouselPreview> & { error?: string }) | null;
    asking = false;
    const why = res?.ok && out?.slides ? undefined : (out?.error ?? "no_answer");
    if (!why && !logos) [logos, brand] = [out!.logos ?? {}, out!.brand ?? []];
    for (const look of (!why && out?.slides) || []) {
      const at = asked.slides.findIndex(({ id }) => id === look.id);
      if (at >= 0) drawn.set(look.id, { slide: asked.slides[at]!, number: at + 1, of: asked.slides.length, on: askedOn, look });
    }
    onChange({ slides: new Map([...drawn].map(([id, { look }]) => [id, look])), logos: logos ?? {}, brand, ...(why ? { why } : {}) });
    // Anything else that went wrong stays wrong until something changes.
    if (!why || why === "busy" || why === "no_answer") askIn(why ? LATER_MS : SOON_MS);
  }

  return {
    /** `pictures`: what Brand says about them. It only has to be another one when that has changed. */
    want(next: CarouselWords, pictures?: unknown): void {
      [words, on, stopped] = [next, { covers: next.covers, pictures }, false];
      askIn(SOON_MS);
    },
    stop(): void {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

export function useLooks(url: string, words: CarouselWords, pictures: unknown): Looks {
  const [looks, setLooks] = useState<Looks>({ slides: new Map(), logos: {}, brand: [] });
  const [looker] = useState(() => slideLooker(url, setLooks));
  useEffect(() => {
    looker.want(words, pictures);
    return () => looker.stop();
  }, [looker, words, pictures]);
  return looks;
}
