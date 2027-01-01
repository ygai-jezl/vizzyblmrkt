import { held } from "../boxes";
import { ROUND_RING, type Picture } from "../crop";
import { withPictures } from "../edit";
import { layOut, type SlideBrand } from "../layout";
import { SLIDE_SIZE, type Area, type CarouselSlide, type Cut } from "../types";
import type { Screen } from "./crops";
import { wholeRows } from "./gaps";
import type { ScreenPart } from "./parts";

/** The space under the last picture. */
const UNDER = 84;
/** How much smaller than it was a crop may get here, before running off the slide looks better. */
const LEAST_LEFT = 0.45;
/** Less than this much of the room used, and all of it a size smaller shows more. */
const LOSES = 0.5;
/** A card cut shorter than this says too little beside another picture. */
const CARD_LEFT = 0.6;
/** What a chart or a diagram may lose of its foot, in the page's pixels: its border, and never the words under its bars. */
const BORDER = 4;

const asPicture = ({ width, height, density, madeUp }: Screen): Picture => ({ image: new Uint8Array(), width, height, density, ...(madeUp ? { madeUp } : {}) });

/**
 * A slide of screens whose pictures are too tall for the room under its words, with the tallest cut
 * after a whole row so that all of them show. The layout itself says how much room there is, in the
 * brand's own fonts. One in `staying` is somebody's own, and isn't touched. No crop is cut through its ring, and a ring that is still too low to show is left out.
 * A chart or a diagram has no rows to cut after, and half of one says nothing: it gets the slide to itself, and is made smaller when that isn't enough. A card that would lose most of itself leaves the slide to the other picture.
 */
export function fitted(slide: CarouselSlide, place: { number: number; of: number }, brand: SlideBrand, screens: ReadonlyMap<string, Screen>, staying: readonly Cut[] = []): CarouselSlide {
  if (slide.kind !== "screens" && slide.kind !== "cover") return slide;
  const pictures = new Map([...screens].map(([id, screen]) => [id, asPicture(screen)]));
  const picturesOn = (each: CarouselSlide) => layOut(each, place, brand, pictures).slide.marks.flatMap((mark) => (mark.kind === "picture" && mark.cut ? [{ ...mark, top: mark.cut.top }] : []));
  // To show a ring that is too low, the layout leaves out what is above it. What is above it is what was chosen.
  const withoutLowRing = <C extends Cut>(cut: C, mark?: { top: number }): C => (cut.ring && mark && mark.top > cut.area.y ? { ...cut, ring: undefined } : cut);
  if (slide.kind === "cover") {
    if (!slide.cut?.ring) return slide;
    const { area, ring } = slide.cut;
    const [mark] = picturesOn(slide);
    if (!mark || mark.x + mark.width >= SLIDE_SIZE.width - 1) return { ...slide, cut: withoutLowRing(slide.cut, mark) };
    // A ring as wide as its picture makes that smaller, so it stops just before the edge it should run off. The ring ends a little sooner instead.
    const end = area.x + Math.floor((area.width * (SLIDE_SIZE.width - ROUND_RING - mark.x)) / (SLIDE_SIZE.width - mark.x));
    if (ring.x + ring.width <= end) return { ...slide, cut: withoutLowRing(slide.cut, mark) };
    const cut = { ...slide.cut, ring: { ...ring, width: end - ring.x } };
    return { ...slide, cut: withoutLowRing(cut, picturesOn({ ...slide, cut })[0]) };
  }
  let now = slide;
  // Cut once, a picture comes out larger, so it's looked at again.
  for (let look = 0; look < 6; look++) {
    const shown = picturesOn(now);
    const over = Math.max(0, ...shown.map((mark) => mark.y + mark.height - (SLIDE_SIZE.height - UNDER)));
    if (over <= 2 || shown.length < now.cuts.length) break;
    // One under the other they share the room. Side by side each has all of it.
    const stacked = shown.every((mark, i) => !i || mark.y > shown[i - 1]!.y);
    const heights = shown.map(({ height }) => height);
    const most = stacked ? level(heights, heights.reduce((sum, height) => sum + height, 0) - over) : Math.max(...heights) - over;
    let whole: number | undefined;
    let spare: number | undefined;
    const cuts = now.cuts.map((cut, i): Cut => {
      const screen = screens.get(cut.picture);
      const { width, height } = shown[i]!;
      if (!screen || height <= most || cut.whole || staying.includes(cut)) return cut;
      const first = slide.cuts[i]!.area;
      const zoom = width / (cut.area.width / screen.density);
      const tall = first.height / screen.density;
      const area = wholeRows(cut.area, Math.max(most / zoom, tall * LEAST_LEFT), screen);
      const halves = ({ kind, area: part }: ScreenPart) => (kind === "chart" || kind === "diagram") && held(part, first) > 0.9 && bottomOf(area) < Math.min(bottomOf(part), bottomOf(first)) - BORDER * screen.density;
      // Cut after its last whole row it would lose most of what there is room for, as where one tall card stands under a row of buttons.
      const losesMost = now.cuts.length === 1 && area.height < (most / zoom) * screen.density * LOSES;
      if (losesMost || screen.map.parts.some(halves)) {
        whole ??= i;
        return cut;
      }
      // Half a card says nothing either, and here there is another picture that does.
      const isCard = ({ kind, area: part }: ScreenPart) => (kind === "card" || kind === "item") && held(part, first) > 0.9 && held(first, part) > 0.5;
      if (now.cuts.length > 1 && area.height < first.height * CARD_LEFT && screen.map.parts.some(isCard)) spare = i;
      return area.height >= cut.area.height || (cut.ring && bottomOf(cut.ring) > bottomOf(area)) ? cut : { ...cut, area };
    });
    if (whole === undefined && spare !== undefined && !staying.length) return fitted(withPictures(slide, slide.cuts.filter((_, i) => i !== spare)), place, brand, screens);
    if (whole !== undefined) {
      if (now.cuts.length > 1 && !staying.length) return fitted(withPictures(slide, [slide.cuts[whole]!]), place, brand, screens);
      now = { ...now, cuts: now.cuts.map((cut, i) => (i === whole ? { ...cut, whole: true } : cut)) };
      continue;
    }
    if (cuts.every((cut, i) => cut === now.cuts[i])) break;
    now = { ...now, cuts };
  }
  const shown = picturesOn(now);
  return shown.length < now.cuts.length ? now : { ...now, cuts: now.cuts.map((cut, i) => (staying.includes(cut) ? cut : withoutLowRing(cut, shown[i]))) };
}

/** How tall the tallest may be for all of them to take no more than `room`. The short ones keep their height. */
function level(heights: readonly number[], room: number): number {
  const short = [...heights].sort((a, b) => a - b);
  let left = room;
  for (const [i, height] of short.entries()) {
    const each = left / (short.length - i);
    if (height > each) return each;
    left -= height;
  }
  return Infinity;
}

const bottomOf = ({ y, height }: Area) => y + height;
