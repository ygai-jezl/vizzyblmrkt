"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";

/**
 * An idea's header and tabs around its tab pages. The page canvas (SITES_CANVAS_ENABLED) takes the
 * whole main pane, so on it they step aside and only the canvas is drawn.
 */
export function LaunchChrome({ chrome, children }: { chrome: ReactNode; children: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  if (segment === "canvas") return <>{children}</>;
  return (
    <div className="space-y-6">
      {chrome}
      <div>{children}</div>
    </div>
  );
}
