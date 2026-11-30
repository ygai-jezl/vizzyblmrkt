"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "@/components/site/BrandIcons";

/**
 * "Which GitHub account?" (GITHUB_APP_LINK_ENABLED, ADR-0030). Shown on Settings › Connections in
 * the connect popup after GitHub confirms who is connecting: the accounts where the YouGrow app is
 * already installed and the person can see every repository, each with Use this. The list comes
 * from the link route, which reads it from an httpOnly cookie, never from the address. Nothing is
 * linked without a click, and the card names the brand it links to. When every install is one the
 * person sees only part of, the card says so and still offers Install on another account.
 */

export interface AccountChoice {
  installationId: number;
  accountLogin: string | null;
  accountType: "User" | "Organization" | null;
  repositorySelection: string | null;
}

export type ChooseResult = { ok: true } | { ok: false; reason: string };

const LINK = "/api/admin/integrations/github/link";
/** Install on another account: the install page, with a new state and nonce from start. */
export const INSTALL_ANOTHER = "/api/admin/integrations/github/start?install=1";

/** "Organisation · All repositories", in the card's words. */
export function choiceLine(c: Pick<AccountChoice, "accountType" | "repositorySelection">): string {
  const kind = c.accountType === "Organization" ? "Organisation" : c.accountType === "User" ? "Personal" : "GitHub account";
  const repos = c.repositorySelection === "all" ? "All repositories" : "Selected repositories";
  return `${kind} · ${repos}`;
}

/** Why an account the person expected may be missing: installs they see only part of aren't listed. */
export function partialLine(n: number): string {
  if (n === 1) return "1 more install isn't listed because you can see only some of its repositories. Ask whoever manages it on GitHub.";
  return `${n} more installs aren't listed because you can see only some of their repositories. Ask whoever manages them on GitHub.`;
}

/** When none can be listed: every install the person reaches is one they see only part of. */
export function partialOnlyLine(n: number): string {
  if (n === 1) return "You can see only some of the repositories on the one install you can reach. Ask whoever manages it on GitHub, or install the app on another account.";
  return `You can see only some of the repositories on each of the ${n} installs you can reach. Ask whoever manages them on GitHub, or install the app on another account.`;
}

export const CHOOSER_COPY = {
  title: "Which GitHub account?",
  intro: "The YouGrow app is already installed on these. Pick one to connect to",
  introEnd: ", or install it on another account.",
  introNone: "None of the YouGrow app's installs can be connected to",
  introNoneEnd: " yet.",
  thisBrand: "this brand",
  use: "Use this",
  another: "Install on another account",
  cancel: "Cancel",
  loading: "Loading…",
} as const;

/** The card as the link route gave it. */
export interface ChooserCard {
  brand: string | null;
  nonce: string;
  choices: AccountChoice[];
  partial: number;
}

/**
 * What the card shows, without fetching: loading while `card` is null. Use this keeps its visible
 * words at the start of its name ("Use this: fernhill-web for Fernhill Plants"), so a person who
 * says "Use this" to voice control reaches it.
 */
export function AccountChooserCard({
  card,
  busy,
  onUse,
  onAnother,
  onCancel,
}: {
  card: ChooserCard | null;
  busy: number | null;
  onUse: (installationId: number) => void;
  onAnother: () => void;
  onCancel: () => void;
}) {
  const brand = card?.brand || CHOOSER_COPY.thisBrand;
  const none = Boolean(card && card.choices.length === 0);
  return (
    <div className="space-y-3 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
      <div>
        <div className="text-sm font-medium">{CHOOSER_COPY.title}</div>
        <p className="text-xs text-neutral-500">
          {none ? CHOOSER_COPY.introNone : CHOOSER_COPY.intro} <strong className="text-neutral-800 dark:text-neutral-200">{brand}</strong>
          {none ? CHOOSER_COPY.introNoneEnd : CHOOSER_COPY.introEnd}
        </p>
      </div>
      {!card ? (
        <span className="text-xs text-neutral-400">{CHOOSER_COPY.loading}</span>
      ) : none ? null : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {card.choices.map((c) => {
            const name = c.accountLogin ?? `Installation ${c.installationId}`;
            const saving = busy === c.installationId;
            return (
              <li key={c.installationId} className="flex items-center justify-between gap-3 py-2">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
                  >
                    <BrandMark id="github" size={14} />
                  </span>
                  <div>
                    <div className="text-sm">{name}</div>
                    <div className="text-xs text-neutral-500">{choiceLine(c)}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onUse(c.installationId)}
                  disabled={busy !== null}
                  aria-label={`${CHOOSER_COPY.use}: ${name} for ${brand}`}
                  aria-busy={saving}
                  className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900"
                >
                  {saving ? "…" : CHOOSER_COPY.use}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {card && card.partial > 0 ? (
        <p className="text-xs text-neutral-500">{none ? partialOnlyLine(card.partial) : partialLine(card.partial)}</p>
      ) : null}
      <div className="flex items-center gap-4 text-xs">
        <button type="button" className="text-violet-600 underline dark:text-violet-400" disabled={busy !== null} onClick={onAnother}>
          {CHOOSER_COPY.another}
        </button>
        <button type="button" className="text-neutral-500 underline" onClick={onCancel}>
          {CHOOSER_COPY.cancel}
        </button>
      </div>
    </div>
  );
}

export function GitHubAccountChooser({ onDone }: { onDone: (r: ChooseResult | null) => void }) {
  const [card, setCard] = useState<ChooserCard | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch(LINK);
        const d = (await r.json().catch(() => ({}))) as {
          brand?: string | null;
          nonce?: string;
          choices?: AccountChoice[];
          partial?: number;
          error?: string;
        };
        if (!live) return;
        if (r.ok && typeof d.nonce === "string" && Array.isArray(d.choices)) {
          const partial = typeof d.partial === "number" && d.partial > 0 ? d.partial : 0;
          setCard({ brand: d.brand ?? null, nonce: d.nonce, choices: d.choices, partial });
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

  async function use(installationId: number) {
    if (!card) return;
    setBusy(installationId);
    try {
      const r = await fetch(LINK, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ installationId, nonce: card.nonce }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      onDone(r.ok ? { ok: true } : { ok: false, reason: d.error ?? "exception" });
    } catch {
      onDone({ ok: false, reason: "exception" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <AccountChooserCard
      card={card}
      busy={busy}
      onUse={use}
      // A full page hop in this popup: start redirects on to GitHub's install page, so no client route.
      onAnother={() => window.location.assign(INSTALL_ANOTHER)}
      onCancel={() => onDone(null)}
    />
  );
}
