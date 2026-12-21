"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { zoomIn, zoomOut, zoomPercent, ZOOM_STEPS, type CanvasZoom } from "@/components/sites/editor/canvasFrame";
import { canvasLine, SITE_CANVAS_WORDS as W } from "@/lib/sites/words";

/** A quiet button on a canvas's bars. */
export const QUIET_BUTTON =
  "inline-flex items-center gap-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

/** The stage's width as it changes, so Fit zooms the page to it: 0 until it is measured. */
export function usePaneWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver((entries) => setWidth(Math.floor(entries[0]?.contentRect.width ?? 0)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return { ref, width };
}

/** Zoom out, the zoom in percent, zoom in and Fit, under a canvas's page. */
export function ZoomGroup({ zoom, at, onZoom }: { zoom: CanvasZoom; at: number; onZoom: (zoom: CanvasZoom) => void }) {
  return (
    <div role="group" aria-label={W.zoom} className="inline-flex items-center gap-1">
      <button type="button" className={QUIET_BUTTON} aria-label={W.zoomOut} onClick={() => onZoom(zoomOut(at))} disabled={at <= ZOOM_STEPS[0]} data-yge-zoom="out">
        <Minus size={14} aria-hidden="true" />
      </button>
      <span className="w-12 text-center tabular-nums" data-yge-zoom-at="">
        {canvasLine(W.zoomAt, { n: zoomPercent(at) })}
      </span>
      <button type="button" className={QUIET_BUTTON} aria-label={W.zoomIn} onClick={() => onZoom(zoomIn(at))} disabled={at >= ZOOM_STEPS[ZOOM_STEPS.length - 1]!} data-yge-zoom="in">
        <Plus size={14} aria-hidden="true" />
      </button>
      <button type="button" className={QUIET_BUTTON} aria-pressed={zoom === "fit"} onClick={() => onZoom("fit")} data-yge-zoom="fit">
        {W.fit}
      </button>
    </div>
  );
}
