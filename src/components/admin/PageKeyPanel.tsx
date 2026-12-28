"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { Banner, Button, Section } from "./connect/ui";
import { ideaWord } from "@/lib/nav/terms";
import { useWords } from "./nav/WordsProvider";
import { PANEL_WORDS, pageSnippet, panelWords } from "@/lib/sites/words";
import { YourPages } from "./YourPages";
import { PageAddresses } from "./PageAddresses";

/**
 * Put it on any page, on a launch's Page & widget tab (SITES_COMPONENTS_ENABLED and
 * SITES_PAGE_KEYS_ENABLED, read on the server): the launch's page key, the snippet to paste, the
 * verified domains it works on, and how to try it on your own computer. Admins make or replace the
 * key; everyone on the team can copy the snippet. Never shown for a link only list. With
 * SITES_PAGES_ENABLED (`pages`), Your pages lists the pages that carry the launch's waitlist. With
 * SITES_TAG_VERIFY_ENABLED (`tagAddresses`), Page addresses adds addresses proven by a tag, its help
 * naming the app builders' own hosts (`addressHosts`).
 */

interface KeyView {
  keyId: string;
  createdAt: string;
  replacedAt: string | null;
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; key: KeyView | null; origins: string[]; scriptUrl: string };

export function PageKeyPanel({ campaignId, canEdit, domains, pages = false, tagAddresses = false, addressHosts }: { campaignId: string; canEdit: boolean; domains: { label: string; href: string }; pages?: boolean; tagAddresses?: boolean; addressHosts?: readonly string[] }) {
  const api = `/api/admin/campaigns/${encodeURIComponent(campaignId)}/page-key`;
  const w = ideaWord(useWords().ideas);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    const res = await fetch(api, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setLoad({ state: "error" });
    const body = (await res.json()) as { key: KeyView | null; origins: string[]; scriptUrl: string };
    setLoad({ state: "ready", ...body });
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  async function post(url: string) {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(url, { method: "POST" });
      if (!res.ok) {
        setProblem(PANEL_WORDS.failed);
        return;
      }
      setConfirmReplace(false);
      await refresh();
    } catch {
      setProblem(PANEL_WORDS.failed);
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the snippet stays selectable */
    }
  }

  if (load.state === "loading") return <p className="text-sm text-neutral-500">Loading…</p>;
  if (load.state === "error") return <Banner tone="err">{PANEL_WORDS.loadError}</Banner>;

  const { key, origins, scriptUrl } = load;
  const snippet = key ? pageSnippet(scriptUrl, key.keyId) : null;
  const names = { one: w.one, place: domains.label };

  return (
    <div className="space-y-4">
      <p className="text-xs text-neutral-500">{panelWords(PANEL_WORDS.intro, names)}</p>
      {problem ? <Banner tone="err">{problem}</Banner> : null}

      <Section title={PANEL_WORDS.keyTitle} description={PANEL_WORDS.keyHelp}>
        {key && snippet ? (
          <div className="space-y-3">
            <p className="text-sm text-neutral-600 dark:text-neutral-300">
              <code className="font-mono text-xs">{key.keyId}</code>
            </p>
            <div className="space-y-1">
              <p className="text-sm font-medium">{PANEL_WORDS.snippetTitle}</p>
              <p className="text-xs text-neutral-500">{PANEL_WORDS.snippetHelp}</p>
              <pre className="overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs dark:border-neutral-800 dark:bg-neutral-900">{snippet}</pre>
              <Button onClick={() => copy(snippet)}>
                {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                {copied ? PANEL_WORDS.copied : PANEL_WORDS.copy}
              </Button>
            </div>
            {canEdit ? (
              confirmReplace ? (
                <div className="space-y-2 rounded-md border border-red-200 p-3 dark:border-red-900">
                  <p className="text-sm">{PANEL_WORDS.replaceAsk}</p>
                  <div className="flex gap-2">
                    <Button tone="danger" disabled={busy} onClick={() => post(`${api}/rotate`)}>
                      {PANEL_WORDS.replaceConfirm}
                    </Button>
                    <Button onClick={() => setConfirmReplace(false)}>{PANEL_WORDS.cancel}</Button>
                  </div>
                </div>
              ) : (
                <Button disabled={busy} onClick={() => setConfirmReplace(true)}>
                  {PANEL_WORDS.replace}
                </Button>
              )
            ) : null}
          </div>
        ) : canEdit ? (
          <div className="space-y-2">
            <p className="text-sm text-neutral-600 dark:text-neutral-300">{PANEL_WORDS.noKey}</p>
            <Button tone="primary" disabled={busy} onClick={() => post(api)}>
              {PANEL_WORDS.make}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-neutral-600 dark:text-neutral-300">{PANEL_WORDS.noKeyMember}</p>
        )}
      </Section>

      <Section title={PANEL_WORDS.worksOn} description={origins.length ? PANEL_WORDS.worksOnHelp : undefined}>
        {origins.length ? (
          <ul className="space-y-1 text-sm">
            {origins.map((o) => (
              <li key={o}>
                <code className="font-mono text-xs">{o}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-600 dark:text-neutral-300">{panelWords(PANEL_WORDS.noDomains, names)}</p>
        )}
        <p className="mt-2 text-sm">
          <Link href={domains.href} className="underline">
            {panelWords(PANEL_WORDS.addDomain, names)}
          </Link>
        </p>
      </Section>

      {tagAddresses ? <PageAddresses canEdit={canEdit} hosts={addressHosts} /> : null}

      {pages ? <YourPages campaignId={campaignId} canEdit={canEdit} one={w.one} /> : null}

      <Section title={PANEL_WORDS.tryIt}>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">{PANEL_WORDS.tryItHelp}</p>
      </Section>

      <Section title={PANEL_WORDS.style}>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">{PANEL_WORDS.styleHelp}</p>
      </Section>
    </div>
  );
}
