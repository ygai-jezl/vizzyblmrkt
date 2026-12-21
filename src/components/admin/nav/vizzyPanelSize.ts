/**
 * The Ask Vizzy panel's sizes (VIZZY_PANEL_SIZES_ENABLED, Work task 38): the side panel at the
 * width a person drags it to, split screen (the page and Vizzy half each) or full screen (Vizzy
 * takes the space beside the sidebar). The rules are pure. readSize and saveSize keep the width and
 * split screen on this browser; full screen is kept as split screen, so ⌘J never opens Vizzy over
 * the page someone is on.
 */

export type VizzyMode = "side" | "split" | "full";

export interface VizzySize {
  mode: VizzyMode;
  /** The side panel's width in px, kept while in split screen or full screen for the way back. */
  width: number;
}

/** Today's panel. */
export const PANEL_WIDTH = 380;
/** The narrowest side panel. */
export const PANEL_MIN = 320;
/** The page beside a side panel keeps at least this much. */
export const PAGE_MIN = 400;
/** Dragged this far past the widest side panel, letting go gives full screen. */
export const FULL_PAST = 80;
/** One arrow key press on the edge. */
export const KEY_STEP = 32;
/** Windows narrower than this go straight to full screen from Split screen: half is too narrow. */
export const NARROW_WINDOW = 1024;
/** Where this browser keeps the size. */
export const SIZE_KEY = "yg-vizzy-panel";
/** No stored width is believed past this. */
const WIDTH_CEILING = 4000;

export const DEFAULT_SIZE: VizzySize = { mode: "side", width: PANEL_WIDTH };

/**
 * Where the panel can show at all: never on Home, where Vizzy is the page itself, nor on the
 * welcome's full screen pages, where ⌘J would open it out of sight.
 */
export function panelCanShow(pathname: string): boolean {
  return pathname !== "/admin" && !pathname.startsWith("/admin/welcome");
}

const known = (room: number) => Number.isFinite(room) && room > 0;

/** The widest side panel in `room`, the space beside the sidebar: the page keeps PAGE_MIN. */
export function widest(room: number): number {
  return known(room) ? Math.max(PANEL_MIN, Math.floor(room) - PAGE_MIN) : WIDTH_CEILING;
}

/** A side panel width kept in range. An unknown room (not measured yet) only keeps the minimum. */
export function clampWidth(want: number, room: number): number {
  const w = Number.isFinite(want) ? Math.round(want) : PANEL_WIDTH;
  return Math.min(widest(room), Math.max(PANEL_MIN, w));
}

/** While dragging: letting go here gives full screen. */
export function pastFull(want: number, room: number): boolean {
  return known(room) && Number.isFinite(want) && want > widest(room) + FULL_PAST;
}

/** Letting go of the edge: full screen once dragged past the widest side panel, else the side panel at that width. */
export function dragEnd(want: number, room: number, kept: number): VizzySize {
  if (pastFull(want, room)) return { mode: "full", width: kept };
  return { mode: "side", width: clampWidth(want, room) };
}

/** A key on the edge: Arrow Left widens (the edge is on the left), Arrow Right narrows, Home and End go to the limits. Null for any other key. */
export function nudge(width: number, key: string, room: number): number | null {
  if (key === "ArrowLeft") return clampWidth(width + KEY_STEP, room);
  if (key === "ArrowRight") return clampWidth(width - KEY_STEP, room);
  if (key === "Home") return PANEL_MIN;
  if (key === "End") return clampWidth(widest(room), room);
  return null;
}

/** What Split screen gives in a window this wide: full screen on a narrow one. */
export function splitFor(windowWidth: number): VizzyMode {
  return known(windowWidth) && windowWidth < NARROW_WINDOW ? "full" : "split";
}

/** Double click or Enter on the edge: split screen, or back to the side panel from it. */
export function toggledFrom(mode: VizzyMode, windowWidth: number): VizzyMode {
  return mode === "split" ? "side" : splitFor(windowWidth);
}

/** Going to another page from full screen gives split screen, so that page is in view. */
export function afterPageChange(mode: VizzyMode): VizzyMode {
  return mode === "full" ? "split" : mode;
}

/** A stored size, or today's panel when there is none or it can't be read. Full screen is never read back. */
export function parseSize(raw: string | null | undefined): VizzySize {
  if (!raw) return DEFAULT_SIZE;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_SIZE;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return DEFAULT_SIZE;
  const { mode, width } = v as Record<string, unknown>;
  const fine = typeof width === "number" && Number.isFinite(width) && width >= PANEL_MIN && width <= WIDTH_CEILING;
  return { mode: mode === "split" ? "split" : "side", width: fine ? Math.round(width) : PANEL_WIDTH };
}

/** What is stored: the mode (full screen as split screen) and the width, nothing else. */
export function storedSize(size: VizzySize): string {
  return JSON.stringify({ mode: size.mode === "side" ? "side" : "split", width: clampWidth(size.width, 0) });
}

type Store = Pick<Storage, "getItem" | "setItem">;

function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** This browser's size, or today's panel. Storage that is off or throws gives today's panel. */
export function readSize(store: Store | null = browserStore()): VizzySize {
  try {
    return parseSize(store?.getItem(SIZE_KEY));
  } catch {
    return DEFAULT_SIZE;
  }
}

/** Keep the size on this browser. Storage that is off, full or throws is left alone. */
export function saveSize(size: VizzySize, store: Store | null = browserStore()): void {
  try {
    store?.setItem(SIZE_KEY, storedSize(size));
  } catch {
    // Nothing to keep it in: the panel still works, it just opens at today's size next time.
  }
}
