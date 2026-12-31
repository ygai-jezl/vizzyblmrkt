"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { Modal } from "@/components/admin/email/Modal";

/** The app's dialog, which takes the keyboard while it's open and gives it back when it closes. */
export function Dialog({ children, ...props }: Omit<ComponentProps<typeof Modal>, "open">) {
  return (
    // A box of its own, so the space between the things round it doesn't push it down the window.
    <div className="contents">
      <Modal open {...props}>
        <TakeKeyboard />
        {children}
      </Modal>
    </div>
  );
}

function TakeKeyboard() {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    here.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return <span ref={here} tabIndex={-1} />;
}
