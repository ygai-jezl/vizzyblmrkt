"use client";

import { BadgeCheck, PlugZap } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import type { AppRow } from "@/lib/work/keys/screen";
import { CONNECTED_APPS_COPY } from "@/lib/work/keys/screenWords";

/**
 * Apps connected by signing in, on the keys page (website builder 9, MCP_SIGN_IN_ENABLED): each
 * app's name, the site that vouches for it or Unverified when it named itself, what it opens and
 * its access, when it was connected and last used, with Disconnect for the people who may. Keys
 * stay in their own list: a connected app has no key to show.
 */
export function ConnectedAppList({ rows, empty, onDisconnect }: { rows: AppRow[]; empty: string; onDisconnect: (row: AppRow) => void }) {
  if (!rows.length) return <p className="text-sm text-neutral-500 dark:text-neutral-400">{empty}</p>;
  return (
    <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {rows.map((a) => (
        <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-start gap-3">
            <PlugZap size={16} aria-hidden className="mt-0.5 shrink-0 text-neutral-400" />
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {a.title}
                {a.verified ? (
                  <span className="inline-flex items-center gap-1 text-xs font-normal text-green-700 dark:text-green-400">
                    <BadgeCheck size={12} aria-hidden />
                    {a.verified}
                  </span>
                ) : (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{CONNECTED_APPS_COPY.unverified}</span>
                )}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {a.local ? `${CONNECTED_APPS_COPY.local} · ` : null}
                {a.meta}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {a.used}
                {a.stopped ? <span className="font-medium text-red-700 dark:text-red-400"> · {a.stopped}</span> : null}
              </p>
            </div>
          </div>
          {a.canDisconnect ? (
            <Button tone="danger" onClick={() => onDisconnect(a)} aria-label={`${CONNECTED_APPS_COPY.disconnect} ${a.title}`}>
              {CONNECTED_APPS_COPY.disconnect}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
