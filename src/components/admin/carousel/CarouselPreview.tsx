"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CarouselWords } from "@/lib/carousel/types";
import { EDITOR_WORDS, FILE_WORDS as W } from "@/lib/carousel/words";
import { truncateSeeMore } from "@/lib/distribute/preview/linkedin";
import { Dialog } from "./Dialog";
import type { Looks } from "./looker";
import { readOut, SlideShown } from "./SlideShown";

/** The post as people meet it in their feed: its first words, then the slides, one at a time. */
export function CarouselPreview({ body, words: { title, slides }, looks, onClose }: { body: string; words: CarouselWords; looks: Looks; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const slide = slides[at];
  const look = slide && looks.slides.get(slide.id);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (by) setAt((was) => Math.min(slides.length - 1, Math.max(0, was + by)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides.length]);

  const { visible, truncated } = truncateSeeMore(body);
  const turn = "absolute top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80 disabled:hidden";
  return (
    <Dialog onClose={onClose} title={W.preview}>
      <div className="space-y-3">
        <p className="whitespace-pre-wrap text-sm">
          {visible.trim() ? visible : <span className="text-neutral-500">{W.noPost}</span>}
          {truncated ? <span className="text-neutral-500"> {W.seeMore}</span> : null}
        </p>
        <div className="overflow-hidden rounded-md border border-neutral-200 dark:border-neutral-800">
          <div className="relative">
            {slide ? <SlideShown look={look} logos={looks.logos} label={readOut(slide, at + 1, slides.length, look)} className="w-full" /> : null}
            <button type="button" aria-label={W.previous} disabled={at === 0} onClick={() => setAt(at - 1)} className={`${turn} left-2`}>
              <ChevronLeft size={18} />
            </button>
            <button type="button" aria-label={W.next} disabled={at >= slides.length - 1} onClick={() => setAt(at + 1)} className={`${turn} right-2`}>
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-neutral-200 px-3 py-2 text-xs text-neutral-500 dark:border-neutral-800">
            <span className="truncate">{title}</span>
            <span className="shrink-0">{EDITOR_WORDS.slide(at + 1, slides.length)}</span>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
