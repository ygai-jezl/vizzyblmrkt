"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Repeat2 } from "lucide-react";
import { api } from "@/components/admin/connect/api";
import { Button, inputClass } from "@/components/admin/connect/ui";
import type { RetroPanelView } from "@/lib/loops/retro/panel";
import { RETRO_PANEL_COPY as C, writtenAlreadyWords } from "@/lib/loops/retro/words";

/**
 * Settings › Loops' Weekly retro panel (LOOPS_RETRO_ENABLED, learning loops step 6), at the top of
 * the tab, for the people LOOPS_OPERATOR_EMAILS names: pick where the retro writes, see when it runs
 * and what it read, change the branch it reads and Run it now. Every word comes from the server's
 * view (src/lib/loops/retro/panel.ts); the buttons post to /api/admin/loops/retro, which works out
 * the organisation, the brand and who picked it from the session, then the page reads itself again.
 */

type Action = { action: "set_home" } | { action: "run_now" } | { action: "set_branch"; branch: string | null };

/** What went wrong, in words: the route's own message, else a plain retry. */
export function retroErrorText(data: unknown): string {
  const d = (data ?? {}) as { error?: string; message?: string };
  if (d.message) return d.message;
  if (d.error === "network") return "Couldn't reach YouGrow. Check your connection and try again.";
  if (d.error === "unauthorized") return "You're signed out. Sign in again, then try again.";
  return "That didn't work. Try again in a minute.";
}

const LINK = "underline underline-offset-4";
const NOTE = "flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200";

