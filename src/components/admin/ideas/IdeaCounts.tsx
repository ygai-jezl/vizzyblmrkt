"use client";

import { useState, type FormEvent } from "react";
import { COUNT_WORDS as W, countErrorText, countLine, typedLine } from "@/lib/ideas/signalWords";
import { COUNT_LIMITS, type IdeaCount } from "@/lib/types/campaign";
import { api } from "../connect/api";
import { Banner, Button, inputClass } from "../connect/ui";

/**
 * Counts somebody types in on an idea's Overview (IDEA_SIGNALS_ENABLED, Work task 87), such as what
 * they sold at a market. A card of its own, so none reads as part of the steps or the waitlist. Admins
 * add and remove them, and everyone on the team reads them.
 */

export interface IdeaCountsProps {
  campaignId: string;
  /** The newest day first. */
  counts: IdeaCount[];
  canEdit: boolean;
  viewerId: string | null;
  names: Readonly<Record<string, string>>;
}

/** Today where this person is, as the day box writes it. */
function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** "1,200" and "1200" alike, or null for anything else. */
const wholeNumber = (text: string) => (/^(?:\d{1,7}|\d{1,3}(?:[, ]\d{3})+)$/.test(text.trim()) ? Number(text.replace(/\D/g, "")) : null);

const blank = () => ({ what: "", n: "", of: "", on: today() });

export function IdeaCounts({ campaignId, counts: initial, canEdit, viewerId, names }: IdeaCountsProps) {
  const [counts, setCounts] = useState(initial);
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "POST" | "DELETE", body: object): Promise<boolean> {
    setBusy(true);
    setError(null);
    const r = await api<{ counts?: IdeaCount[]; error?: string }>(`/api/admin/campaigns/${encodeURIComponent(campaignId)}/idea/counts`, { method, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok || !r.data.counts) {
      setError(countErrorText(r.data.error));
      return false;
    }
    setCounts(r.data.counts);
    return true;
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (form && ready && !busy && (await send("POST", { ...form, n: wholeNumber(form.n) }))) setForm(null);
  }

  if (!canEdit && !counts.length) return null;
  // One a teammate typed while this page was open has no name here yet, so it says only when.
  const named = (c: IdeaCount) => (c.by === viewerId || initial.some((i) => i.id === c.id) ? c : { ...c, by: null });
  const ready = !!form && !!form.what.trim() && !!form.of.trim() && !!form.on && wholeNumber(form.n) !== null && wholeNumber(form.n)! <= COUNT_LIMITS.n;
  const box = (key: "what" | "n" | "of" | "on", label: string, rest: { type?: string; placeholder?: string; maxLength?: number; inputMode?: "numeric"; max?: string }) => (
    <label className="block min-w-0 space-y-1">
      <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{label}</span>
      <input {...rest} value={form?.[key] ?? ""} onChange={(e) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f))} className={inputClass} />
    </label>
  );

  return (
    <section aria-labelledby="idea-counts-title" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 id="idea-counts-title" className="text-sm font-semibold">
        {W.title}
      </h2>
      <p className="mt-1 text-xs text-neutral-500">{W.hint}</p>
      {counts.length ? (
        <ul className="mt-3 divide-y divide-neutral-100 dark:divide-neutral-900">
          {counts.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{countLine(c)}</p>
                <p className="text-xs text-neutral-500">{typedLine(named(c), viewerId, names)}</p>
              </div>
              {canEdit ? (
                <button type="button" aria-label={`${W.remove} ${countLine(c)}`} disabled={busy} onClick={() => void send("DELETE", { id: c.id })} className="shrink-0 text-xs text-neutral-500 underline underline-offset-2 disabled:opacity-50">
                  {W.remove}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {form ? (
        <form onSubmit={(e) => void add(e)} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            {box("what", W.what, { placeholder: W.eg.what, maxLength: COUNT_LIMITS.what })}
            {box("n", W.n, { inputMode: "numeric", maxLength: 7 })}
            {box("of", W.of, { placeholder: W.eg.of, maxLength: COUNT_LIMITS.of })}
            {box("on", W.on, { type: "date", max: today() })}
          </div>
          <div className="flex gap-2">
            <Button type="submit" tone="primary" disabled={!ready || busy}>
              {W.save}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setForm(null);
                setError(null);
              }}
            >
              {W.cancel}
            </Button>
          </div>
        </form>
      ) : canEdit ? (
        <div className="mt-3">
          <Button onClick={() => setForm(blank())}>{W.add}</Button>
        </div>
      ) : null}
      {error ? (
        <div className="mt-3">
          <Banner tone="err">{error}</Banner>
        </div>
      ) : null}
    </section>
  );
}
