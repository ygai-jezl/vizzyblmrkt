"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/admin/connect/ui";
import type { TranscriptsRow } from "@/lib/work/sessions/page";
import { TRANSCRIPT_COPY } from "@/lib/work/sessions/transcriptWords";
import { workCall, workErrorText } from "../api";

/**
 * Keep full transcripts of coding sessions (K's Work slice, plan screen 10): the organisation's
 * owners turn it on or off for everyone; everyone else reads where it stands. It starts off,
 * because transcripts hold secrets and personal details. Saved through PUT /api/admin/work/transcripts.
 */
export function TranscriptsSetting({ row }: { row: TranscriptsRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = async (on: boolean) => {
    setBusy(true);
    setError(null);
    const r = await workCall("/transcripts", "PUT", { on });
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(workErrorText(r.data));
  };
  return (
    <section aria-labelledby="keys-transcripts" className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-lg border border-neutral-200 px-4 py-3.5 text-sm dark:border-neutral-800">
      <div className="min-w-0 flex-1 space-y-1">
        <h2 id="keys-transcripts" className="text-sm font-semibold">
          {row.title}
        </h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{row.line}</p>
        {error ? (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </div>
      {row.canChange ? (
        <Button tone={row.on ? "secondary" : "primary"} disabled={busy} aria-pressed={row.on} onClick={() => void turn(!row.on)}>
          {busy ? TRANSCRIPT_COPY.saving : row.on ? TRANSCRIPT_COPY.turnOff : TRANSCRIPT_COPY.turnOn}
        </Button>
      ) : (
        <span className="text-sm font-medium">{row.on ? "On" : "Off"}</span>
      )}
    </section>
  );
}
