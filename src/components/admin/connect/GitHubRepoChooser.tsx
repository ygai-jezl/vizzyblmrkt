"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { suggestRepos } from "@/lib/integrations/suggestRepos";
import { ExternalLink, Github, Lock, ShieldCheck } from "lucide-react";
import { useDeveloperDocs } from "@/components/developers/DocsAvailability";
import { Banner, Button } from "./ui";

/**
 * The easiest path to "which code should we read?": connect GitHub through the
 * read-only YouGrow app right here, then tick repositories from exactly the list
 * the customer granted on GitHub — no URLs to type. Adding or removing repos is
 * one link to GitHub's own page; this list refreshes when they come back.
 *
 * With GITHUB_APP_LINK_ENABLED on, the list is the repositories the brand may read (ADR-0030,
 * addendum of 2026-11-30), and a line says how many on the install are held back and why, with
 * Connect again for admins. A connection linked before lists were kept asks to be connected again.
 */

interface Installation {
  mode: "app" | "oauth";
  connected?: boolean;
  legacy?: boolean;
  accountLogin?: string | null;
  manageUrl?: string;
  repos?: Array<{ fullName: string; url: string; defaultBranch: string | null; private: boolean }>;
  truncated?: boolean;
  /** Repositories on the install this brand may not read: added since it was linked, or past 500. */
  heldBack?: number;
  /** The install had more than 500 repositories when it was linked. */
  capped?: boolean;
  /** Linked before YouGrow kept its list: an admin connects again. */
  relink?: boolean;
  error?: string;
}

/** The words for repositories held back, here and on Settings › Connections. */
export const HELD_BACK_COPY = {
  why: "Repositories added after it was connected wait until an admin who can see all of its repositories connects again.",
  cap: "YouGrow reads at most 500 repositories from one GitHub account.",
  relink: "Connect GitHub again so YouGrow keeps a list of the repositories this brand may read.",
  relinkChooser: "Until then none are listed here.",
  again: "Connect again",
  askAdmin: "Ask an admin to connect it again.",
  /** Back from changing the install on GitHub, with a card to confirm what was added. */
  updatedConfirm: "Your GitHub repositories were updated. To let this brand read the ones you added, confirm below.",
  /** Back from changing the install on GitHub, when the list wasn't refreshed. */
  updatedHeld:
    "Your GitHub repositories were updated. Any you added are held back until an admin who can see every repository on that GitHub account connects again.",
} as const;

/** "3 repositories on this GitHub account are held back." */
export function heldBackLine(n: number, capped = false): string {
  const count = n === 1 ? "1 repository on this GitHub account is held back." : `${n} repositories on this GitHub account are held back.`;
  return [count, HELD_BACK_COPY.why, capped ? HELD_BACK_COPY.cap : ""].filter(Boolean).join(" ");
}

function openConnect() {
  window.open("/api/admin/integrations/github/start", "git-oauth", "width=1000,height=860");
}

