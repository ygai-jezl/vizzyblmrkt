import { DESKTOP_WIDTH, PHONE_WIDTH, TABLET_WIDTH, type Device } from "./DeviceToggle";

/** The zoom steps Zoom out and Zoom in move between on the page canvas. */
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2] as const;

/** Room left either side of the page, so Fit never draws it edge to edge. */
export const CANVAS_GUTTER = 24;

/** Fit, or a zoom someone chose. */
export type CanvasZoom = "fit" | number;

/**
 * How the canvas draws the page in a pane this wide (SITES_CANVAS_ENABLED). A phone is laid out 390
 * wide and a tablet 768; a desktop as wide as a desktop window (DESKTOP_WIDTH), or the pane when it
 * is wider. Fit zooms it to the pane, never above full size and never below the first step; a
 * chosen zoom is drawn as chosen. Before the pane is measured, a desktop takes DESKTOP_WIDTH and Fit
 * is full size. Pure.
 */
export function canvasFrame(device: Device, pane: number, zoom: CanvasZoom): { width: number; zoom: number } {
  const room = pane > 0 ? pane - 2 * CANVAS_GUTTER : 0;
  const width = device === "phone" ? PHONE_WIDTH : device === "tablet" ? TABLET_WIDTH : Math.max(DESKTOP_WIDTH, Math.floor(room));
  if (zoom !== "fit") return { width, zoom };
  if (!(room > 0)) return { width, zoom: 1 };
  return { width, zoom: Math.min(1, Math.max(ZOOM_STEPS[0], room / width)) };
}

/** The next step up from the zoom drawn now, or the last step. */
export function zoomIn(now: number): number {
  return ZOOM_STEPS.find((z) => z > now + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]!;
}

/** The next step down from the zoom drawn now, or the first step. */
export function zoomOut(now: number): number {
  return [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001) ?? ZOOM_STEPS[0];
}

/** The zoom as a whole percent: 0.67 is 67. */
export function zoomPercent(zoom: number): number {
  return Math.round(zoom * 100);
}

/**
 * The selected block's name, bar and ask box drawn at full size whatever the page's zoom, so asking
 * Vizzy stays readable on a page zoomed out to fit: each is zoomed back by the inverse. Nothing at
 * full size. Pure.
 */
export function canvasBarCss(zoom: number): string {
  if (!(zoom > 0) || zoom === 1) return "";
  const back = Math.round((1 / zoom) * 10000) / 10000;
  return `[data-yge-canvas-page] .yge-block-name,[data-yge-canvas-page] .yge-bar,[data-yge-canvas-page] .yge-ask{zoom:${back}}`;
}
