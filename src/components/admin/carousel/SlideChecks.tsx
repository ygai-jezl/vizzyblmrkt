"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Lightbulb } from "lucide-react";
import type { Side } from "@/lib/carousel/boxes";
import type { Crossing } from "@/lib/carousel/edges";
import { unfinishedOn } from "@/lib/carousel/checks";
import type { BrandTrouble } from "@/lib/carousel/layout";
import type { SlidePreview } from "@/lib/carousel/preview";
import type { Area, CarouselSlide } from "@/lib/carousel/types";
import type { SlideView, ViewMark } from "@/lib/carousel/view";
import { CHECK_WORDS as W } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { crossingsOn } from "./greysOf";
import { sizeOf } from "./pictureSize";

/** What's left to do on a slide, what is wrong with it and what would make it better. Nothing at all: it says that it's good. */
export function SlideChecks({ slide, look, brand, madeUp }: { slide: CarouselSlide; look: SlidePreview | undefined; brand: readonly BrandTrouble[]; madeUp: boolean }) {
  const cut = useCut(look?.view);
  const left = unfinishedOn(slide).map((what) => W.left[what]);
  const wrong = look ? [...(look.missing.length ? [W.leftOut(look.missing.join(" "))] : []), ...(look.gone.length ? [W.pictureGone] : [])] : [];
  const advice = [...(look?.advice ?? []).map((what) => W.advice[what]), ...(cut === "could_miss" ? [W.cutThrough] : [])];
  const good = look && cut && cut !== "could_miss" && !left.length && !wrong.length && !advice.length;
  return (
    <section aria-labelledby="slide-checks" className="space-y-1.5 text-xs">
      <h2 id="slide-checks" className="font-medium text-neutral-600 dark:text-neutral-400">
        {W.title}
      </h2>
      <ul role="status" className="space-y-1.5">
        {[...left, ...wrong].map((text) => (
          <Line key={text} icon={<CircleAlert size={14} />} text={text} className="text-amber-800 dark:text-amber-300" />
        ))}
        {advice.map((text) => (
          <Line key={text} icon={<Lightbulb size={14} />} text={text} className="text-neutral-700 dark:text-neutral-300" />
        ))}
        {good ? <Line icon={<CircleCheck size={14} />} text={W.good({ guessed: look.guessed, cut, madeUp })} className="text-green-700 dark:text-green-400" /> : null}
        {brand.map((what) => (
          <Line key={what} icon={<Lightbulb size={14} />} text={W.brand[what]} className="text-neutral-500" />
        ))}
      </ul>
    </section>
  );
}

const Line = ({ icon, text, className }: { icon: ReactNode; text: string; className: string }) => (
  <li className={`flex items-start gap-1.5 ${className}`}>
    <span aria-hidden className="mt-px shrink-0">
      {icon}
    </span>
    {text}
  </li>
);

type PictureMark = Extract<ViewMark, { kind: "picture" }>;
/** One of the brand's pictures as the slide shows it. */
interface Shown {
  picture: string;
  /** The part of it that is drawn, which starts lower than the one somebody chose when its ring is far down. */
  area: Area;
  /** The sides that show where it was cut. Not one that runs off the slide, nor the lower one of a picture that fades. */
  sides: Side[];
  /** It goes on past the edge of the slide. */
  past: boolean;
  fade: boolean;
}

export function picturesOn({ width, height, marks }: SlideView): Shown[] {
  return marks
    .filter((mark): mark is PictureMark => mark.kind === "picture")
    .flatMap(({ image, cut, x, y, width: across, height: down, runsOff, fade }) => {
      if (!("picture" in image) || !cut) return [];
      const sides = (["top", "bottom", "left", "right"] as const).filter((side) => !((side === "right" && runsOff?.right) || (side === "bottom" && (runsOff?.bottom || fade))));
      // A pixel is only ever a rounding.
      return [{ picture: image.picture, area: { x: cut.left, y: cut.top, width: cut.width, height: cut.height }, sides, past: x + across > width + 1 || y + down > height + 1, fade: !!fade }];
    });
}

type CutOff = "nothing" | "past" | "through" | "could_miss";
/** What is cut off on a slide, the worst first: by an edge that could miss it, by the edge of the slide, or by an edge with no gap near. */
export function cutOff(shown: readonly { sides: readonly Side[]; past: boolean; fade: boolean; crossed: Partial<Record<Side, Crossing>> | null }[]): CutOff {
  if (shown.some(({ sides, crossed }) => sides.some((side) => crossed?.[side] === "could_miss"))) return "could_miss";
  if (shown.some(({ past }) => past)) return "past";
  // A side at the edge of the slide counts too, and so does a picture that can't be read. One that fades has no lower edge.
  return shown.some(({ crossed, fade }) => !crossed || Object.keys(crossed).some((side) => side !== "bottom" || !fade)) ? "through" : "nothing";
}

/** What is cut off, as far as it's known. Only the browser has the pictures open. */
function useCut(view: SlideView | undefined): CutOff | null {
  // Its words change with every key, and its pictures hardly ever.
  const shown = view ? JSON.stringify(picturesOn(view)) : null;
  const [found, setFound] = useState<{ shown: string; cut: CutOff } | null>(null);
  useEffect(() => {
    if (!shown || shown === NONE) return;
    let here = true;
    void (async () => {
      const each = [];
      for (const one of JSON.parse(shown) as Shown[]) {
        const src = brandAssetFileUrl(one.picture);
        const size = await sizeOf(src);
        each.push({ ...one, crossed: size && (await crossingsOn(src, size, one.area)) });
      }
      if (here) setFound({ shown, cut: cutOff(each) });
    })();
    return () => {
      here = false;
    };
  }, [shown]);
  if (shown === NONE) return "nothing";
  return shown && found?.shown === shown ? found.cut : null;
}
const NONE = "[]";
