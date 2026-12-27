"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/admin/connect/api";
import type { JourneyEmailRef } from "@/lib/lifecycle/turnedDown";
import { TURNED_DOWN_WORDS as W } from "@/lib/lifecycle/turnedDownWords";

/**
 * Review: Not now on a journey email whose AI lines keep being turned down
 * (LIFECYCLE_PICKS_LEARNING_ENABLED), admins only. The email keeps its AI line; the card stays away
 * a while, and the list is shown again without it.
 */
export function TurnedDownNotNow({ email }: { email: JourneyEmailRef }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await api("/api/admin/approvals/turned-down", { method: "DELETE", body: JSON.stringify(email) });
          setBusy(false);
          if (!r.ok) return setError(W.notNowFailed);
          router.refresh();
        }}
        className="rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50"
      >
        {busy ? "Saving…" : W.notNow}
      </button>
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}
