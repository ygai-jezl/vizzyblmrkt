import { useEffect, useRef } from "react";
import { caretToEnd } from "@/components/sites/editor/EditableText";

/** What the keyboard can go on from, beside the fields: its id on the page. */
export const AT = { words: "release-words", checks: "release-checks", write: "release-write", approve: "release-approve", takeBack: "release-take-back", look: "release-look", add: "release-add", contact: "release-contact", contactSave: "release-contact-save", contactIs: "release-contact-is" } as const;

/** A place on the screen, as a mouse says it. */
interface Point {
  clientX: number;
  clientY: number;
}

/** Puts the caret where that click on the nearest line of these words would have. False when the browser can't say where that is. */
function caretNear(field: HTMLElement, { clientX: x, clientY: y }: Point): boolean {
  const beyond = (at: number, from: number, to: number) => Math.max(from - at, 0, at - to);
  const within = (at: number, from: number, to: number) => Math.min(Math.max(at, from + 1), to - 1);
  const [line] = [...field.getClientRects()].filter((r) => r.width).sort((a, b) => beyond(y, a.top, a.bottom) - beyond(y, b.top, b.bottom) || beyond(x, a.left, a.right) - beyond(x, b.left, b.right));
  if (!line) return false;
  const on = [within(x, line.left, line.right), within(y, line.top, line.bottom)] as const;
  const at = document.caretPositionFromPoint?.(...on);
  const range = at ? null : document.caretRangeFromPoint?.(...on);
  const [node, offset] = at ? [at.offsetNode, at.offset] : [range?.startContainer, range?.startOffset];
  if (!node || !field.contains(node)) return false;
  getSelection()?.collapse(node, offset);
  return true;
}

/** Puts the keyboard in a field or on a button. In a field the caret goes after what is in it already, or where somebody clicked beside the words. */
export function goTo(id: string, click?: Point): void {
  const to = document.getElementById(id);
  to?.focus({ preventScroll: Boolean(click) });
  if (to?.matches("[role=textbox]") && !(click && caretNear(to, click))) caretToEnd(to);
}

/** For what is gone once it is pressed: the second click of a double one would land on what has come in its place. */
export const once = (press: () => void) => (e: { detail: number }): void => {
  if (e.detail < 2) press();
};

/**
 * Where the keyboard goes on from once a press has changed the page, as what was pressed can be off
 * or gone by then: to the first of the ids given that can have it. `busy`: what was pressed is still
 * going on, so it isn't time yet. Somebody who has gone on elsewhere meanwhile stays there.
 */
export function useGoOn(busy = false): (...ids: string[]) => void {
  const next = useRef<{ ids: string[]; from: Element | null } | null>(null);
  useEffect(() => {
    if (busy || !next.current) return;
    const { ids, from } = next.current;
    next.current = null;
    const at = document.activeElement;
    if (at !== from && at !== document.body) return;
    const to = ids.find((id) => document.getElementById(id)?.matches(":not(:disabled)"));
    if (to) goTo(to);
  });
  return (...ids) => void (next.current = { ids, from: document.activeElement });
}
