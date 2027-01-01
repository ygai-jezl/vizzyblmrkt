import { held } from "../boxes";
import { withPictures } from "../edit";
import { CAROUSEL_LIMITS as L, cutsOn, wordsOn, type CarouselSlide, type Cut } from "../types";
import { OFF_WORDS as W } from "../words";

/** For each new crop, the one it takes over from: of the same picture, and of two the one it shares most with. */
function takenOver(before: readonly Cut[], cuts: readonly Cut[]): (Cut | undefined)[] {
  const left = [...before];
  return cuts.map((cut) => {
    const shares = ({ area }: Cut) => held(cut.area, area);
    const [was] = left.filter((each) => each === cut || each.picture === cut.picture).sort((a, b) => Number(b === cut) - Number(a === cut) || shares(b) - shares(a));
    if (was) left.splice(left.indexOf(was), 1);
    return was;
  });
}

/** Puts what was chosen on a slide. Where a picture stands and whether it fades is the person's, so a new part of the same one keeps both. */
export function withCuts(slide: CarouselSlide, cuts: readonly Cut[]): CarouselSlide {
  const was = takenOver(cutsOn(slide), cuts);
  return withPictures(
    slide,
    cuts.map((cut, i) => {
      const { side, fade } = was[i] ?? {};
      return was[i] === cut ? cut : { ...cut, ...(side ? { side } : {}), ...(fade ? { fade } : {}) };
    }),
  );
}

/**
 * What a slide shows once `chosen` is on it. Each picture Vizzy chose a part of takes the place it had.
 * `keeps` says which of the others stay, as far as there is room for them.
 */
export function besides(before: readonly Cut[], chosen: readonly Cut[], keeps: (cut: Cut) => boolean): Cut[] {
  const was = takenOver(before, chosen);
  let room = L.cuts - chosen.length;
  const now = before.flatMap((cut): Cut[] => {
    const at = was.indexOf(cut);
    if (at >= 0) return [chosen[at]!];
    return keeps(cut) && !chosen.some(({ picture }) => picture === cut.picture) && room-- > 0 ? [cut] : [];
  });
  return [...now, ...chosen.filter((_, i) => !was[i])];
}

/** What somebody had on a slide that isn't there after Vizzy changed it, in words. What it only said or showed another way isn't here. */
export function offOf(before: CarouselSlide, after: CarouselSlide, what: "words" | "picture", titleOf: (picture: string) => string | undefined): string[] {
  if (what === "words") {
    const fewer = (of: (slide: CarouselSlide) => number) => of(before) - of(after);
    const points = fewer((slide) => (slide.kind === "words" ? slide.points.filter((point) => point.trim()).length : 0));
    const figures = fewer((slide) => (slide.kind === "numbers" ? slide.figures.length : 0));
    return [
      ...(before.line?.trim() && !after.line?.trim() ? [W.line] : []),
      ...(points > 0 ? [W.points(points)] : []),
      ...(figures > 0 ? [W.figures(figures)] : []),
      ...(before.kind === "close" && before.ask?.trim() && !(after.kind === "close" && after.ask?.trim()) ? [W.ask] : []),
    ];
  }
  const now = cutsOn(after);
  const was = takenOver(cutsOn(before), now);
  const pictures = cutsOn(before).flatMap((cut) => {
    const title = titleOf(cut.picture) ?? W.picture;
    const next = now[was.indexOf(cut)];
    if (!next) return [now.some(({ picture }) => picture === cut.picture) ? W.part(title) : title];
    return cut.ring && !next.ring ? [W.ring(title)] : [];
  });
  const said = (slide: CarouselSlide) => wordsOn({ ...slide, alt: undefined });
  const words = said(before).filter((each) => !said(after).includes(each));
  return [...new Set([...pictures, ...(before.kind === "phone" && before.cut && after.kind !== "phone" ? [W.phone] : []), ...words.map((each) => `“${each}”`)])];
}
