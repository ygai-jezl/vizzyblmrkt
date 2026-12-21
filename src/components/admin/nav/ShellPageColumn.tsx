"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useShell } from "./ShellProvider";
import { panelCanShow } from "./vizzyPanelSize";

const COLUMN = "flex min-w-0 flex-1 flex-col";

/**
 * The admin header and page, beside the sidebar. While Vizzy is open in full screen
 * (VIZZY_PANEL_SIZES_ENABLED) it is hidden but stays mounted, so nothing typed or selected on the
 * page is lost. The panel measures its room from this column. Outside the shell, or with the
 * switch off, it is the plain column it always was.
 */
export function ShellPageColumn({ children }: { children: ReactNode }) {
  const shell = useShell();
  const pathname = usePathname() ?? "/admin";
  if (!shell?.vizzySizes) return <div className={COLUMN}>{children}</div>;
  const full = shell.vizzyOpen && panelCanShow(pathname) && shell.vizzySize.mode === "full";
  return (
    <div data-yg-page-column="" className={full ? `${COLUMN} hidden` : COLUMN}>
      {children}
    </div>
  );
}
