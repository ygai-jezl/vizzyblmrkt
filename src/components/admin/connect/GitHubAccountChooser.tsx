"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "@/components/site/BrandIcons";

/**
 * "Which GitHub account?" (GITHUB_APP_LINK_ENABLED, ADR-0030). Shown on Settings › Connections in
 * the connect popup after GitHub confirms who is connecting: the accounts where the YouGrow app is
 * already installed and the person can see every repository, each with Use this. The list comes
 * from the link route, which reads it from an httpOnly cookie, never from the address. Nothing is
 * linked without a click, and the card names the brand it links to.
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

export const CHOOSER_COPY = {
  title: "Which GitHub account?",
  intro: "The YouGrow app is already installed on these. Pick one to connect to",
  introEnd: ", or install it on another account.",
  thisBrand: "this brand",
  use: "Use this",
  another: "Install on another account",
  cancel: "Cancel",
  loading: "Loading…",
} as const;

export function GitHubAccountChooser({ onDone }: { onDone: (r: ChooseResult | null) => void }) {
  const [card, setCard] = useState<{ brand: string | null; nonce: string; choices: AccountChoice[]; partial: number } | null>(null);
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

  const brand = card?.brand || CHOOSER_COPY.thisBrand;
  return (
    <div className="space-y-3 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
      <div>
        <div className="text-sm font-medium">{CHOOSER_COPY.title}</div>
        <p className="text-xs text-neutral-500">
          {CHOOSER_COPY.intro} <strong className="text-neutral-800 dark:text-neutral-200">{brand}</strong>
          {CHOOSER_COPY.introEnd}
        </p>
      </div>
      {!card ? (
        <span className="text-xs text-neutral-400">{CHOOSER_COPY.loading}</span>
      ) : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {card.choices.map((c) => {
            const name = c.accountLogin ?? `Installation ${c.installationId}`;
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
                  onClick={() => use(c.installationId)}
                  disabled={busy !== null}
                  aria-label={`Use ${name} for ${brand}`}
                  className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900"
                >
                  {busy === c.installationId ? "…" : CHOOSER_COPY.use}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {card && card.partial > 0 ? <p className="text-xs text-neutral-500">{partialLine(card.partial)}</p> : null}
      <div className="flex items-center gap-4 text-xs">
        {/* A full page hop in this popup: start redirects on to GitHub's install page, so no client route. */}
        <button
          type="button"
          className="text-violet-600 underline dark:text-violet-400"
          disabled={busy !== null}
          onClick={() => window.location.assign(INSTALL_ANOTHER)}
        >
          {CHOOSER_COPY.another}
        </button>
        <button type="button" className="text-neutral-500 underline" onClick={() => onDone(null)}>
          {CHOOSER_COPY.cancel}
        </button>
      </div>
    </div>
  );
}
