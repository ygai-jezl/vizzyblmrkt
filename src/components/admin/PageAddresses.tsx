"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge, Banner, Button, Field, Section } from "./connect/ui";
import { BetaTag } from "./connectors/ConnectorTile";
import { onExampleHost, PAGE_ADDRESS_ERRORS, PAGE_ADDRESS_WORDS, pageAddressHelp } from "@/lib/sites/words";
import type { PageAddressView } from "@/lib/sites/pageAddresses";

/**
 * Page addresses, in the Any page section of a launch's Page & widget tab (SITES_TAG_VERIFY_ENABLED,
 * read on the server): the brand's addresses it can't add DNS records to, each with its state, the
 * tag to put in the head of its home page and what its last check found; Add a page address, Check
 * and Remove. Everyone on the team sees the list and can copy a tag; admins change it. The addresses
 * belong to the brand, so every launch's tab shows the same list. Routes:
 * /api/admin/sites/page-addresses and …/check.
 */

const API = "/api/admin/sites/page-addresses";

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; addresses: PageAddressView[] };

const TONE: Record<PageAddressView["state"], "green" | "amber" | "red"> = { proven: "green", pending: "amber", dropped: "red" };

/** What a refused change says, by the API's reason, with its example on a host in `hosts`. */
export function addressError(code: unknown, hosts?: readonly string[]): string {
  const known = typeof code === "string" && Object.hasOwn(PAGE_ADDRESS_ERRORS, code);
  return known ? onExampleHost(PAGE_ADDRESS_ERRORS[code as keyof typeof PAGE_ADDRESS_ERRORS], hosts) : PAGE_ADDRESS_ERRORS.failed;
}

/** The line under an address: why it stopped, else what its last check found, else the step to take. */
export function addressLine(a: PageAddressView): string {
  if (a.state === "dropped" && a.droppedWhy) return PAGE_ADDRESS_WORDS.dropped[a.droppedWhy];
  if (a.state === "proven") return `${PAGE_ADDRESS_WORDS.results.found} ${PAGE_ADDRESS_WORDS.weekly}`;
  if (a.lastResult) return PAGE_ADDRESS_WORDS.results[a.lastResult];
  return PAGE_ADDRESS_WORDS.tagStep.replace("{address}", a.origin);
}

export function PageAddresses({ canEdit, hosts }: { canEdit: boolean; /** The app builders' own hosts, to name in the words. */ hosts?: readonly string[] }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(API, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setLoad({ state: "error" });
    const body = (await res.json().catch(() => null)) as { addresses?: PageAddressView[] } | null;
    setLoad(body?.addresses ? { state: "ready", addresses: body.addresses } : { state: "error" });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function change(key: string, url: string, method: "POST" | "DELETE", body: unknown) {
    setBusy(key);
    setProblem(null);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const out = (await res.json().catch(() => null)) as { addresses?: PageAddressView[]; error?: string } | null;
      if (!res.ok || !out?.addresses) return setProblem(addressError(out?.error, hosts));
      setLoad({ state: "ready", addresses: out.addresses });
      setConfirmRemove(null);
      if (key === "add") setTyped("");
    } catch {
      setProblem(addressError(null));
    } finally {
      setBusy(null);
    }
  }

  async function copy(origin: string, tag: string) {
    try {
      await navigator.clipboard.writeText(tag);
      setCopied(origin);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* the tag stays selectable */
    }
  }

  return (
    <Section
      title={PAGE_ADDRESS_WORDS.title}
      description={
        <>
          {pageAddressHelp(hosts)} {PAGE_ADDRESS_WORDS.beta}
        </>
      }
      actions={<BetaTag />}
    >
      <div className="space-y-3">
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {load.state === "loading" ? <p className="text-sm text-neutral-500">Loading…</p> : null}
        {load.state === "error" ? <Banner tone="err">{PAGE_ADDRESS_ERRORS.failed}</Banner> : null}
        {load.state === "ready" && load.addresses.length === 0 ? <p className="text-sm text-neutral-600 dark:text-neutral-300">{PAGE_ADDRESS_WORDS.none}</p> : null}
        {load.state === "ready" && load.addresses.length ? (
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {load.addresses.map((a) => (
              <li key={a.origin} className="space-y-2 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-xs">{a.origin}</code>
                  <Badge tone={TONE[a.state]}>{PAGE_ADDRESS_WORDS.states[a.state]}</Badge>
                </div>
                <p className="text-xs text-neutral-500">{addressLine(a)}</p>
                {a.state !== "proven" ? (
                  <div className="space-y-1">
                    <pre className="overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 p-2 font-mono text-xs dark:border-neutral-800 dark:bg-neutral-900">{a.tag}</pre>
                    <Button onClick={() => copy(a.origin, a.tag)}>
                      {copied === a.origin ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                      {copied === a.origin ? PAGE_ADDRESS_WORDS.copied : PAGE_ADDRESS_WORDS.copyTag}
                    </Button>
                  </div>
                ) : null}
                {canEdit ? (
                  confirmRemove === a.origin ? (
                    <div className="space-y-2 rounded-md border border-red-200 p-3 dark:border-red-900">
                      <p className="text-sm">{PAGE_ADDRESS_WORDS.removeAsk.replace("{address}", a.origin)}</p>
                      <div className="flex gap-2">
                        <Button tone="danger" disabled={busy !== null} onClick={() => change(`remove:${a.origin}`, API, "DELETE", { origin: a.origin })}>
                          {PAGE_ADDRESS_WORDS.removeConfirm}
                        </Button>
                        <Button onClick={() => setConfirmRemove(null)}>{PAGE_ADDRESS_WORDS.cancel}</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button disabled={busy !== null} onClick={() => change(`check:${a.origin}`, `${API}/check`, "POST", { origin: a.origin })}>
                        {busy === `check:${a.origin}` ? PAGE_ADDRESS_WORDS.checking : PAGE_ADDRESS_WORDS.check}
                      </Button>
                      <Button disabled={busy !== null} onClick={() => setConfirmRemove(a.origin)}>
                        {PAGE_ADDRESS_WORDS.remove}
                      </Button>
                    </div>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {load.state === "ready" ? (
          canEdit ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim()) void change("add", API, "POST", { address: typed.trim() });
              }}
            >
              <div className="min-w-64 flex-1">
                <Field label={PAGE_ADDRESS_WORDS.label}>
                  <input
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder={onExampleHost(PAGE_ADDRESS_WORDS.placeholder, hosts)}
                    maxLength={300}
                    className="w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                  />
                </Field>
              </div>
              <Button type="submit" tone="primary" disabled={busy !== null || !typed.trim()}>
                {PAGE_ADDRESS_WORDS.add}
              </Button>
            </form>
          ) : (
            <p className="text-xs text-neutral-500">{PAGE_ADDRESS_WORDS.memberNote}</p>
          )
        ) : null}
      </div>
    </Section>
  );
}
