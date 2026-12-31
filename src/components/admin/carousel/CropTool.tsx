"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { boxBetween, fitBox, moveBox, pullBox, type Side, type Size } from "@/lib/carousel/boxes";
import { densityOf } from "@/lib/carousel/crop";
import type { Area, Cut } from "@/lib/carousel/types";
import { CROP_WORDS as W, CHECK_WORDS } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { cleaned } from "./greysOf";
import { usePictureSize } from "./pictureSize";

/** The smallest part worth showing, and the smallest ring or cover, in the page's own pixels. */
const LEAST = { cut: 24, box: 6 };
/** Up close, a page is never smaller than this next to its own size, nor than a phone. A long one scrolls instead. */
const READABLE = { scale: 0.6, width: 390 };
/** A finger on the picture moves its boxes, so it can't scroll it too: there, all of the picture has to fit. */
const canScroll = () => typeof matchMedia !== "function" || matchMedia("(pointer: fine)").matches;
/** The window without a dialog's title and buttons. */
const ROOM = "100dvh - 22rem";

interface Held {
  name: string;
  area: Area;
}

interface Props {
  cut: Cut;
  /** What's covered on this picture, on every slide that shows it. */
  covers: readonly Area[];
  /** Somebody is covering names: a drag on the picture draws a cover, and the crop stays as it is. */
  covering: boolean;
  /** There is room for another cover. Those there are can always be moved and taken away. */
  roomToCover: boolean;
  alt: string;
  /** Both change what is there by then. `typing` names a run of arrow keys, so it is one step of Undo. */
  onChange: (make: (cut: Cut) => Cut, typing?: string) => void;
  onCovers: (make: (covers: readonly Area[]) => readonly Area[], typing?: string) => void;
  /** Larger, in a dialog of its own. */
  large?: boolean;
}

/**
 * The whole picture, with the part a slide shows in blue, the ring round one thing in it in amber,
 * and what's covered in grey. Each is a box to drag or to move by its sides, with the arrow keys
 * too. A side that's let go of moves to the nearest gap, so a crop doesn't cut through a word; the
 * arrow keys put it exactly where somebody wants it.
 */
