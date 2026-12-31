import type { SlideFont } from "./draw/fonts";
import type { Mark, Slide } from "./draw/paint";
import { wordShapes } from "./draw/wordShapes";
import type { Tone } from "./look";

/**
 * A slide as the editor draws it while somebody writes: the very marks the server paints, with the
 * words already shapes and each picture named instead of sent. So what they see is what they get,
 * in a few thousandths of a second, and only the file they download is painted.
 */
export interface SlideView extends Omit<Slide, "marks"> {
  marks: ViewMark[];
}

type Painted<K extends Mark["kind"]> = Extract<Mark, { kind: K }>;
export type ViewMark =
  | Painted<"glow" | "box" | "ring" | "bar">
  | (Omit<Painted<"picture">, "image"> & { image: ViewImage })
  | { kind: "words"; shapes: { color: string; d: string }[] };

/** One of the brand's pictures by its id, or its logo as it looks on one ground. With its whole size, to find the part that shows. */
export type ViewImage = ({ picture: string } | { logo: Tone }) & { width: number; height: number };

/** `images` says what each of the slide's pictures is. */
export function viewOf(slide: Slide, fonts: Record<string, SlideFont>, images: ReadonlyMap<Uint8Array, ViewImage>): SlideView {
  const shapesOf = wordShapes(fonts);
  return {
    ...slide,
    marks: slide.marks.map((mark): ViewMark => {
      if (mark.kind === "words") return { kind: "words", shapes: shapesOf(mark) };
      return mark.kind === "picture" ? { ...mark, image: images.get(mark.image)! } : mark;
    }),
  };
}
