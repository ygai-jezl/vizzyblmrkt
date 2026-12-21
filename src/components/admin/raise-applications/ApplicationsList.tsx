"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { APPLICATIONS_API, applicationHref } from "@/lib/raise/applications/paths";
import { RAISE_APPLICATION_LIMITS as L, type ApplicationSummary } from "@/lib/raise/applications/types";
import { APPLICATION_WORDS as W, applicationMessage, shortDay } from "@/lib/raise/applications/words";

/**
 * Content › Raise kit › Applications (RAISE_APPLICATIONS_ENABLED): the brand's application drafts,
 * each with how many of its questions are answered, and New application for admins: a name and the
 * form's questions pasted one per line. Members read them. `vizzy`: Vizzy can answer them from the
 * chat (VIZZY_RAISE_ENABLED too), which the lead line says.
 */
/**
 * What New application does with the answer: open the new application, or, when the cap table
 * couldn't be read whole for its name (capNotice), stay and say so with a link to it. Pure.
 */
export function afterCreate(data: { url?: string; capNotice?: string }): { open: string } | { tell: { url: string; notice: string } } | null {
  if (!data.url) return null;
  return data.capNotice ? { tell: { url: data.url, notice: data.capNotice } } : { open: data.url };
}

export function ApplicationsList({ initial, granted, isAdmin, limit, vizzy = false }: { initial: ApplicationSummary[]; granted: boolean; isAdmin: boolean; limit: number; vizzy?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Made, with something the person must read before the page opens: the cap table couldn't be read whole for its name.
  const [made, setMade] = useState<{ url: string; notice: string } | null>(null);
  const canMake = isAdmin && granted && initial.length < limit;

  async function create() {
    if (!name.trim()) {
      setError(applicationMessage("name_needed"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(APPLICATIONS_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name.trim(), paste }) });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string; capNotice?: string };
      const next = res.ok ? afterCreate(data) : null;
      if (next && "tell" in next) {
        setMade(next.tell);
        setOpen(false);
        setBusy(false);
        return;
      }
      if (next) {
        router.push(next.open);
        return;
      }
      setError(applicationMessage(data.error));
    } catch {
      setError(applicationMessage("network"));
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="applications-h" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="applications-h" className="text-lg font-semibold">
            {W.heading}
          </h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{W.lead(vizzy)}</p>
        </div>
        {canMake && !open ? (
          <button type="button" className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white" onClick={() => setOpen(true)}>
            + {W.newApplication}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="space-y-3 rounded-md border border-blue-300 p-4 text-sm dark:border-blue-800">
          <label className="block">
            <span className="text-xs text-neutral-500">{W.nameLabel}</span>
            <input
              className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
              maxLength={L.name}
              placeholder={W.namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="text-xs text-neutral-500">{W.pasteLabel}</span>
            <textarea
              className="mt-1 h-40 w-full rounded-md border border-neutral-300 px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-950"
              maxLength={L.paste}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
            <span className="mt-1 block text-xs text-neutral-500">{W.pasteHint}</span>
          </label>
          <div className="flex gap-2">
            <button type="button" className="rounded-md bg-blue-600 px-3 py-1 font-medium text-white disabled:opacity-50" disabled={busy || !name.trim()} onClick={() => void create()}>
              {W.create}
            </button>
            <button type="button" className="rounded-md border border-neutral-300 px-3 py-1 dark:border-neutral-700" disabled={busy} onClick={() => setOpen(false)}>
              {W.cancel}
            </button>
          </div>
        </div>
      ) : null}

      {made ? (
        <p role="status" className="text-sm text-neutral-700 dark:text-neutral-300">
          {made.notice}{" "}
          <Link href={made.url} className="font-medium text-blue-700 hover:underline dark:text-blue-300">
            {W.openIt}
          </Link>
        </p>
      ) : null}

      {initial.length ? (
        <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {initial.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <Link href={applicationHref(a.id)} className="min-w-[160px] flex-1 font-medium text-blue-700 hover:underline dark:text-blue-300">
                {a.name}
              </Link>
              <span className="text-neutral-600 dark:text-neutral-400">{W.counts(a.answered, a.total)}</span>
              <span className="text-xs text-neutral-500">{W.edited(shortDay(a.updatedAt))}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.none}</p>
      )}

      {isAdmin && granted && initial.length >= limit ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.full(limit)}</p> : null}
      {!granted ? <p className="text-xs text-neutral-500">{W.notIncluded}</p> : !isAdmin ? <p className="text-xs text-neutral-500">{W.memberNote}</p> : null}
      {vizzy && granted && isAdmin ? <p className="text-xs text-neutral-500">{W.neverSubmits}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
