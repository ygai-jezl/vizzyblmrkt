"use client";

import type { SlidePreview } from "@/lib/carousel/preview";
import { wordsOn, type CarouselSlide } from "@/lib/carousel/types";
import { EDITOR_WORDS as W } from "@/lib/carousel/words";
import { DrawnSlide, type Logos } from "./DrawnSlide";

/** A slide as it looks, or its place while it's drawn for the first time. */
export function SlideShown({ look, logos, label, className = "" }: { look: SlidePreview | undefined; logos: Logos; label?: string; className?: string }) {
  if (look) return <DrawnSlide view={look.view} logos={logos} label={label} className={className} />;
  return <div {...(label ? { role: "img", "aria-label": W.drawing } : {})} className={`aspect-[4/5] animate-pulse bg-neutral-200 dark:bg-neutral-800 ${className}`} />;
}

/** Said one after another, with a stop after each that hasn't one of its own. */
export const inTurn = (said: readonly string[]) => said.map((one, i) => (i === said.length - 1 || /[.!?…。！？]["'”’)]*$/.test(one) ? one : `${one}.`)).join(" ");

/** All a slide says, for people who can't see it. */
export const readOut = (slide: CarouselSlide, number: number, of: number, look: SlidePreview | undefined) => inTurn([W.slide(number, of), ...wordsOn({ ...slide, alt: slide.alt || look?.alt })]);
