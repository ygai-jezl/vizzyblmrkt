"use client";

import { useEffect, useRef, useState } from "react";

/** A card's ⋯ menu, which closes on a click elsewhere or on Escape. Escape gives the keyboard back to the button that opened it: the first in `ref`. */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, toggle: () => setOpen((o) => !o), close: () => setOpen(false), ref };
}

/** The look of the menu and of one choice in it. */
export const MENU = "absolute right-0 z-10 mt-1 min-w-[12rem] rounded-md border border-neutral-200 bg-white p-1 text-sm shadow-md dark:border-neutral-800 dark:bg-neutral-950";
export const MENU_ITEM = "block w-full rounded px-2 py-1.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-900";
