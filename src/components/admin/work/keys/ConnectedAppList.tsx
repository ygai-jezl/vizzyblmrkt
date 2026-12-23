"use client";

import { PlugZap } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import Link from "next/link";
import type { AppRow, SignInAddress } from "@/lib/work/keys/screen";
import { CONNECTED_APPS_COPY } from "@/lib/work/keys/screenWords";

/**
 * Apps connected by signing in, on the keys page (website builder 9, MCP_SIGN_IN_ENABLED): each
 * app's name in quotes, the address of its page in plain text or Unverified when it named itself, what it opens and
 * its access, when it was connected and last used, with Disconnect for the people who may. Keys
 * stay in their own list: a connected app has no key to show.
 */
export function ConnectedAppList({ rows, empty, onDisconnect, addresses = [] }: { rows: AppRow[]; empty: string; onDisconnect: (row: AppRow) => void; addresses?: readonly SignInAddress[] }) {
  if (!rows.length && addresses.length) return <NoAppsYet addresses={addresses} />;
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
                {a.address ? null : (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{CONNECTED_APPS_COPY.unverified}</span>
                )}
              </p>
              {a.address ? <p className="break-all font-mono text-xs text-neutral-500 dark:text-neutral-400">{a.address}</p> : null}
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

/** The person's own empty list while apps may sign in: the addresses to add, and how to. */
function NoAppsYet({ addresses }: { addresses: readonly SignInAddress[] }) {
  return (
    <div className="space-y-2 rounded-lg border border-dashed border-neutral-300 px-4 py-3 text-sm dark:border-neutral-700">
      <p className="text-neutral-600 dark:text-neutral-400">{CONNECTED_APPS_COPY.noneAdd}</p>
      <ul className="space-y-1">
        {addresses.map((a) => (
          <li key={a.label} className="flex flex-wrap items-center gap-2">
            <strong>{a.label}</strong>
            <code className="select-all break-all rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs dark:bg-neutral-900">{a.url}</code>
          </li>
        ))}
      </ul>
      <p>
        <Link href={CONNECTED_APPS_COPY.howToPath} className="underline">
          {CONNECTED_APPS_COPY.howTo}
        </Link>
      </p>
    </div>
  );
}
