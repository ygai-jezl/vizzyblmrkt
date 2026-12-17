/**
 * Words put in Vizzy's message box for the person to finish ("Change the plan: "), never sent. A
 * chat card asks; each message box on the screen hears it, puts the words in and takes the focus.
 * A window event, so a card needs no handle on the box it sits beside. Client only.
 */

export const PREFILL_EVENT = "vizzy:prefill";

/** Put words in the message box, for the person to finish and send. */
export function prefillChat(text: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string>(PREFILL_EVENT, { detail: text }));
}

/** Hear the words a card puts in the box; returns the unsubscribe. */
export function onPrefill(listener: (text: string) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handle = (e: Event) => {
    const text = (e as CustomEvent<unknown>).detail;
    if (typeof text === "string") listener(text.slice(0, 500));
  };
  window.addEventListener(PREFILL_EVENT, handle);
  return () => window.removeEventListener(PREFILL_EVENT, handle);
}
