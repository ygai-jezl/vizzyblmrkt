"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isTabActive, tabsFor, type WorkspaceTab } from "./programmeTabs";

/** Sub-tab strip for a programme, the Content OS macro-pillars. Mirrors LaunchTabs. */
export function WorkspaceTabs({ workspaceId, newsletter = false }: { workspaceId: string; newsletter?: boolean }) {
  const pathname = usePathname();
  const tabs = tabsFor(workspaceId, { phase3: isNavV2Phase3Enabled(), newsletter });
  const isActive = (t: WorkspaceTab) => isTabActive(t, pathname);
  const firstAside = tabs.findIndex((t) => t.aside);

  return (
    <div className="flex flex-wrap gap-2 text-sm">
      {tabs.map((t, i) => {
        const active = isActive(t);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={`${i === firstAside ? "sm:ml-auto " : ""}rounded-md border px-3 py-1 ${
              active
                ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
