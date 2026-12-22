"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { afterPageChange, DEFAULT_SIZE, readSize, saveSize, type VizzySize } from "./vizzyPanelSize";

/**
 * The Ask Vizzy panel's size, held by the shell (VIZZY_PANEL_SIZES_ENABLED, Work task 38). This
 * browser's size is read after the first paint, where the panel is always closed, so nothing jumps.
 * Going to another page from full screen gives split screen, so that page is in view. Off, it
 * stays today's panel and never reads or writes storage.
 */
export function useVizzySize(enabled: boolean, pathname: string): [VizzySize, (next: VizzySize) => void] {
  const [size, setSize] = useState<VizzySize>(DEFAULT_SIZE);

  useEffect(() => {
    if (enabled) setSize(readSize());
  }, [enabled]);

  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    setSize((s) => (s.mode === "full" ? { ...s, mode: afterPageChange(s.mode) } : s));
  }, [pathname]);

  const set = useCallback(
    (next: VizzySize) => {
      setSize(next);
      if (enabled) saveSize(next);
    },
    [enabled],
  );
  return [size, set];
}
