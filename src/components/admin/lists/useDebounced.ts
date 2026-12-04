"use client";

import { useEffect, useState } from "react";

/** How long a Find box waits after the last key before it searches, as People's search box does. */
export const FIND_WAIT_MS = 300;

/** `value`, once it has stayed the same for `ms`: a Find box searches as you type, not on every key. */
export function useDebounced<T>(value: T, ms = FIND_WAIT_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
