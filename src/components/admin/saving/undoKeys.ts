import { useEffect, useRef, type RefObject } from "react";
import { undoKey } from "@/components/sites/editor/undo";

/**
 * Ctrl or Cmd Z is an editor's own, before a field's, as the editor takes back any change made in
 * it. A dialog keeps its fields' own, and so does anything marked `data-own-undo`: a field that is
 * no part of what the editor saves.
 */
export function useUndoKeys(root: RefObject<HTMLElement | null>, step: (kind: "undo" | "redo") => void): void {
  const now = useRef(step);
  now.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = undoKey(e);
      const here = root.current;
      if (!kind || !here || here.querySelector('[role="dialog"]')) return;
      if (e.target instanceof Node && e.target !== document.body && !here.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest("[data-own-undo]")) return;
      e.preventDefault();
      now.current(kind);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [root]);
}
