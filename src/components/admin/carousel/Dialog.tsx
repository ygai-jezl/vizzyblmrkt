"use client";

import { useEffect, useRef, type ComponentProps, type KeyboardEvent } from "react";
import { Modal } from "@/components/admin/email/Modal";

const FIELDS = ["a[href]", "button", "input", "select", "textarea", "[tabindex='0']"].map((field) => `[role="dialog"] ${field}:not(:disabled)`).join();

/** The app's dialog, which keeps the keyboard while it's open and gives it back when it closes. */
export function Dialog({ children, ...props }: Omit<ComponentProps<typeof Modal>, "open">) {
  return (
    // A box of its own, so the space between the things round it doesn't push it down the window.
    <div className="contents" onKeyDown={keepInside}>
      <Modal open {...props}>
        {/* Another title is another step, and what had the keyboard went with the last one. */}
        <TakeKeyboard key={props.title} />
        {children}
      </Modal>
    </div>
  );
}

/** Tab goes round inside it. */
function keepInside(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Tab") return;
  const fields = [...e.currentTarget.querySelectorAll<HTMLElement>(FIELDS)].filter((field) => field.getClientRects().length);
  const [first, last] = [fields[0], fields[fields.length - 1]];
  const at = document.activeElement as HTMLElement | null;
  if (!first || (e.shiftKey ? at !== first && fields.includes(at!) : at !== last)) return;
  e.preventDefault();
  (e.shiftKey ? last : first)!.focus();
}

function TakeKeyboard() {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    // The button that opened it may be gone by the time it closes.
    const home = before?.closest<HTMLElement>("[data-home]");
    here.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
      else home?.focus();
    };
  }, []);
  return <span ref={here} tabIndex={-1} />;
}
