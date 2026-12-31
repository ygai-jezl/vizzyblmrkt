"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Lightbulb } from "lucide-react";
import type { Side } from "@/lib/carousel/boxes";
import { unfinishedOn } from "@/lib/carousel/checks";
import type { BrandTrouble } from "@/lib/carousel/layout";
import type { SlidePreview } from "@/lib/carousel/preview";
import { cutsOn, type CarouselSlide, type Cut } from "@/lib/carousel/types";
import { CHECK_WORDS as W } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { runsThrough } from "./greysOf";
import { sizeOf } from "./pictureSize";

/** What's left to do on a slide, what is wrong with it and what would make it better. Nothing at all: it says that it's good. */
export function SlideChecks({ slide, look, brand, madeUp }: { slide: CarouselSlide; look: SlidePreview | undefined; brand: readonly BrandTrouble[]; madeUp: boolean }) {
  const cutThrough = useCutThrough(slide);
  const left = unfinishedOn(slide).map((what) => W.left[what]);
  const wrong = look ? [...(look.missing.length ? [W.leftOut(look.missing.join(" "))] : []), ...(look.gone.length ? [W.pictureGone] : [])] : [];
  const advice = [...(look?.advice ?? []).map((what) => W.advice[what]), ...(cutThrough ? [W.cutThrough] : [])];
  const good = look && !left.length && !wrong.length && !advice.length;
  return (
    <section aria-label={W.title} className="text-xs">
      <ul role="status" className="space-y-1.5">
        {[...left, ...wrong].map((text) => (
          <Line key={text} icon={<CircleAlert size={14} />} text={text} className="text-amber-800 dark:text-amber-300" />
        ))}
        {advice.map((text) => (
          <Line key={text} icon={<Lightbulb size={14} />} text={text} className="text-neutral-700 dark:text-neutral-300" />
        ))}
        {good ? <Line icon={<CircleCheck size={14} />} text={madeUp ? W.goodMadeUp : W.good} className="text-green-700 dark:text-green-400" /> : null}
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

/** The sides of a picture that show where it was cut. A cover's runs off the slide to the right and a phone's off the bottom, and one that fades has no lower edge. */
export function edgesShown(slide: CarouselSlide, fade?: boolean): Side[] {
  const sides: Side[] = slide.kind === "cover" ? ["top", "left"] : slide.kind === "phone" ? ["top", "left", "right"] : ["top", "bottom", "left", "right"];
  return fade ? sides.filter((side) => side !== "bottom") : sides;
}

/** Whether an edge of one of its pictures cuts through something. Only the browser has the pictures open. */
function useCutThrough(slide: CarouselSlide): boolean {
  // Its words change with every key, and its pictures hardly ever.
  const shown = JSON.stringify(cutsOn(slide).map((cut) => ({ ...cut, sides: edgesShown(slide, cut.fade) })));
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    void (async () => {
      for (const { picture, area, sides } of JSON.parse(shown) as (Cut & { sides: Side[] })[]) {
        const src = brandAssetFileUrl(picture);
        const size = await sizeOf(src);
        if (size && (await runsThrough(src, size, area, sides))) return here && setFound(shown);
      }
    })();
    return () => {
      here = false;
    };
  }, [shown]);
  return found === shown;
}