export function RetroPanel({ view }: { view: RetroPanelView }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Action["action"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [branch, setBranch] = useState(view.home?.repo?.branch ?? "");

  async function send(body: Action): Promise<boolean> {
    setBusy(body.action);
    setError(null);
    setNotice(null);
    const r = await api("/api/admin/loops/retro", { method: "POST", body: JSON.stringify(body) });
    setBusy(null);
    if (!r.ok) {
      setError(retroErrorText(r.data));
      return false;
    }
    // Run it now once the week is written already: nothing is due, so the panel says so.
    const d = (r.data ?? {}) as { written?: unknown; week?: unknown };
    if (body.action === "run_now" && d.written === true && typeof d.week === "string") setNotice(writtenAlreadyWords(d.week));
    router.refresh();
    return true;
  }
  const saveBranch = async (e: FormEvent) => {
    e.preventDefault();
    if (await send({ action: "set_branch", branch: branch.trim() || null })) setEditing(false);
  };

  return <RetroPanelBody view={view} busy={busy} error={error} notice={notice} editing={editing} branch={branch} onSend={(b) => void send(b)} onEdit={setEditing} onBranch={setBranch} onSaveBranch={saveBranch} />;
}

/** The panel as drawn, for a given state: the page's own and the tests'. */
export function RetroPanelBody({
  view,
  busy = null,
  error = null,
  notice = null,
  editing = false,
  branch = "",
  onSend = () => {},
  onEdit = () => {},
  onBranch = () => {},
  onSaveBranch = () => {},
}: {
  view: RetroPanelView;
  busy?: Action["action"] | null;
  error?: string | null;
  /** What Run it now answered when there was nothing to run: the week is written already. */
  notice?: string | null;
  editing?: boolean;
  branch?: string;
  onSend?: (body: Action) => void;
  onEdit?: (open: boolean) => void;
  onBranch?: (value: string) => void;
  onSaveBranch?: (e: FormEvent) => void;
}) {
  const h = view.home;
  return (
    <section aria-labelledby="loops-retro-h" className="space-y-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="loops-retro-h" className="flex items-center gap-2 text-base font-semibold">
            <Repeat2 size={16} aria-hidden />
            {C.title}
          </h2>
          {h ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{h.writes}</p> : null}
        </div>
        {h ? (
          <div className="flex items-center gap-2.5">
            <Button tone="primary" disabled={busy !== null} onClick={() => onSend({ action: "run_now" })}>
              {busy === "run_now" ? C.asking : C.runNow}
            </Button>
          </div>
        ) : null}
      </div>

      {view.workOff ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{view.workOff}</p> : null}
      {view.fleetOff ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{view.fleetOff}</p> : null}
      {view.lost ? (
        <p role="status" className={NOTE}>
          <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
          {view.lost}
        </p>
      ) : null}

      {view.pick ? (
        <div className="space-y-2">
          <p className="max-w-prose text-sm text-neutral-700 dark:text-neutral-300">{view.pick.intro}</p>
          <Button tone="primary" disabled={busy !== null || !view.pick.can} onClick={() => onSend({ action: "set_home" })}>
            {busy === "set_home" ? C.picking : view.pick.label}
          </Button>
          <p className="max-w-prose text-xs text-neutral-500">
            {view.pick.hint}{" "}
            <Link href={view.helpHref} className={LINK}>
              {C.help}
            </Link>
          </p>
        </div>
      ) : null}

      {h ? (
        <>
          {notice ? (
            <p role="status" className="flex items-start gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
              <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
              {notice}
            </p>
          ) : null}
          {h.pending ? (
            <p role="status" className="flex items-start gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
              <Clock size={14} aria-hidden className="mt-0.5 shrink-0" />
              {h.pending}
            </p>
          ) : null}
          {h.failing ? (
            <p role="status" className={NOTE}>
              <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
              {h.failing}
            </p>
          ) : null}
          <dl className="divide-y divide-neutral-200 border-t border-neutral-200 text-sm dark:divide-neutral-800 dark:border-neutral-800">
            <div className="grid gap-1 py-2.5 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4">
              <dt className="text-neutral-500">{C.next}</dt>
              <dd>{h.next}</dd>
            </div>
            {h.last ? (
              <div className="grid gap-1 py-2.5 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4">
                <dt className="text-neutral-500">{C.last}</dt>
                <dd>
                  {h.last.words}{" "}
                  <Link href={h.last.href} className={LINK}>
                    {C.openInLog}
                  </Link>
                </dd>
              </div>
            ) : null}
            <div className="grid gap-1 py-2.5 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4">
              <dt className="text-neutral-500">{C.repo}</dt>
              <dd className="space-y-1.5">
                {h.repo ? (
                  <p>
                    {h.repo.words}{" "}
                    {!editing ? (
                      <button type="button" onClick={() => onEdit(true)} className={`${LINK} text-neutral-600 dark:text-neutral-400`}>
                        {C.changeBranch}
                      </button>
                    ) : null}
                  </p>
                ) : null}
                {h.repo && editing ? (
                  <form onSubmit={onSaveBranch} className="flex flex-wrap items-center gap-2">
                    <label htmlFor="loops-retro-branch" className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                      {C.branch}
                    </label>
                    <input id="loops-retro-branch" type="text" maxLength={100} value={branch} onChange={(e) => onBranch(e.target.value)} className={`${inputClass} w-48`} />
                    <Button type="submit" disabled={busy !== null}>
                      {busy === "set_branch" ? C.saving : C.save}
                    </Button>
                    <Button type="button" onClick={() => onEdit(false)}>
                      {C.cancel}
                    </Button>
                    <span className="basis-full text-xs text-neutral-500">{C.branchHint}</span>
                  </form>
                ) : null}
                {h.notes.map((n) => (
                  <p key={n} className="text-neutral-700 dark:text-neutral-300">
                    {n}
                  </p>
                ))}
              </dd>
            </div>
            <div className="grid gap-1 py-2.5 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4">
              <dt className="text-neutral-500">{C.reads}</dt>
              <dd>
                <ul className="flex flex-wrap gap-1.5">
                  {h.reads.map((r) => (
                    <li
                      key={r.label}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${r.later ? "border-dashed border-neutral-400 text-neutral-500" : "border-neutral-300 dark:border-neutral-700"}`}
                    >
                      {r.later ? null : <CheckCircle2 size={12} aria-hidden className="text-green-600" />}
                      {r.label}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
          {h.moveHere ? (
            <Button disabled={busy !== null} onClick={() => onSend({ action: "set_home" })}>
              {busy === "set_home" ? C.picking : h.moveHere}
            </Button>
          ) : null}
        </>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
