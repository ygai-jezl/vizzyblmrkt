"use client";

import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import type { ChooseResult } from "./GitHubAccountChooser";

/**
 * "Add repositories to this brand?" (GITHUB_APP_LINK_ENABLED, ADR-0030, addendum of 2026-11-30). Shown on
 * Settings › Connections after an admin who sees a whole install changed its repositories on GitHub and it
 * has some the brand's list doesn't. It names the brand and lists those repositories, and nothing is added
 * until Add is pressed: the card's own POST, with its nonce, writes the list. Not now leaves them held back.
 */

const REFRESH = "/api/admin/integrations/github/refresh";

export const REFRESH_COPY = {
  titleStart: "Add repositories to",
  thisBrand: "this brand",
  note: "Other brands connected to this GitHub account keep their own list.",
  add: "Add to",
  notNow: "Not now",
  loading: "Loading…",
} as const;

/** Why the card asks: how many repositories on the account aren't on this brand's list. */
export function refreshIntro(n: number): string {
  if (n === 1) return "1 repository on this GitHub account isn't on this brand's list yet. The brand reads it only once you add it here.";
  return `${n} repositories on this GitHub account aren't on this brand's list yet. The brand reads them only once you add them here.`;
}

/** The card as the refresh route gave it. */
export interface RefreshCard {
  brand: string | null;
  nonce: string;
  accountLogin: string | null;
  added: Array<{ fullName: string; private: boolean }>;
}

/** What the card shows, without fetching: loading while `card` is null. */
export function RefreshCardView({
  card,
  busy,
  onAdd,
  onNotNow,
}: {
  card: RefreshCard | null;
  busy: boolean;
  onAdd: () => void;
  onNotNow: () => void;
}) {
  const brand = card?.brand || REFRESH_COPY.thisBrand;
  return (
    <div className="space-y-3 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
      <div>
        <div className="text-sm font-medium">
          {REFRESH_COPY.titleStart} <strong>{brand}</strong>?
        </div>
        {card ? <p className="text-xs text-neutral-500">{refreshIntro(card.added.length)}</p> : null}
      </div>
      {!card ? (
        <span className="text-xs text-neutral-400">{REFRESH_COPY.loading}</span>
      ) : (
        <ul className="space-y-1">
          {card.added.map((r) => (
            <li key={r.fullName} className="flex items-center gap-2 text-sm">
              <span className="font-mono text-xs">{r.fullName}</span>
              {r.private ? <Lock size={12} className="text-neutral-400" aria-label="private" /> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-neutral-500">{REFRESH_COPY.note}</p>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={onAdd}
          disabled={!card || busy}
          aria-busy={busy}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900"
        >
          {busy ? "…" : `${REFRESH_COPY.add} ${brand}`}
        </button>
        <button type="button" className="text-xs text-neutral-500 underline" disabled={busy} onClick={onNotNow}>
          {REFRESH_COPY.notNow}
        </button>
      </div>
    </div>
  );
}

export function GitHubRefreshCard({ onDone }: { onDone: (r: ChooseResult | null) => void }) {
  const [card, setCard] = useState<RefreshCard | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch(REFRESH);
        const d = (await r.json().catch(() => ({}))) as Partial<RefreshCard> & { error?: string };
        if (!live) return;
        if (r.ok && typeof d.nonce === "string" && Array.isArray(d.added)) {
          // Someone already added them: nothing to confirm.
          if (!d.added.length) return onDone({ ok: true });
          setCard({ brand: d.brand ?? null, nonce: d.nonce, accountLogin: d.accountLogin ?? null, added: d.added });
        } else {
          onDone({ ok: false, reason: d.error ?? "choice_expired" });
        }
      } catch {
        if (live) onDone({ ok: false, reason: "choice_expired" });
      }
    })();
    return () => {
      live = false;
    };
  }, [onDone]);

  async function add() {
    if (!card) return;
    setBusy(true);
    try {
      const r = await fetch(REFRESH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nonce: card.nonce }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      onDone(r.ok ? { ok: true } : { ok: false, reason: d.error ?? "exception" });
    } catch {
      onDone({ ok: false, reason: "exception" });
    } finally {
      setBusy(false);
    }
  }

  return <RefreshCardView card={card} busy={busy} onAdd={add} onNotNow={() => onDone(null)} />;
}
