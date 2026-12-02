"use client";

import { KeyRound } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import type { KeyRow } from "@/lib/work/keys/screen";
import { KEYS_PAGE_COPY } from "@/lib/work/keys/screenWords";

/**
 * A list of Work keys on the keys page (K's Work slice, plan section 9, screens 1e, 1f and 1i):
 * each key's name, app and access, whose it is in someone else's list, how many coding sessions it
 * recorded, when it was last used and by which tool, and when it expires or why it stopped, with
 * Revoke for the people who may.
 */

const TONE = {
  neutral: "text-neutral-500 dark:text-neutral-400",
  amber: "font-medium text-amber-700 dark:text-amber-300",
  red: "font-medium text-red-700 dark:text-red-400",
} as const;

const upperFirst = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function KeyList({ rows, empty, onRevoke }: { rows: KeyRow[]; empty: string; onRevoke: (row: KeyRow) => void }) {
  if (!rows.length) return <p className="text-sm text-neutral-500 dark:text-neutral-400">{empty}</p>;
  return (
    <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {rows.map((k) => {
        const gone = k.kind === "revoked" || k.kind === "expired";
        return (
          <li key={k.id} className={`flex flex-wrap items-start justify-between gap-3 px-4 py-3 ${gone ? "opacity-70" : ""}`}>
            <div className="flex min-w-0 items-start gap-3">
              <KeyRound size={16} aria-hidden className="mt-0.5 shrink-0 text-neutral-400" />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">
                  {k.title} <span className="font-mono text-xs font-normal text-neutral-400">…{k.hint}</span>
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {k.meta}
                  {k.sessions ? ` · ${k.sessions}` : null}
                  {k.transcripts ? ` · ${k.transcripts}` : null}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {gone ? null : (
                    <>
                      {upperFirst(k.used)}
                      {k.tool ? (
                        <>
                          {" "}
                          (<code className="font-mono">{k.tool}</code>)
                        </>
                      ) : null}
                      {" · "}
                    </>
                  )}
                  <span className={TONE[k.tone]}>{gone ? upperFirst(k.state) : k.state}</span>
                </p>
              </div>
            </div>
            {k.canRevoke ? (
              <Button tone="danger" onClick={() => onRevoke(k)} aria-label={`${KEYS_PAGE_COPY.revoke} ${k.name}`}>
                {KEYS_PAGE_COPY.revoke}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
