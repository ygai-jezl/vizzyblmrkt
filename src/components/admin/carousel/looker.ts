import { useEffect, useState } from "react";
import type { CarouselPreview, SlidePreview } from "@/lib/carousel/preview";
import type { CarouselSlide, CarouselWords } from "@/lib/carousel/types";

/** How a carousel's slides look, as far as the server has said. */
export interface Looks {
  /** The latest of each slide, by its id: for a moment after a change, still the one before it. */
  slides: ReadonlyMap<string, SlidePreview>;
  logos: NonNullable<CarouselPreview["logos"]>;
  /** Why the last change doesn't show, as the server names it. */
  why?: string;
}

/** After the last key. */
export const SOON_MS = 150;
/** After it didn't work. */
export const LATER_MS = 3_000;

/**
 * Keeps how the slides look in step with what they say. It asks for the ones that changed, one
 * request at a time, so a slow answer never piles up behind fast typing or shows over a newer one.
 */
export function slideLooker(url: string, onChange: (looks: Looks) => void) {
  const drawn = new Map<string, { slide: CarouselSlide; number: number; of: number; look: SlidePreview }>();
  let logos: Looks["logos"] | null = null;
  let words: CarouselWords = { title: "", slides: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [asking, stopped] = [false, false];

  /** Those that say something new, or whose number has changed. */
  const behind = ({ slides }: CarouselWords) =>
    slides.flatMap((slide, i) => {
      const last = drawn.get(slide.id);
      return last?.slide === slide && last.number === i + 1 && last.of === slides.length ? [] : [slide.id];
    });

  function askIn(ms: number): void {
    clearTimeout(timer);
    if (!asking && !stopped && behind(words).length) timer = setTimeout(() => void ask(), ms);
  }

  async function ask(): Promise<void> {
    const asked = words;
    asking = true;
    // The first answer brings the logos too, so it has to be about every slide.
    const body = JSON.stringify({ carousel: asked, ...(logos ? { only: behind(asked) } : {}) });
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as (Partial<CarouselPreview> & { error?: string }) | null;
    asking = false;
    const why = res?.ok && out?.slides ? undefined : (out?.error ?? "no_answer");
    if (!why) logos ??= out!.logos ?? {};
    for (const look of (!why && out?.slides) || []) {
      const at = asked.slides.findIndex(({ id }) => id === look.id);
      if (at >= 0) drawn.set(look.id, { slide: asked.slides[at]!, number: at + 1, of: asked.slides.length, look });
    }
    onChange({ slides: new Map([...drawn].map(([id, { look }]) => [id, look])), logos: logos ?? {}, ...(why ? { why } : {}) });
    // Anything else that went wrong stays wrong until something changes.
    if (!why || why === "busy" || why === "no_answer") askIn(why ? LATER_MS : SOON_MS);
  }

  return {
    want(next: CarouselWords): void {
      [words, stopped] = [next, false];
      askIn(SOON_MS);
    },
    stop(): void {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

export function useLooks(url: string, words: CarouselWords): Looks {
  const [looks, setLooks] = useState<Looks>({ slides: new Map(), logos: {} });
  const [looker] = useState(() => slideLooker(url, setLooks));
  useEffect(() => {
    looker.want(words);
    return () => looker.stop();
  }, [looker, words]);
  return looks;
}
