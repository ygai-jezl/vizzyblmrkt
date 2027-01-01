import { withPictures } from "../edit";
import { CAROUSEL_LIMITS as L, cutsOn, type CarouselSlide, type Cut } from "../types";

/** Puts what was chosen on a slide. Where a picture stands and whether it fades is the person's, so a new part of the same one keeps both. */
export function withCuts(slide: CarouselSlide, cuts: readonly Cut[]): CarouselSlide {
  const before = cutsOn(slide);
  return withPictures(
    slide,
    cuts.map((cut) => {
      const { side, fade } = before.find(({ picture }) => picture === cut.picture) ?? {};
      return before.includes(cut) ? cut : { ...cut, ...(side ? { side } : {}), ...(fade ? { fade } : {}) };
    }),
  );
}

/**
 * What a slide shows once `chosen` is on it. Each picture Vizzy chose a part of takes the place it had.
 * `keeps` says which of the others stay, as far as there is room for them.
 */
export function besides(before: readonly Cut[], chosen: readonly Cut[], keeps: (cut: Cut) => boolean): Cut[] {
  const left = [...chosen];
  let room = L.cuts - chosen.length;
  const now = before.flatMap((cut): Cut[] => {
    const at = left.findIndex(({ picture }) => picture === cut.picture);
    if (at >= 0) return left.splice(at, 1);
    return keeps(cut) && !chosen.some(({ picture }) => picture === cut.picture) && room-- > 0 ? [cut] : [];
  });
  return [...now, ...left];
}
