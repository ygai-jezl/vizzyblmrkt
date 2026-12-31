"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { UpdateView } from "@/lib/raise/updates/adminApi";
import { updateChecks } from "@/lib/raise/updates/checks";
import { changeWords } from "@/lib/raise/updates/numberText";
import { UPDATES_API, UPDATES_HREF } from "@/lib/raise/updates/paths";
import { heldBack, RAISE_UPDATE_LIMITS as L, UPDATE_SECTIONS, wentTo, type UpdateSection, type UpdateText } from "@/lib/raise/updates/types";
import { refusalOf } from "@/lib/raise/updates/refusal";
import { UPDATE_ERRORS, UPDATE_WORDS } from "@/lib/raise/updates/words";
import { dayWords } from "@/lib/raise/docs/text";

/**
 * One investor update (RAISE_UPDATES_ENABLED): the words to edit, the numbers with their source,
 * date and change, the checks, and for admins the From line, Send me a test and Send. Send opens a
 * dialog with the UK reminder; anything that stops it shows as Can't send yet. A sent update reads
 * only. Saves name the version they were made from, so a stale save is refused, never lost.
 */

type Edit =
  | { keep: string }
  | { add: { key: string; launchId?: string; productId?: string; connectionId?: string } }
  | { typed: { name: string; value: number; unit: string; currency?: string; from?: string; about?: string; period?: string } };

const SECTION_LABEL: Record<UpdateSection, string> = { wins: UPDATE_WORDS.wins, hard: UPDATE_WORDS.hard, help: UPDATE_WORDS.help };

/** A typed amount's currencies: USD, GBP and EUR in the order they always were, then any more offered. */
export function typedCurrencies(offered: readonly string[] | undefined): string[] {
  const first = ["USD", "GBP", "EUR"];
  return [...first, ...(offered ?? []).filter((c) => !first.includes(c))];
}

