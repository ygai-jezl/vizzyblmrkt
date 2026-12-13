"use client";

import { useEffect, type ReactNode } from "react";

/**
 * Minimal overlay modal (the repo has no dialog primitive). Closes on Escape and
 * backdrop click. `wide` is used by the broadcast composer (two-column layout).
 * `bounded` keeps the panel within the window as a column: the title stays put and
 * the children fill the rest, so a dialog can scroll one part of itself and keep
 * its buttons in view (Insert a number).
 */

/** The window's height less the overlay's padding (p-4, top and bottom) and the panel's mt-10. */
const BOUNDED = "flex max-h-[calc(100dvh-4.5rem)] flex-col";
export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  bounded,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  bounded?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={`mt-10 w-full rounded-lg border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-800 dark:bg-neutral-950 ${
          wide ? "max-w-5xl" : "max-w-lg"
        }${bounded ? ` ${BOUNDED}` : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="mb-4 flex shrink-0 items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-900"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        {bounded ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : children}
      </div>
    </div>
  );
}
