import { useVersionSaver, versionSaver, type Saved, type Saving as SavingOf } from "@/components/admin/saving/versionSaver";
import { sameWords, wordsOf } from "@/lib/carousel/edit";
import type { Carousel, CarouselWords } from "@/lib/carousel/types";
import { EDITOR_WORDS as W } from "@/lib/carousel/words";

/** Where saving a carousel stands. */
export type Saving = SavingOf<Carousel>;

const CAROUSEL: Saved<CarouselWords, Carousel> = { name: "carousel", isKept: (words, kept) => sameWords(words, wordsOf(kept)), leave: W.leave };

/** Saves a carousel as somebody changes it, as a press release is saved (saving/versionSaver.ts). */
export const carouselSaver = (url: string, version: number, onChange: (saving: Saving) => void) => versionSaver(CAROUSEL, url, version, onChange);

/** The saver for one post. `onLeft`: they have gone to another page, and something was saved here. */
export const useCarouselSaver = (url: string, version: number, onLeft: () => void) => useVersionSaver(CAROUSEL, url, version, onLeft);
