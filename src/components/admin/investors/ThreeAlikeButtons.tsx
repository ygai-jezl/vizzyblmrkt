"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { THREE_ALIKE_WORDS as W, saidMessage } from "@/lib/raise/said/words";

/**
 * Review, Your deck (RAISE_REASONS_ENABLED), for admins: Make the next version with the fix Vizzy
 * would make (a draft version, opened after), or Not now. Either takes the card out of Review.
 */
export function ThreeAlikeButtons({ id, rev, next }: { id: string; rev: number; next: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"make" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(op: "make" | "dismiss") {
    setBusy(op);
    setError(null);
    try {
      const res = await fetch(`/api/admin/raise/said/three-alike/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, rev }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string; href?: string };
      setBusy(null);
      if (!res.ok) return setError(saidMessage(data.error, "card"));
      if (op === "make" && data.href) router.push(data.href);
      else router.refresh();
    } catch {
      setBusy(null);
      setError(saidMessage(undefined, "card"));
    }
  }

  const button = "rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50";
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className="flex flex-wrap justify-end gap-1">
        <button type="button" disabled={!!busy} onClick={() => void decide("make")} className={button}>
          {W.make(next)}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void decide("dismiss")} className={button}>
          {W.notNow}
        </button>
      </span>
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}
