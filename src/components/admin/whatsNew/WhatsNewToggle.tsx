"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/components/admin/connect/api";
import { Toggle } from "@/components/admin/connect/ui";
import { whatsNewOf, type WhatsNewSettings } from "@/lib/types/whatsNew";
import { whatsNewError, WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";

/**
 * The one What's new switch for a product (Work task 39): on its Settings tab and on the newsletter
 * screens, always the product's own setting, saved at once through the product's PATCH route.
 * `shared` says it's the product's setting wherever it isn't on the product's own page.
 */
export function WhatsNewToggle({
  connectionId,
  productName,
  setting,
  canEdit,
  shared = false,
  onSaved,
}: {
  connectionId: string;
  productName: string;
  setting: WhatsNewSettings | null;
  canEdit: boolean;
  shared?: boolean;
  onSaved?: (next: WhatsNewSettings | null) => void;
}) {
  const [on, setOn] = useState(setting?.enabled === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noRepo = on && !(setting?.repos.length ?? 0);

  async function change(next: boolean) {
    setBusy(true);
    setError(null);
    const r = await api<{ connection?: { whatsNew?: unknown } }>(`/api/admin/connections/${connectionId}`, {
      method: "PATCH",
      body: JSON.stringify({ whatsNew: { enabled: next } }),
    });
    setBusy(false);
    if (!r.ok) return setError(whatsNewError(r.data));
    setOn(next);
    onSaved?.(whatsNewOf(r.data.connection ?? null) ?? (setting ? { ...setting, enabled: next } : null));
  }

  return (
    <div className="space-y-1">
      <Toggle checked={on} onChange={(v) => void change(v)} label={W.toggle} disabled={!canEdit || busy} />
      {shared ? <p className="text-xs text-neutral-500">{W.shared(productName)}</p> : null}
      {noRepo && shared ? (
        <p className="text-xs text-neutral-500">
          <Link className="underline" href={`/admin/products/${connectionId}?tab=settings#whats-new`}>
            {W.noRepo}
          </Link>
        </p>
      ) : null}
      {error ? <p className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
