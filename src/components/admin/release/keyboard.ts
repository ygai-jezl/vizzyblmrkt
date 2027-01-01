import { useEffect, useRef } from "react";
import { caretToEnd } from "@/components/sites/editor/EditableText";

/** What the keyboard can go on from, beside the fields: its id on the page. */
export const AT = { words: "release-words", checks: "release-checks", write: "release-write", approve: "release-approve", takeBack: "release-take-back", look: "release-look", add: "release-add", contact: "release-contact", contactSave: "release-contact-save" } as const;

/** Puts the keyboard in a field, after what is in it already, or on a button. */
export function goTo(id: string): void {
  const to = document.getElementById(id);
  to?.focus();
  if (to?.matches("[role=textbox]")) caretToEnd(to);
}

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