export function GitHubRepoChooser({
  selected,
  onChange,
  max,
  canEdit,
  productName,
  previousUrls,
}: {
  selected: string[];
  onChange: (urls: string[]) => void;
  max: number;
  canEdit: boolean;
  /** Used to pre-tick the repo that matches the product. */
  productName: string;
  /** Repos this product was analysed from last time — pre-ticked first. null while loading. */
  previousUrls: string[] | null;
}) {
  const [info, setInfo] = useState<Installation | null>(null);
  const suggested = useRef(false);
  const docs = useDeveloperDocs();

  // Pre-tick once, when the repo list first arrives and nothing is ticked yet.
  useEffect(() => {
    if (suggested.current || previousUrls === null || !info?.repos?.length || selected.length > 0) return;
    suggested.current = true;
    const pick = suggestRepos(info.repos, productName, previousUrls, max);
    if (pick.length) onChange(pick);
  }, [info, selected.length, productName, previousUrls, max, onChange]);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/integrations/github/installation");
      if (r.ok) setInfo((await r.json()) as Installation);
    } catch {
      /* keep what we have */
    }
  }, []);

  useEffect(() => {
    void load();
    // Coming back from GitHub (install, or add/remove repos) refreshes the list.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  if (!info || info.mode !== "app") return null;

  if (!info.connected) {
    return (
      <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <div className="font-medium">Connect GitHub, read-only</div>
            <p className="text-neutral-500">
              Install the YouGrow app on the repositories you choose. It can only read code; it can&apos;t change anything.
            </p>
          </div>
          {canEdit ? (
            <Button tone="primary" onClick={openConnect}>
              <Github size={14} /> Connect GitHub
            </Button>
          ) : null}
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          In a GitHub organisation that isn&apos;t yours? GitHub will offer to <strong>request</strong> it from your org&apos;s owners. Once they
          approve, come back and pick your repos.
          {docs ? (
            <>
              {" "}
              <a className="underline" href="/developers/connect-your-code" target="_blank" rel="noreferrer">How connecting works</a>
            </>
          ) : null}
        </p>
      </div>
    );
  }

  if (info.relink) {
    return (
      <Banner tone="info">
        {HELD_BACK_COPY.relink} {HELD_BACK_COPY.relinkChooser}{" "}
        {canEdit ? (
          <button type="button" className="underline" onClick={openConnect}>
            {HELD_BACK_COPY.again}
          </button>
        ) : (
          HELD_BACK_COPY.askAdmin
        )}
      </Banner>
    );
  }

  if (info.legacy) {
    return (
      <Banner tone="info">
        Your GitHub connection uses an older app that can also <strong>write</strong> to your repositories. Switch to the read-only YouGrow app.
        It only takes a minute.{" "}
        {canEdit ? (
          <button type="button" className="underline" onClick={openConnect}>
            Switch to read-only
          </button>
        ) : null}
      </Banner>
    );
  }

  const repos = info.repos ?? [];
  const heldBack = info.heldBack ?? 0;
  const heldNote =
    heldBack > 0 ? (
      <p className="text-xs text-neutral-500">
        {heldBackLine(heldBack, info.capped)}{" "}
        {canEdit ? (
          <button type="button" className="underline" onClick={openConnect}>
            {HELD_BACK_COPY.again}
          </button>
        ) : (
          HELD_BACK_COPY.askAdmin
        )}
      </p>
    ) : null;
  const toggle = (url: string) =>
    onChange(selected.includes(url) ? selected.filter((u) => u !== url) : selected.length < max ? [...selected, url] : selected);

  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-green-700 dark:text-green-400">
          <ShieldCheck size={14} /> GitHub connected, read-only{info.accountLogin ? `, as ${info.accountLogin}` : ""}
        </span>
        {info.manageUrl ? (
          <a className="inline-flex items-center gap-1 text-xs text-neutral-500 underline" href={info.manageUrl} target="_blank" rel="noreferrer">
            Add or remove repositories on GitHub <ExternalLink size={12} />
          </a>
        ) : null}
      </div>
      {info.error === "installation_unavailable" ? (
        <Banner tone="err">
          We can&apos;t reach the YouGrow app on GitHub. It may have been uninstalled.{" "}
          {canEdit ? (
            <button type="button" className="underline" onClick={openConnect}>
              Connect again
            </button>
          ) : null}
        </Banner>
      ) : repos.length === 0 ? (
        heldNote ?? <p className="text-sm text-neutral-500">The app can&apos;t see any repositories yet. Add some on GitHub, then come back here.</p>
      ) : (
        <>
          <p className="text-xs text-neutral-500">
            Choose up to {max}, for example your web app and your backend.{selected.length ? " We've ticked the likely one. Change it if needed." : ""}
          </p>
          <ul className="grid gap-1 sm:grid-cols-2">
            {repos.map((r) => (
              <li key={r.url}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={!canEdit || (!selected.includes(r.url) && selected.length >= max)}
                    checked={selected.includes(r.url)}
                    onChange={() => toggle(r.url)}
                  />
                  <span className="font-mono text-xs">{r.fullName}</span>
                  {r.private ? <Lock size={12} className="text-neutral-400" aria-label="private" /> : null}
                </label>
              </li>
            ))}
          </ul>
          {info.truncated ? <p className="text-xs text-neutral-500">Showing the first 500 repositories.</p> : null}
          {heldNote}
        </>
      )}
    </div>
  );
}