export function UpdateEditor({ initial, now = new Date() }: { initial: UpdateView; now?: Date }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const u = view.update;
  const [text, setText] = useState<UpdateText>({ title: u.title, intro: u.intro, wins: u.wins, hard: u.hard, help: u.help });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Which numbers kept their figure or have none after the last save or refresh, and why, as the server said it.
  const [numberNotes, setNumberNotes] = useState<string[]>([]);
  const [dialog, setDialog] = useState(false);
  const blankTyped = { name: "", value: "", unit: "count", currency: "USD", from: "", about: "", period: u.month };
  const [typed, setTyped] = useState(blankTyped);
  // What stopped the last Send on the server, said as the server said it.
  const [serverBlocks, setServerBlocks] = useState<string[]>([]);
  // The update changed elsewhere (another save, another update sent, its look or From line): the
  // person's edits stay on screen until they choose to read it again.
  const [outdated, setOutdated] = useState<string | null>(null);
  const sent = u.status === "sent";
  // New comparisons the server made on opening count as a change to save before Send.
  const dirty = view.comparisonsStale || JSON.stringify(text) !== JSON.stringify({ title: u.title, intro: u.intro, wins: u.wins, hard: u.hard, help: u.help });
  // The words' checks as typed, with the send state the server last gave.
  const live = updateChecks({ ...u, ...text }, view.canAdmin ? { listSetUp: view.listSetUp, privacyUrl: view.privacyUrl, recipients: view.recipients, max: L.recipients } : null, now, view.moreCurrencies === true);

  const fail = async (res: Response | null) => {
    const body = await res?.json().catch(() => null);
    setError(UPDATE_ERRORS[body?.error ?? "invalid_input"] ?? UPDATE_ERRORS.invalid_input!);
    return body as { error?: string; blocks?: unknown } | null;
  };

  /** Read the update again as the server has it now, only when the person chooses to: their edits go. */
  async function reload() {
    const res = await fetch(`${UPDATES_API}/${u.id}`).catch(() => null);
    if (!res?.ok) return;
    const next = (await res.json()) as UpdateView;
    setView(next);
    setText({ title: next.update.title, intro: next.update.intro, wins: next.update.wins, hard: next.update.hard, help: next.update.help });
    setOutdated(null);
    setError(null);
    setNumberNotes([]);
  }

  async function call(path: string, method: string, body?: unknown): Promise<UpdateView | null> {
    setError(null);
    setNotice(null);
    setNumberNotes([]);
    setServerBlocks([]);
    const res = await fetch(`${UPDATES_API}/${u.id}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) {
      const err = await fail(res);
      if (Array.isArray(err?.blocks)) setServerBlocks(err.blocks.filter((b): b is string => typeof b === "string"));
      // Changed elsewhere: keep the person's edits, say so, and let them read it again by choice.
      const refused = refusalOf(err?.error);
      if (refused.banner) {
        setOutdated(refused.banner);
        setError(null);
      }
      return null;
    }
    const next = (await res.json()) as UpdateView & { warnings?: string[] };
    setNumberNotes(next.warnings ?? []);
    return next;
  }

  const keepAll = (): Edit[] => u.numbers.map((n) => ({ keep: n.block.id }));

  async function save(numbers?: Edit[]): Promise<UpdateView | null> {
    setBusy("save");
    const next = await call("", "PUT", { baseVersion: u.version, text, ...(numbers ? { numbers } : {}) });
    setBusy(null);
    if (next) {
      setView(next);
      setText({ title: next.update.title, intro: next.update.intro, wins: next.update.wins, hard: next.update.hard, help: next.update.help });
      setNotice(UPDATE_WORDS.saved);
    }
    return next;
  }

  async function refresh() {
    // Words typed but not saved go first, and the refresh names the version that save made.
    let version = u.version;
    if (dirty) {
      const saved = await save();
      if (!saved) return;
      version = saved.update.version;
    }
    setBusy("refresh");
    const next = await call("/numbers", "POST", { baseVersion: version });
    setBusy(null);
    if (next) setView(next);
  }

  async function test() {
    setBusy("test");
    setError(null);
    const res = await fetch(`${UPDATES_API}/${u.id}/test`, { method: "POST" }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return fail(res);
    setNotice(UPDATE_WORDS.testSent((await res.json()).to));
  }

  async function send() {
    setBusy("send");
    const next = await call("/send", "POST", { baseVersion: view.update.version, ...(view.sendHash ? { hash: view.sendHash } : {}) });
    setBusy(null);
    setDialog(false);
    if (next) setView(next);
    router.refresh();
  }

  async function remove() {
    setBusy("delete");
    const next = await fetch(`${UPDATES_API}/${u.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(null);
    if (!next?.ok) return fail(next);
    router.push(UPDATES_HREF);
  }

  const setLine = (k: UpdateSection, i: number, v: string) => setText((t) => ({ ...t, [k]: t[k].map((l, j) => (j === i ? v : l)) }));
  const addLine = (k: UpdateSection) => setText((t) => ({ ...t, [k]: [...t[k], ""] }));
  const removeLine = (k: UpdateSection, i: number) => setText((t) => ({ ...t, [k]: t[k].filter((_, j) => j !== i) }));

  const field = "w-full rounded-md border border-neutral-300 bg-white p-2 text-sm disabled:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900";
  const btn = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
  const primary = "rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";
  const canSend = view.canAdmin && !sent && !dirty && live.blocks.length === 0;
  const back = u.sent ? heldBack(u.sent) : { never: 0, unsure: 0 };

  return (
    <div className="grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0 space-y-5">
        <p className="text-sm text-neutral-500">
          <Link href={UPDATES_HREF} className="hover:underline">
            {UPDATE_WORDS.listTitle}
          </Link>
        </p>
        {outdated ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
            <span className="min-w-0 flex-1">
              {outdated} {UPDATE_WORDS.editsKept}
            </span>
            <button type="button" className={btn} onClick={reload}>
              {UPDATE_WORDS.reload}
            </button>
          </div>
        ) : null}
        {view.comparisonsStale && !sent ? <p className="rounded-md border border-blue-300 bg-blue-50 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">{UPDATE_WORDS.comparisonsMoved}</p> : null}
        {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</p> : null}
        {notice ? <p className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300">{notice}</p> : null}
        {sent && u.sent ? <p className="rounded-md border border-neutral-300 bg-neutral-50 p-3 text-sm dark:border-neutral-700 dark:bg-neutral-900">{UPDATE_WORDS.sentReadOnly(dayWords(u.sent.at, now), wentTo(u.sent))}</p> : null}
        {back.never || back.unsure ? (
          <div className="space-y-1 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
            {back.never ? <p>{UPDATE_WORDS.notSentStopped(back.never)}</p> : null}
            {back.unsure ? <p>{UPDATE_WORDS.maybeSentStopped(back.unsure)}</p> : null}
          </div>
        ) : null}

        <label className="block space-y-1 text-sm font-medium">
          <span>{UPDATE_WORDS.subject}</span>
          <input id="update-subject" className={field} disabled={sent} maxLength={L.subject} value={text.title} onChange={(e) => setText({ ...text, title: e.target.value })} />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>{UPDATE_WORDS.intro}</span>
          <textarea id="update-intro" className={field} disabled={sent} rows={3} maxLength={L.intro} value={text.intro} onChange={(e) => setText({ ...text, intro: e.target.value })} />
        </label>

        <section className="space-y-2" aria-label={UPDATE_WORDS.numbers}>
          <h2 className="text-sm font-medium">{UPDATE_WORDS.numbers}</h2>
          {u.numbers.length === 0 ? <p className="text-sm text-neutral-500">{UPDATE_WORDS.noNumbers}</p> : null}
          <ul className="grid gap-2 sm:grid-cols-2">
            {u.numbers.map((n) => (
              <li key={n.block.id} className="space-y-0.5 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
                <p className="text-xl font-semibold tabular-nums text-blue-700 dark:text-blue-300">{n.block.display || "none"}</p>
                <p className="text-sm font-medium">{n.block.periodWords ? `${n.block.name}, ${n.block.periodWords}` : n.block.name}</p>
                {changeWords(n) ? <p className="text-xs text-green-700 dark:text-green-400">{changeWords(n)}</p> : null}
                <p className="text-xs text-neutral-500">{view.labels[n.block.id] ?? ""}</p>
                {!sent ? (
                  <button type="button" className="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50 dark:text-blue-300" disabled={busy !== null} onClick={() => save(keepAll().filter((e) => "keep" in e && e.keep !== n.block.id))}>
                    {UPDATE_WORDS.remove}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {numberNotes.length ? (
            <div role="status" className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
              {numberNotes.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
          {!sent ? (
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" className={btn} disabled={busy !== null || !u.numbers.length} onClick={refresh}>
                {UPDATE_WORDS.refresh}
              </button>
              {view.addable.length && u.numbers.length < L.numbers ? (
                <select
                  id="update-add-number"
                  className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  value=""
                  disabled={busy !== null}
                  onChange={(e) => {
                    const a = view.addable[Number(e.target.value)];
                    if (a) save([...keepAll(), { add: { key: a.key, ...(a.launchId ? { launchId: a.launchId } : {}), ...(a.productId ? { productId: a.productId } : {}), ...(a.connectionId ? { connectionId: a.connectionId } : {}) } }]);
                  }}
                >
                  <option value="">{UPDATE_WORDS.addNumber}</option>
                  {view.addable.map((a, i) => (
                    <option key={`${a.key}-${i}`} value={i}>
                      {a.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}
          {!sent && u.numbers.length < L.numbers ? (
            <details className="rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <summary className="cursor-pointer font-medium">{UPDATE_WORDS.typeNumber}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input id="typed-name" aria-label={UPDATE_WORDS.typedName} placeholder={UPDATE_WORDS.typedName} className={field} maxLength={60} value={typed.name} onChange={(e) => setTyped({ ...typed, name: e.target.value })} />
                <input id="typed-value" aria-label={UPDATE_WORDS.typedValue} inputMode="decimal" placeholder={UPDATE_WORDS.typedValue} className={field} value={typed.value} onChange={(e) => setTyped({ ...typed, value: e.target.value })} />
                <select id="typed-unit" aria-label={UPDATE_WORDS.typedKind} className={field} value={typed.unit} onChange={(e) => setTyped({ ...typed, unit: e.target.value })}>
                  {Object.entries(UPDATE_WORDS.units).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                {typed.unit === "money" ? (
                  <select id="typed-currency" aria-label="Currency" className={field} value={typed.currency} onChange={(e) => setTyped({ ...typed, currency: e.target.value })}>
                    {typedCurrencies(view.currencies).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : null}
                <input id="typed-from" aria-label={UPDATE_WORDS.typedFrom} placeholder={UPDATE_WORDS.typedFrom} className={field} maxLength={60} value={typed.from} onChange={(e) => setTyped({ ...typed, from: e.target.value })} />
                {view.typedAbout.length ? (
                  <select id="typed-about" aria-label={UPDATE_WORDS.typedAbout} className={field} value={typed.about} onChange={(e) => setTyped({ ...typed, about: e.target.value })}>
                    <option value="">{UPDATE_WORDS.typedAbout}</option>
                    {view.typedAbout.map((a) => (
                      <option key={a.key} value={a.key}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <input id="typed-period" type="month" aria-label={UPDATE_WORDS.typedMonth} className={field} value={typed.period} onChange={(e) => setTyped({ ...typed, period: e.target.value })} />
                <button
                  type="button"
                  className={btn}
                  disabled={busy !== null || !typed.name.trim() || !Number.isFinite(Number(typed.value)) || typed.value.trim() === ""}
                  onClick={() => {
                    save([
                      ...keepAll(),
                      {
                        typed: {
                          name: typed.name.trim(),
                          value: Number(typed.value),
                          unit: typed.unit,
                          ...(typed.unit === "money" ? { currency: typed.currency } : {}),
                          ...(typed.from.trim() ? { from: typed.from.trim() } : {}),
                          ...(typed.about ? { about: typed.about } : {}),
                          ...(/^\d{4}-\d{2}$/.test(typed.period) ? { period: typed.period } : {}),
                        },
                      },
                    ]);
                    setTyped(blankTyped);
                  }}
                >
                  {UPDATE_WORDS.addNumber}
                </button>
              </div>
            </details>
          ) : null}
        </section>

        {UPDATE_SECTIONS.map((k) => (
          <section key={k} className="space-y-2" aria-label={SECTION_LABEL[k]}>
            <h2 className="text-sm font-medium">{SECTION_LABEL[k]}</h2>
            {text[k].map((line, i) => (
              <div key={`${k}-${i}`} className="flex gap-2">
                <input id={`update-${k}-${i}`} className={field} disabled={sent} maxLength={L.item} value={line} onChange={(e) => setLine(k, i, e.target.value)} />
                {!sent ? (
                  <button type="button" className={btn} onClick={() => removeLine(k, i)}>
                    {UPDATE_WORDS.remove}
                  </button>
                ) : null}
              </div>
            ))}
            {!sent && text[k].length < L.items ? (
              <button type="button" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300" onClick={() => addLine(k)}>
                {UPDATE_WORDS.addLine}
              </button>
            ) : null}
          </section>
        ))}

        {!sent ? (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={primary} disabled={busy !== null || !dirty} onClick={() => save()}>
              {UPDATE_WORDS.save}
            </button>
            {dirty ? <span className="text-sm text-amber-700 dark:text-amber-300">{UPDATE_WORDS.unsaved}</span> : null}
            {view.canAdmin ? (
              <button type="button" className="ml-auto text-sm text-red-700 hover:underline disabled:opacity-50 dark:text-red-400" disabled={busy !== null} onClick={remove}>
                {UPDATE_WORDS.deleteDraft}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <aside className="space-y-4">
        <section className="space-y-2 rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700" aria-label={UPDATE_WORDS.checks}>
          <h2 className="font-medium">{UPDATE_WORDS.checks}</h2>
          {live.passes.map((p) => (
            <p key={p} className="text-green-700 dark:text-green-400">
              ✓ {p}
            </p>
          ))}
          {live.warnings.map((w) => (
            <p key={w} className="text-amber-700 dark:text-amber-300">
              ! {w}
            </p>
          ))}
          {!sent && u.numbers.length ? <p className="text-neutral-500">{UPDATE_WORDS.numbersFrozen}</p> : null}
        </section>

        {view.canAdmin ? (
          <section className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30" aria-label={UPDATE_WORDS.from}>
            <p>
              <span className="font-medium">{UPDATE_WORDS.from}:</span> {sent && u.sent ? u.sent.from : view.from.line}
            </p>
            {!view.from.verified && !sent ? (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                {UPDATE_WORDS.fromHint}{" "}
                <Link href="/admin/account" className="font-medium text-blue-700 hover:underline dark:text-blue-300">
                  {UPDATE_WORDS.fromLink}
                </Link>
              </p>
            ) : null}
            {!sent ? (
              <>
                <p className="font-medium">{UPDATE_WORDS.goesTo(view.recipients)}</p>
                {view.waiting ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{UPDATE_WORDS.waitingNote(view.waiting)}</p> : null}
                {live.blocks.length || serverBlocks.length ? (
                  <div className="space-y-1 rounded-md border border-red-300 bg-white p-2 dark:border-red-900 dark:bg-neutral-950">
                    <p className="font-medium text-red-700 dark:text-red-400">{UPDATE_WORDS.cantSendTitle}</p>
                    {[...new Set([...live.blocks, ...serverBlocks])].map((b) => (
                      <p key={b} className="text-xs">
                        {b}
                      </p>
                    ))}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btn} disabled={busy !== null || dirty} onClick={test}>
                    {UPDATE_WORDS.sendTest}
                  </button>
                  <button type="button" className={primary} disabled={busy !== null || !canSend} onClick={() => setDialog(true)}>
                    {UPDATE_WORDS.send}
                  </button>
                </div>
              </>
            ) : u.sent && u.sent.queued < u.sent.recipients ? (
              <button type="button" className={primary} disabled={busy !== null} onClick={send}>
                {UPDATE_WORDS.finishSending}
              </button>
            ) : null}
          </section>
        ) : !sent ? (
          <p className="text-sm text-neutral-500">{UPDATE_WORDS.membersCantSend}</p>
        ) : null}
      </aside>

      {dialog ? (
        <div role="dialog" aria-modal="true" aria-labelledby="send-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-3 rounded-xl border border-neutral-300 bg-white p-4 text-sm shadow-xl dark:border-neutral-700 dark:bg-neutral-950">
            <h2 id="send-title" className="text-base font-semibold">
              {UPDATE_WORDS.sendTitle(text.title)}
            </h2>
            <div className="space-y-1 rounded-md border border-amber-400 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/30">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">{UPDATE_WORDS.ukTitle}</p>
              <p>{UPDATE_WORDS.ukReminder}</p>
            </div>
            <p>{UPDATE_WORDS.frozen(view.recipients)}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setDialog(false)}>
                {UPDATE_WORDS.cancel}
              </button>
              <button type="button" className={primary} disabled={busy !== null} onClick={send}>
                {UPDATE_WORDS.sendTo(view.recipients)}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
