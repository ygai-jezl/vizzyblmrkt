"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Columns2, Maximize2, Minimize2, PanelRight } from "lucide-react";
import { VIZZY_PANEL_WORDS as W } from "@/lib/nav/vizzyPanelWords";
import { clampWidth, dragEnd, nudge, PANEL_MIN, pastFull, splitFor, toggledFrom, widest, type VizzyMode, type VizzySize } from "./vizzyPanelSize";

/**
 * The Ask Vizzy panel's edge and size buttons (VIZZY_PANEL_SIZES_ENABLED, Work task 38): drag the
 * edge or use its keys for the side panel's width, double click it or press Split screen for split
 * screen, then Full screen. The rules are in vizzyPanelSize.ts.
 */

/** On the server there is nothing to measure, and useLayoutEffect would only warn. */
const useMeasureEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A drag starts once the pointer has moved this far, so a click or a double click is never a drag. */
const DRAG_START = 3;

/**
 * The space beside the sidebar: from the page column's left to the window's right edge; 0 until
 * it can be measured. Measured from the window, not the panel, so a panel too wide for the window
 * (a width kept from a bigger screen) can't measure itself.
 */
export function roomBeside(): number {
  const column = document.querySelector<HTMLElement>("[data-yg-page-column]");
  if (!column || column.classList.contains("hidden")) return 0;
  return Math.max(0, Math.round(document.documentElement.clientWidth - column.getBoundingClientRect().left));
}

/**
 * That room, measured before the panel is first painted and again when the window or the page
 * column changes size (the sidebar folding, say). 0 while not `active`.
 */
export function usePanelRoom(active: boolean): number {
  const [room, setRoom] = useState(0);
  useMeasureEffect(() => {
    if (!active) return;
    const measure = () => setRoom(roomBeside());
    measure();
    window.addEventListener("resize", measure);
    const column = document.querySelector("[data-yg-page-column]");
    const seen = column && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (column) seen?.observe(column);
    return () => {
      window.removeEventListener("resize", measure);
      seen?.disconnect();
    };
  }, [active]);
  return active ? room : 0;
}

const windowWidth = () => (typeof window === "undefined" ? 0 : window.innerWidth);

/**
 * The panel's left edge. A drag starts once the pointer moves, so a click or a double click
 * changes nothing by itself. While dragging, the width goes straight onto the panel, not through
 * state, so a long conversation isn't drawn again on every move; letting go keeps it (or gives
 * full screen past the widest side panel), Escape puts it back.
 */
