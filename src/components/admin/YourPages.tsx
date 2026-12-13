"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Banner, Button, Field, Section } from "./connect/ui";
import { PAGE_STATUS_WORDS, YOUR_PAGES_ERRORS, YOUR_PAGES_WORDS, panelWords } from "@/lib/sites/words";
import type { PageCheckResult } from "@/lib/types/launchPage";

/**
 * Your pages, in the Any page section of a launch's Page & widget tab (SITES_PAGES_ENABLED, read on
 * the server): the pages of the brand's own that carry the launch's waitlist, each with what its
 * last check or visit says; Connect a page by its address; Check again and Remove. Everyone on the
 * team sees the list; admins change it. The routes are /api/admin/campaigns/[campaignId]/pages.
 */

export interface PageView {
  id: string;
  url: string;
  found: "seen" | "connected";
  connected: boolean;
  status: PageCheckResult;
  lastVisitAt: string | null;
  lastCheck: { result: PageCheckResult; at: string } | null;
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; pages: PageView[] };

const TONE: Record<PageCheckResult, "green" | "amber" | "red" | "neutral"> = { live: "green", not_seen: "amber", not_verified: "red", unreachable: "red" };

/** What a refused change says, by the API's reason. */
export function changeError(code: unknown, one: string): string {
  const text = typeof code === "string" && code in YOUR_PAGES_ERRORS ? YOUR_PAGES_ERRORS[code as keyof typeof YOUR_PAGES_ERRORS] : YOUR_PAGES_ERRORS.failed;
  return panelWords(text, { one });
}

/** When the page was last visited, as a day. */
export function lastVisitText(iso: string | null): string {
  if (!iso) return YOUR_PAGES_WORDS.noVisit;
  const when = new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return YOUR_PAGES_WORDS.lastVisit.replace("{when}", when);
}

/** The list with a page put in (replacing its old row) or taken out. */
export function withPage(pages: PageView[], page: PageView | null, removedId?: string): PageView[] {
  const rest = pages.filter((p) => p.id !== (page?.id ?? removedId));
  return page ? [page, ...rest] : rest;
}

export function YourPages({ campaignId, canEdit, one }: { campaignId: string; canEdit: boolean; one: string }) {
  const api = `/api/admin/campaigns/${encodeURIComponent(campaignId)}/pages`;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(api, { cache: "no-store" }).catch(() => null);
    if (!res || !res.ok) return setLoad({ state: "error" });
    const body = (await res.json().catch(() => null)) as { pages?: PageView[] } | null;
    setLoad(body?.pages ? { state: "ready", pages: body.pages } : { state: "error" });
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function change(key: string, url: string, init: RequestInit, removedId?: string) {
    setBusy(key);
    setProblem(null);
    try {
      const res = await fetch(url, { ...init, headers: init.body ? { "content-type": "application/json" } : undefined });
      const body = (await res.json().catch(() => null)) as { page?: PageView; error?: string } | null;
      if (!res.ok) return setProblem(changeError(body?.error, one));
      setLoad((cur) => (cur.state === "ready" ? { state: "ready", pages: withPage(cur.pages, body?.page ?? null, removedId) } : cur));
      if (key === "connect") setAddress("");
    } catch {
      setProblem(changeError(null, one));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section title={YOUR_PAGES_WORDS.title} description={panelWords(YOUR_PAGES_WORDS.help, { one })}>
      <div className="space-y-3">
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {load.state === "loading" ? <p className="text-sm text-neutral-500">Loading…</p> : null}
        {load.state === "error" ? <Banner tone="err">{YOUR_PAGES_WORDS.loadError}</Banner> : null}
        {load.state === "ready" && load.pages.length === 0 ? <p className="text-sm text-neutral-600 dark:text-neutral-300">{YOUR_PAGES_WORDS.empty}</p> : null}
        {load.state === "ready" && load.pages.length ? (
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {load.pages.map((p) => (
              <li key={p.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate font-mono text-xs underline">
                    {p.url}
                  </a>
                  <Badge tone={TONE[p.status]}>{PAGE_STATUS_WORDS[p.status].label}</Badge>
                </div>
                <p className="text-xs text-neutral-500">
                  {PAGE_STATUS_WORDS[p.status].text} {p.connected ? YOUR_PAGES_WORDS.connected : YOUR_PAGES_WORDS.seen}. {lastVisitText(p.lastVisitAt)}.
                </p>
                {canEdit ? (
                  <div className="flex gap-2">
                    <Button disabled={busy !== null} onClick={() => change(`check:${p.id}`, `${api}/${encodeURIComponent(p.id)}`, { method: "POST" })}>
                      {busy === `check:${p.id}` ? YOUR_PAGES_WORDS.checking : YOUR_PAGES_WORDS.checkAgain}
                    </Button>
                    <Button disabled={busy !== null} onClick={() => change(`remove:${p.id}`, `${api}/${encodeURIComponent(p.id)}`, { method: "DELETE" }, p.id)}>
                      {YOUR_PAGES_WORDS.remove}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit && load.state === "ready" ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (address.trim()) void change("connect", api, { method: "POST", body: JSON.stringify({ url: address.trim() }) });
            }}
          >
            <div className="min-w-64 flex-1">
              <Field label={YOUR_PAGES_WORDS.address}>
                <input
                  type="url"
                  inputMode="url"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={YOUR_PAGES_WORDS.placeholder}
                  maxLength={2000}
                  className="w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                />
              </Field>
            </div>
            <Button type="submit" tone="primary" disabled={busy !== null || !address.trim()}>
              {busy === "connect" ? YOUR_PAGES_WORDS.checking : YOUR_PAGES_WORDS.connect}
            </Button>
          </form>
        ) : null}
      </div>
    </Section>
  );
}
