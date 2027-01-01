import type { Picture } from "../crop";
import { layOut, type SlideBrand } from "../layout";
import { cutsOn, SLIDE_SIZE, type Area, type CarouselSlide, type Cut } from "../types";
import type { Screen } from "./crops";
import { wholeRows } from "./gaps";

/** The space under the last picture. */
const UNDER = 84;
/** How much smaller than it was a crop may get here, before running off the slide looks better. */
const LEAST_LEFT = 0.45;

const asPicture = ({ width, height, density, madeUp }: Screen): Picture => ({ image: new Uint8Array(), width, height, density, ...(madeUp ? { madeUp } : {}) });

/**
 * A slide of screens whose pictures are too tall for the room under its words, with the tall ones cut
 * after a whole row so that all of them show. The layout itself says how much room there is, in the
 * brand's own fonts. A ring is never cut off.
 */
export function fitted(slide: CarouselSlide, place: { number: number; of: number }, brand: SlideBrand, screens: ReadonlyMap<string, Screen>): CarouselSlide {
  if (slide.kind !== "screens") return slide;
  const pictures = new Map([...screens].map(([id, screen]) => [id, asPicture(screen)]));
  let now = slide;
  // Cut once, a picture comes out larger, so it's looked at again.
  for (let look = 0; look < 3; look++) {
    const shown = layOut(now, place, brand, pictures).slide.marks.filter((mark) => mark.kind === "picture" && mark.cut);
    const cuts = now.cuts.map((cut, i): Cut => {
      const mark = shown[i];
      const screen = screens.get(cut.picture);
      const over = mark?.kind === "picture" ? mark.y + mark.height - (SLIDE_SIZE.height - UNDER) : 0;
      if (!screen || mark?.kind !== "picture" || over <= 2) return cut;
      const zoom = mark.width / (cut.area.width / screen.density);
      const tall = cut.area.height / screen.density;
      const area = wholeRows(cut.area, Math.max(tall - over / zoom, tall * LEAST_LEFT), screen);
      return cut.ring && bottomOf(cut.ring) > bottomOf(area) ? cut : { ...cut, area };
    });
    if (cuts.every((cut, i) => cut === now.cuts[i])) break;
    now = { ...now, cuts };
  }
  return now;
}

const bottomOf = ({ y, height }: Area) => y + height;

/** Whether all of a slide's pictures are ones we have open. */
export const hasOpen = (slide: CarouselSlide, screens: ReadonlyMap<string, Screen>): boolean => cutsOn(slide).every(({ picture }) => screens.has(picture));
