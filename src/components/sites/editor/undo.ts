/**
 * The editor's undo (SITES_EDITOR_ENABLED): this session's edits to the draft, newest last. Typing
 * in one field joins the step before it while the person keeps typing, so Undo takes back a burst
 * of typing, not one letter. A choice (a look, show or hide, a quote added) is always its own step.
 * Pure: the editor holds the history in state.
 */

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** The field the last step typed in, while typing can still join it. */
  joinKey: string | null;
  /** When that step was last added to, in ms. */
  joinAt: number;
}

/** The most steps Undo keeps. */
export const UNDO_LIMIT = 100;

/** Typing in the same field within this long joins the step before. */
export const JOIN_MS = 1_000;

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], joinKey: null, joinAt: 0 };
}

/**
 * A change to the draft. With `joinKey` (typing in that field) it joins the step before when that
 * step typed in the same field less than JOIN_MS ago; without, it is a step of its own.
 */
export function recordChange<T>(h: History<T>, next: T, at: number, joinKey: string | null = null): History<T> {
  if (Object.is(next, h.present)) return h;
  if (joinKey !== null && h.joinKey === joinKey && at - h.joinAt < JOIN_MS && h.past.length > 0) {
    return { past: h.past, present: next, future: [], joinKey, joinAt: at };
  }
  const past = [...h.past, h.present].slice(-UNDO_LIMIT);
  return { past, present: next, future: [], joinKey, joinAt: at };
}

export function canUndo<T>(h: History<T>): boolean {
  return h.past.length > 0;
}

export function canRedo<T>(h: History<T>): boolean {
  return h.future.length > 0;
}

/** Take back the last step. */
export function undo<T>(h: History<T>): History<T> {
  if (!canUndo(h)) return h;
  const present = h.past[h.past.length - 1] as T;
  return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future], joinKey: null, joinAt: 0 };
}

/** Put back the last step Undo took back. */
export function redo<T>(h: History<T>): History<T> {
  if (!canRedo(h)) return h;
  const present = h.future[0] as T;
  return { past: [...h.past, h.present].slice(-UNDO_LIMIT), present, future: h.future.slice(1), joinKey: null, joinAt: 0 };
}

/** Whether a key press is Undo (Ctrl or Cmd Z) or Redo (with Shift, or Ctrl Y), else null. */
export function undoKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | null {
  if (e.altKey || !(e.metaKey || e.ctrlKey)) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y" && e.ctrlKey && !e.metaKey) return "redo";
  return null;
}

/**
 * A draft that arrived from the server, such as Vizzy's change (VIZZY_SITES_ENABLED): shown as a
 * step of its own, so Undo brings back the words from before it. The same draft again changes
 * nothing, and Redo's steps go, as for any change.
 */
export function adoptFromServer<T>(h: History<T>, next: T, at: number, same: (a: T, b: T) => boolean): History<T> {
  if (same(h.present, next)) return h;
  return recordChange(h, next, at, null);
}
