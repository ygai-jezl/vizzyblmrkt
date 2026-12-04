"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { UpdatesOverview } from "@/lib/raise/updates/adminApi";
import { UPDATES_API, updateHref } from "@/lib/raise/updates/paths";
import { UPDATE_ERRORS, UPDATE_WORDS, longMonth } from "@/lib/raise/updates/words";
import { dayWords } from "@/lib/raise/docs/text";

/**
 * Content › Raise kit › Updates (RAISE_UPDATES_ENABLED): the updates link with who joined, every
 * update, and Draft this month's update. Members read and draft; an admin sets the list up.
 */
export function UpdatesView({ initial, granted, now = new Date() }: { initial: UpdatesOverview; granted: boolean; now?: Date }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState<"setup" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [brief, setBrief] = useState("");

  const say = (code: string) => setError(UPDATE_ERRORS[code] ?? UPDATE_ERRORS.invalid_input!);

  async function setUp() {
    setBusy("setup");
    setError(null);
    const res = await fetch(`${UPDATES_API}/setup`, { method: "POST" }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return say((await res?.json().catch(() => null))?.error ?? "invalid_input");
    const next = await fetch(UPDATES_API).then((r) => r.json()).catch(() => null);
    if (next) setData(next);
  }

  async function draft() {
    setBusy("draft");
    setError(null);
    const res = await fetch(UPDATES_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(brief.trim() ? { brief: brief.trim() } : {}) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok || !body?.update?.id) return say(body?.error ?? "invalid_input");
    router.push(updateHref(body.update.id));
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const card = "rounded-lg border border-neutral-300 dark:border-neutral-700";
  const btn = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
  const primary = "rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";

  return (
    <div className="space-y-6">
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</p> : null}

      {data.list ? (
        <section className={`${card} space-y-3 p-4`} aria-label={UPDATE_WORDS.linkTitle}>
          <div>
            <h2 className="font-semibold">{UPDATE_WORDS.linkTitle}</h2>
            <p className="text-sm text-neutral-500">{UPDATE_WORDS.linkHint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="max-w-full overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs dark:border-neutral-800 dark:bg-neutral-900">{data.list.url}</code>
            <button type="button" className={btn} onClick={() => copy(data.list!.url)}>
              {copied ? UPDATE_WORDS.copied : UPDATE_WORDS.copyLink}
            </button>
            <a href={data.list.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
              {UPDATE_WORDS.openPage}
            </a>
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600 dark:text-neutral-400">
            <span>{UPDATE_WORDS.confirmed(data.list.confirmed)}</span>
            <span>{UPDATE_WORDS.waiting(data.list.waiting)}</span>
            <span>{UPDATE_WORDS.unsubscribed(data.list.unsubscribed)}</span>
            {data.list.optedOut ? <span>{UPDATE_WORDS.optedOut(data.list.optedOut)}</span> : null}
            <Link href="/admin/crm" className="font-medium text-blue-700 hover:underline dark:text-blue-300">
              {UPDATE_WORDS.seePeople}
            </Link>
          </p>
        </section>
      ) : (
        <section className={`${card} space-y-3 p-4`} aria-label={UPDATE_WORDS.setUpTitle}>
          <h2 className="font-semibold">{UPDATE_WORDS.setUpTitle}</h2>
          <p className="text-sm text-neutral-500">{UPDATE_WORDS.setUpHint}</p>
          {data.canAdmin ? (
            <button type="button" className={primary} disabled={busy !== null} onClick={setUp}>
              {UPDATE_WORDS.setUp}
            </button>
          ) : (
            <p className="text-sm text-neutral-500">{UPDATE_WORDS.setUpAdminsOnly}</p>
          )}
        </section>
      )}

      <section className={card} aria-label={UPDATE_WORDS.listTitle}>
        <div className="space-y-3 border-b border-neutral-200 p-4 dark:border-neutral-800">
          <div>
            <h2 className="font-semibold">{UPDATE_WORDS.listTitle}</h2>
            <p className="text-sm text-neutral-500">{UPDATE_WORDS.listHint}</p>
          </div>
          {granted ? (
            <div className="space-y-2">
              <label className="block space-y-1 text-sm">
                <span>{UPDATE_WORDS.briefLabel}</span>
                <textarea id="update-brief" className="w-full rounded-md border border-neutral-300 bg-white p-2 text-sm dark:border-neutral-700 dark:bg-neutral-900" rows={3} maxLength={1500} placeholder={UPDATE_WORDS.briefPlaceholder} value={brief} onChange={(e) => setBrief(e.target.value)} />
              </label>
              <button type="button" className={primary} disabled={busy !== null} onClick={draft}>
                {busy === "draft" ? UPDATE_WORDS.drafting : UPDATE_WORDS.draftThisMonth}
              </button>
            </div>
          ) : (
            <p className="text-sm text-neutral-500">{UPDATE_ERRORS.not_included}</p>
          )}
        </div>
        {data.updates.length === 0 ? (
          <p className="p-4 text-sm text-neutral-500">{UPDATE_WORDS.noUpdates}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {data.updates.map((u) => (
              <li key={u.id}>
                <Link href={updateHref(u.id)} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-4 hover:bg-neutral-50 dark:hover:bg-neutral-900">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{u.title || longMonth(u.month)}</span>
                    <span className="block text-xs text-neutral-500">{u.sentAt ? UPDATE_WORDS.sentLine(dayWords(u.sentAt, now), u.recipients ?? 0) : longMonth(u.month)}</span>
                  </span>
                  <span className={u.status === "sent" ? "rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-800 dark:bg-green-950/40 dark:text-green-300" : "rounded-full border border-dashed border-amber-500 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300"}>
                    {u.status === "sent" ? UPDATE_WORDS.sent : UPDATE_WORDS.draft}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
