import type { CarouselSlide } from "../types";
import type { Chosen } from "./crops";

/** Puts what was chosen on a slide. */
export function withCuts(slide: CarouselSlide, cuts: Chosen["cuts"]): CarouselSlide {
  if (slide.kind === "screens") return { ...slide, cuts };
  return slide.kind === "cover" || slide.kind === "phone" ? { ...slide, cut: cuts[0] } : slide;
}
