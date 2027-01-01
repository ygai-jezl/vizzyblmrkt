import { leaves } from "@/components/admin/carousel/saver";
import { SHOW_WORDS as W } from "@/lib/productScreens/words";

/** Whether to leave pictures that are only in this tab. Asks first when there are any. */
export const mayLeave = (waiting: number): boolean => !waiting || window.confirm(W.leave(waiting));

/** The How to drawer opens these itself, beside the page. */
const opensBeside = (e: MouseEvent) => (e.target as Element).closest('aside[aria-label="How to"] a')?.matches('[href^="/help"], [href^="/developers"]') ?? false;

/**
 * Asks before somebody leaves this many pictures, by closing the tab or by a link to another page of
 * YouGrow, which the browser doesn't ask about. Answers with a way to stop asking.
 */
export function askBeforeLeaving(waiting: number): () => void {
  let agreed = false;
  const unload = (e: BeforeUnloadEvent) => {
    if (!agreed) e.preventDefault();
  };
  const follow = (e: MouseEvent) => {
    if (!leaves(e, location.href) || opensBeside(e)) return;
    agreed = mayLeave(waiting);
    if (agreed) return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("beforeunload", unload);
  document.addEventListener("click", follow, true);
  return () => {
    window.removeEventListener("beforeunload", unload);
    document.removeEventListener("click", follow, true);
  };
}
