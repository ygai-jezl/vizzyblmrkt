"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LIST_WORDS } from "@/lib/lists/words";
import { decideSuggestion, errorWords } from "./listsApi";

/**
 * Review, a move in a list Vizzy suggested (LISTS_VIZZY_ENABLED), for admins: Dismiss beside Open
 * their page, as Review's other Dismiss buttons are. It sends the decision their page's Dismiss
 * sends (/api/admin/lists/suggestions/[id]), so nobody moves, then shows Review without it.
 */
export function DismissMoveButton({ id, rev }: { id: string; rev: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function dismiss() {
    setBusy(true);
    setError(null);
    const r = await decideSuggestion(id, "dismiss", rev);
    setBusy(false);
    if (!r.ok) return setError(errorWords(r.data));
    router.refresh();
  }

  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => void dismiss()}
        className="rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50"
      >
        {busy ? LIST_WORDS.dismissing : LIST_WORDS.dismiss}
      </button>
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}