export function CropTool({ cut, covers, covering, roomToCover, alt, onChange, onCovers, large }: Props) {
  const size = usePictureSize(cut.picture);
  const picture = useRef<HTMLImageElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  /** The box in somebody's hand. A last move and letting go can both come before the page is drawn again, so the hand itself says where it is. */
  const inHand = useRef<Held | null>(null);
  /** The same box as it shows, until what they let go of has moved to its gap. */
  const [held, setHeld] = useState<Held | null>(null);
  const hold = (box: Held | null) => {
    inHand.current = box;
    setHeld(box);
  };
  // A long page opens at the part that shows.
  const [opened, from] = [large && !!size, size ? cut.area.y / size.height : 0];
  useEffect(() => {
    if (opened && frame.current && picture.current) frame.current.scrollTop = from * picture.current.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens.
  }, [opened]);
  if (size === null) return <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">{CHECK_WORDS.pictureGone}</p>;

  const src = brandAssetFileUrl(cut.picture);
  const whole = size ?? { width: 1, height: 1 };
  const page = densityOf(whole);
  const now = (name: string, area: Area) => (held?.name === name ? held.area : area);
  const shown = now("cut", cut.area);
  /** Where a pointer is on the picture, in the picture's own pixels, wherever the picture has scrolled to. */
  const spot = ({ clientX, clientY }: PointerEvent): Spot => {
    const { left, top, width } = picture.current!.getBoundingClientRect();
    const zoom = whole.width / Math.max(1, width);
    return { x: (clientX - left) * zoom, y: (clientY - top) * zoom };
  };

  /** Moves a box while it's held, and hands over where it ends up. `clean`: its sides go to the nearest gap, a ring's only outwards. */
  const box = (name: string, saved: Area, into: Size | Area, least: number, done: (area: Area, typing?: string) => void, clean?: "either way" | "outwards"): Omit<BoxProps, "look" | "label"> => ({
    area: now(name, saved),
    whole,
    page,
    spot,
    pull: (sides, dx, dy, from) => {
      const area = sides.length ? pullBox(from, sides, dx, dy, whole, least) : moveBox(from, dx, dy, whole);
      hold({ name, area: "x" in into ? fitBox(area, into) : area });
    },
    letGo: async (sides) => {
      const last = inHand.current;
      if (last?.name !== name) return;
      inHand.current = null;
      const area = clean ? await cleaned(src, whole, last.area, sides, clean === "outwards") : last.area;
      // Unless they have picked something up again meanwhile.
      setHeld((box) => (box === last ? null : box));
      done("x" in into ? fitBox(area, into) : area);
    },
    drop: () => hold(null),
    nudge: (sides, dx, dy) => {
      const area = pullBox(saved, sides, dx, dy, whole, least);
      done("x" in into ? fitBox(area, into) : area, `${cut.picture}.${name}`);
    },
  });
  const setPart = (area: Area, typing?: string) => onChange((cut) => ({ ...cut, area, ...(cut.ring ? { ring: fitBox(cut.ring, area) } : {}) }), typing);
  const setCover = (i: number, area: Area, typing?: string) => onCovers((covers) => covers.map((cover, k) => (k === i ? area : cover)), typing);
  /** As tall as there is room for, or as wide as it takes to read it. */
  const fits = `calc((${ROOM}) * ${whole.width / whole.height})`;
  const wide = !large || !size ? undefined : canScroll() ? `max(${fits}, min(100%, ${Math.round(Math.max(READABLE.width, (size.width / page) * READABLE.scale))}px))` : fits;

  const tool = (
    <div ref={tools} tabIndex={-1} style={{ width: wide }} className={`relative max-w-full select-none outline-none ${large ? "mx-auto" : "inline-block align-top"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- one of the brand's own pictures, from its signed in address. */}
      <img ref={picture} src={src} alt={alt} draggable={false} style={wide ? { aspectRatio: `${whole.width} / ${whole.height}` } : undefined} className={`block max-w-full rounded-md border border-neutral-200 dark:border-neutral-800 ${large ? "w-full" : "max-h-80"}`} />
      {size ? (
        <div className="absolute inset-0">
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
            <span className="absolute shadow-[0_0_0_4000px_rgba(12,14,24,.5)]" style={placeOf(shown, whole)} />
          </div>
          {covering ? null : <Box {...box("cut", cut.area, whole, LEAST.cut * page, setPart, "either way")} look="border-blue-600 text-blue-600" label={W.part} />}
          {cut.ring && !covering ? (
            <Box {...box("ring", fitBox(cut.ring, shown), shown, LEAST.box * page, (ring, typing) => onChange((cut) => ({ ...cut, ring }), typing), "outwards")} look="rounded-sm border-amber-500 text-amber-500" label={W.ring} />
          ) : null}
          {covering && roomToCover ? (
            <Draw
              spot={spot}
              onDrag={(from, to) => hold({ name: "new", area: boxBetween(from, to, whole) })}
              onEnd={(kept) => {
                const last = inHand.current;
                hold(null);
                if (kept && last?.name === "new" && last.area.width >= LEAST.box * page && last.area.height >= LEAST.box * page) onCovers((covers) => [...covers, last.area]);
              }}
            />
          ) : null}
          {held?.name === "new" ? <span aria-hidden className="pointer-events-none absolute bg-[#a9afbb]" style={placeOf(held.area, whole)} /> : null}
          {covers.map((cover, i) =>
            covering ? (
              <Box key={i} {...box(`cover${i}`, cover, whole, LEAST.box * page, (area, typing) => setCover(i, area, typing))} look="border-neutral-900 bg-[#a9afbb] text-neutral-900 dark:border-white" label={W.cover(i + 1)}>
                <button
                  type="button"
                  aria-label={W.uncover(i + 1)}
                  title={W.uncover(i + 1)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    onCovers((covers) => covers.filter((_, k) => k !== i));
                    tools.current?.focus({ preventScroll: true }); // This button goes with its cover.
                  }}
                  className="absolute -right-2.5 -top-6 rounded-full border border-neutral-300 bg-white p-0.5 text-neutral-900 hover:bg-neutral-100"
                >
                  <X size={12} />
                </button>
              </Box>
            ) : (
              <span key={i} aria-hidden className="pointer-events-none absolute bg-[#a9afbb]" style={placeOf(cover, whole)} />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
  if (!large) return tool;
  return (
    <div ref={frame} className="max-h-[calc(100dvh-19rem)] overflow-auto px-3 pb-3 pt-7">
      {tool}
    </div>
  );
}

/** Somewhere on the picture, in its own pixels. */
interface Spot {
  x: number;
  y: number;
}

const placeOf = ({ x, y, width, height }: Area, whole: Size) => ({
  left: `${(x / whole.width) * 100}%`,
  top: `${(y / whole.height) * 100}%`,
  width: `${(width / whole.width) * 100}%`,
  height: `${(height / whole.height) * 100}%`,
});

interface BoxProps {
  area: Area;
  whole: Size;
  /** The picture's pixels in one of the page's, which is how far an arrow key goes. */
  page: number;
  look: string;
  label: string;
  spot: (e: PointerEvent) => Spot;
  /** Held and moved, in the picture's pixels from where it was. No sides: all of it. */
  pull: (sides: readonly Side[], dx: number, dy: number, from: Area) => void;
  letGo: (sides: readonly Side[]) => void;
  drop: () => void;
  /** An arrow key, in the picture's pixels. */
  nudge: (sides: readonly Side[], dx: number, dy: number) => void;
  children?: ReactNode;
}

const GRIPS: readonly { sides: readonly Side[]; at: string }[] = [
  { sides: ["top"], at: "left-1/2 top-0 cursor-ns-resize" },
  { sides: ["bottom"], at: "left-1/2 top-full cursor-ns-resize" },
  { sides: ["left"], at: "left-0 top-1/2 cursor-ew-resize" },
  { sides: ["right"], at: "left-full top-1/2 cursor-ew-resize" },
  { sides: ["top", "left"], at: "left-0 top-0 cursor-nwse-resize" },
  { sides: ["top", "right"], at: "left-full top-0 cursor-nesw-resize" },
  { sides: ["bottom", "left"], at: "left-0 top-full cursor-nesw-resize" },
  { sides: ["bottom", "right"], at: "left-full top-full cursor-nwse-resize" },
];
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** A box to drag, with a grip on each side and corner. The sides take the arrow keys, and Shift makes them go further. */
function Box({ area, whole, page, look, label, spot, pull, letGo, drop, nudge, children }: BoxProps) {
  const from = useRef<(Spot & { area: Area }) | null>(null);
  // A grip sits on the box, so whatever it takes must not reach the box too.
  const hold = (sides: readonly Side[]) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      from.current = { ...spot(e), area };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      if (!from.current) return;
      const [start, now] = [from.current, spot(e)];
      pull(sides, now.x - start.x, now.y - start.y, start.area);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      if (!from.current) return;
      from.current = null;
      letGo(sides);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      from.current = null;
      drop();
    },
  });
  const line = { left: area.x, right: area.x + area.width, top: area.y, bottom: area.y + area.height };
  return (
    <div className={`absolute cursor-move touch-none border-2 ${look}`} style={placeOf(area, whole)} {...hold([])}>
      {GRIPS.map(({ sides, at }) => {
        const [side, corner] = sides as [Side, Side?];
        const across = side === "left" || side === "right";
        return (
          <span
            key={sides.join()}
            className={`absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 touch-none rounded-sm border-2 border-current bg-white before:absolute before:-inset-2 before:content-[''] ${at}`}
            {...hold(sides)}
            {...(corner
              ? { "aria-hidden": true }
              : {
                  role: "slider",
                  tabIndex: 0,
                  "aria-label": `${label}: ${W.sides[side]}`,
                  "aria-orientation": across ? ("horizontal" as const) : ("vertical" as const),
                  "aria-valuemin": 0,
                  "aria-valuemax": Math.round((across ? whole.width : whole.height) / page),
                  "aria-valuenow": Math.round(line[side] / page),
                  onKeyDown: (e: KeyboardEvent) => {
                    const way = ARROWS[e.key];
                    if (!way || (across ? !way[0] : !way[1])) return;
                    e.preventDefault();
                    const far = page * (e.shiftKey ? 10 : 1);
                    nudge(sides, way[0] * far, way[1] * far);
                  },
                })}
          />
        );
      })}
      {children}
    </div>
  );
}

/** The whole picture as somewhere to draw a box. */
function Draw({ onDrag, onEnd, spot }: { onDrag: (from: Spot, to: Spot) => void; onEnd: (kept: boolean) => void; spot: (e: PointerEvent) => Spot }) {
  const from = useRef<Spot | null>(null);
  const end = (kept: boolean) => {
    if (!from.current) return;
    from.current = null;
    onEnd(kept);
  };
  return (
    <div
      className="absolute inset-0 cursor-crosshair touch-none"
      onPointerDown={(e) => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = spot(e);
      }}
      onPointerMove={(e) => from.current && onDrag(from.current, spot(e))}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
    />
  );
}
