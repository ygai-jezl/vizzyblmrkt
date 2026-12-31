"use client";

import { useState } from "react";
import { SaveError } from "@/components/admin/settings/LearningSettingCard";
import { LINK_TAGS_WORDS as W } from "@/lib/linkTags/words";

/**
 * Tag the links in what I send (LINK_TAGS_ENABLED), on Insights › Overview where people were asked
 * to tag links by hand. Off until an admin ticks it; members read it. `on` is null when the brand's
 * record couldn't be read: it says so, because an empty box would say the links aren't tagged.
 */
export function LinkTagsTick({ on: initial, isAdmin }: { on: boolean | null; isAdmin: boolean }) {
  const [on, setOn] = useState(initial === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/insights/link-tags", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on: next }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) setOn(next);
    else setError(res?.status === 403 ? W.member : W.failed);
  }

  if (initial === null) return <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{W.unread}</p>;
  return (
    <div className="mt-2 space-y-1 text-sm">
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={on} disabled={!isAdmin || busy} onChange={(e) => void toggle(e.target.checked)} className="mt-1" />
        <span>
          <span className="block font-medium">{W.toggle}</span>
          <span className="block text-neutral-600 dark:text-neutral-400">{W.what}</span>
        </span>
      </label>
      {!isAdmin ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.member}</p> : null}
      <SaveError error={error} />
    </div>
  );
}