export function PanelEdge({ panelRef, size, room, onSize }: { panelRef: RefObject<HTMLElement>; size: VizzySize; room: number; onSize: (next: VizzySize) => void }) {
  const [drag, setDrag] = useState<{ pointerId: number; right: number; startX: number } | null>(null);
  const [past, setPast] = useState(false);
  const want = useRef(0);
  const moved = useRef(false);
  const width = clampWidth(size.width, room);

  // Taken away mid drag (full screen from elsewhere): leave no width of the drag's on the panel.
  useEffect(() => {
    const panel = panelRef.current;
    return () => {
      if (!moved.current || !panel) return;
      panel.style.width = "";
      panel.style.flex = "";
    };
  }, [panelRef]);

  function start(e: ReactPointerEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (e.button !== 0 || !panel) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const rect = panel.getBoundingClientRect();
    want.current = rect.width;
    moved.current = false;
    setDrag({ pointerId: e.pointerId, right: rect.right, startX: e.clientX });
  }

  useEffect(() => {
    if (!drag) return;
    const panel = panelRef.current;
    const body = document.body.style;
    const before = { cursor: body.cursor, userSelect: body.userSelect };
    body.cursor = "col-resize";
    body.userSelect = "none";
    const restore = () => {
      moved.current = false;
      if (panel) {
        panel.style.width = "";
        panel.style.flex = "";
      }
    };
    const mine = (e: PointerEvent) => e.pointerId === drag.pointerId;
    const follow = (e: PointerEvent) => {
      if (!mine(e) || !panel) return;
      if (!moved.current && Math.abs(e.clientX - drag.startX) < DRAG_START) return;
      moved.current = true;
      want.current = drag.right - e.clientX;
      panel.style.flex = "none";
      panel.style.width = `${clampWidth(want.current, room)}px`;
      setPast(pastFull(want.current, room));
    };
    const end = (keep: boolean) => (e: PointerEvent) => {
      if (!mine(e)) return;
      const dragged = moved.current;
      restore();
      setDrag(null);
      setPast(false);
      if (keep && dragged) onSize(dragEnd(want.current, room, size.width));
    };
    const up = end(true);
    const cancel = end(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      restore();
      setDrag(null);
      setPast(false);
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      body.cursor = before.cursor;
      body.userSelect = before.userSelect;
    };
  }, [drag, panelRef, room, size.width, onSize]);

  const toggle = () => onSize({ ...size, mode: toggledFrom(size.mode, windowWidth()) });

  function onKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      toggle();
      return;
    }
    const from = size.mode === "side" ? width : (panelRef.current?.getBoundingClientRect().width ?? width);
    const next = nudge(from, e.key, room);
    if (next === null) return;
    e.preventDefault();
    onSize({ mode: "side", width: next });
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={W.edge}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={room > 0 ? widest(room) : undefined}
      aria-valuenow={size.mode === "side" ? width : room > 0 ? Math.round(room / 2) : undefined}
      title={W.edgeHint}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={toggle}
      onKeyDown={onKey}
      data-yg-vizzy-edge=""
      data-dragging={drag ? "" : undefined}
      className="group absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none"
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-[3px] w-0.5 ${drag ? "bg-shell-accent" : "bg-transparent group-hover:bg-shell-accent group-focus-visible:bg-shell-accent"}`}
      />
      {past ? (
        <span role="status" className="absolute right-full top-1/2 mr-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-shell-line bg-shell-card px-2.5 py-1.5 text-xs text-shell-ink shadow-md" data-yg-vizzy-let-go="">
          {W.letGo}
        </span>
      ) : null}
    </div>
  );
}

const ICON = "grid h-7 w-7 shrink-0 place-items-center rounded-md text-shell-muted hover:bg-shell-hover hover:text-shell-ink";
const STRONG = "flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-shell-line bg-shell-card px-2.5 text-xs font-medium text-shell-ink hover:bg-shell-hover";
const QUIET = "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs text-shell-muted hover:bg-shell-hover hover:text-shell-ink";

/** Split screen in the side panel; Full screen and Side panel in split screen; Exit full screen in full screen. */
export function SizeButtons({ size, onSize }: { size: VizzySize; onSize: (next: VizzySize) => void }) {
  const to = (mode: VizzyMode) => () => onSize({ ...size, mode });
  if (size.mode === "side") {
    return (
      <button type="button" onClick={() => onSize({ ...size, mode: splitFor(windowWidth()) })} aria-label={W.split} title={W.split} data-yg-vizzy-size="split" className={ICON}>
        <Columns2 size={16} aria-hidden />
      </button>
    );
  }
  if (size.mode === "split") {
    return (
      <>
        <button type="button" onClick={to("full")} data-yg-vizzy-size="full" className={STRONG}>
          <Maximize2 size={14} aria-hidden />
          {W.full}
        </button>
        <button type="button" onClick={to("side")} data-yg-vizzy-size="side" className={QUIET}>
          <PanelRight size={14} aria-hidden />
          {W.side}
        </button>
      </>
    );
  }
  return (
    <button type="button" onClick={to("split")} data-yg-vizzy-size="exit" className={STRONG}>
      <Minimize2 size={14} aria-hidden />
      {W.exitFull}
    </button>
  );
}
