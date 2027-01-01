import { coverPicture, coversOf } from "../edit";
import type { CarouselSlide, CarouselWords, Cover } from "../types";
import { held, unionOf, type Chosen } from "./crops";

/** Puts what was chosen on a slide. */
export function withCuts(slide: CarouselSlide, cuts: Chosen["cuts"]): CarouselSlide {
  if (slide.kind === "screens") return { ...slide, cuts };
  return slide.kind === "cover" || slide.kind === "phone" ? { ...slide, cut: cuts[0] } : slide;
}

/** Somebody's details, covered on every slide that shows their picture. With no room for one more, one cover goes over all of that picture's. */
export function withCovers(words: CarouselWords, covers: readonly Cover[]): CarouselWords {
  return covers.reduce((now, { picture, ...area }) => {
    const covered = coversOf(now, picture);
    if (covered.some((each) => held(area, each) === 1)) return now;
    const more = coverPicture(now, picture, [...covered, area]);
    return more === now ? coverPicture(now, picture, [unionOf([...covered, area])]) : more;
  }, words);
}
