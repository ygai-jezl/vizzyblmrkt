"use client";

import { useEffect, useRef, useState } from "react";
import { MoreHorizontal, Pause } from "lucide-react";
import { INTRO_LEARNED_API, learnedAction, learnedRead } from "@/components/admin/brand-kit/learnedClient";
import type { IntroChannelView, IntroLearnedView } from "@/lib/loops/introView";
import { KEPT_DONE } from "@/lib/loops/learnedWords";
import {
  INTRO_CARD_FOOT,
  INTRO_CARD_LEAD,
  INTRO_CARD_TITLE,
  INTRO_EXAMPLE_HELP,
  INTRO_FORGOTTEN,
  INTRO_KEEP,
  INTRO_MEMBER_LINE,
  INTRO_PAUSED,
  INTRO_RULE_HELP,
  INTRO_SAVED,
  introBackToLine,
  introForgetAsk,
} from "@/lib/loops/introWords";

/**
 * What Vizzy learned from your intros (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2), on
 * Content › Raise kit, Decks tab, between Which looks land and Your FAQ: each channel's rules in
 * use, the check, and how far a channel with none is from learning. Admins Undo, Edit, Forget and
 * see History, and Pause from the ⋯ menu; members read it with one line saying so.
 */

const BTN = "inline-flex items-center gap-1 rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50";
const MENU = "absolute right-0 z-10 mt-1 min-w-[12rem] rounded-md border border-neutral-200 bg-white p-1 text-sm shadow-md dark:border-neutral-800 dark:bg-neutral-950";
const ITEM = "block w-full rounded px-2 py-1.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-900";
const CHIP: Record<IntroChannelView["state"], { text: string; tone: string }> = {
  in_use: { text: "In use", tone: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200" },
  set_by_team: { text: "Set by your team", tone: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200" },
  not_yet: { text: "Not learned yet", tone: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200" },
  forgotten: { text: "Forgotten", tone: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200" },
};

type Panel = { scope: string; kind: "more" | "edit" | "forget" | "history" } | null;

/** A menu that closes on a click elsewhere or on Escape. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, toggle: () => setOpen((o) => !o), close: () => setOpen(false), ref };
}

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export function IntroLearnedCard({ initial }: { initial: IntroLearnedView }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ scope: string; text: string } | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [rules, setRules] = useState("");
  const [examples, setExamples] = useState("");
  const menu = useMenu();
  const admin = view.role === "admin";

  async function reload() {
    const r = await learnedRead<IntroLearnedView>("", INTRO_LEARNED_API);
    if (r.ok && Array.isArray(r.data.channels)) setView(r.data);
  }

  async function act(key: string, body: Record<string, unknown>, after: (data: { restored?: number; restoredAt?: string | null }) => { scope: string; text: string } | null) {
    setBusy(key);
    setError(null);
    const r = await learnedAction<{ restored?: number; restoredAt?: string | null }>(body, INTRO_LEARNED_API);
    setBusy(null);
    if (!r.ok) {
      setError(r.data.message ?? (r.data.error === "moved" ? "These rules changed since the page opened. Reload to see them." : "Couldn't do that. Try again."));
      return;
    }
    setPanel(null);
    setDone(after(r.data));
    await reload();
  }

  function openEdit(c: IntroChannelView) {
    setRules(c.rules.join("\n"));
    setExamples(c.examples.join("\n"));
    setPanel({ scope: c.scope, kind: "edit" });
  }

  return (
    <section id="learned-intros" aria-labelledby="learned-intros-h" className="scroll-mt-16 space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="learned-intros-h" className="text-base font-semibold">
            {INTRO_CARD_TITLE}
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{INTRO_CARD_LEAD}</p>
        </div>
        {admin ? (
          <div ref={menu.ref} className="relative">
            <button type="button" aria-label="More for what Vizzy learned from your intros" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} className="rounded-md p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-900">
              <MoreHorizontal size={16} aria-hidden />
            </button>
            {menu.open ? (
              <div role="menu" aria-label="What Vizzy learned from your intros" className={MENU}>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy !== null}
                  onClick={() => {
                    menu.close();
                    void act("pause", { op: view.paused ? "resume" : "pause" }, () => null);
                  }}
                  className={`${ITEM} flex items-center gap-2`}
                >
                  <Pause size={14} aria-hidden /> {view.paused ? "Resume intro learning" : "Pause intro learning"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {view.paused ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900">
          <span>{INTRO_PAUSED}</span>
          {admin ? (
            <button type="button" disabled={busy !== null} onClick={() => void act("pause", { op: "resume" }, () => null)} className={BTN}>
              Resume
            </button>
          ) : null}
        </div>
      ) : null}

      {view.channels.map((c) => (
        <div key={c.scope} className="space-y-2 border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm">{c.name}</strong>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${CHIP[c.state].tone}`}>{CHIP[c.state].text}</span>
            {c.versionLine ? <span className="text-xs text-neutral-500">{c.versionLine}</span> : null}
          </div>
          {c.rules.length ? (
            <ol className="list-decimal space-y-0.5 pl-5 text-sm">
              {c.rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ol>
          ) : null}
          {c.examples.map((e) => (
            <p key={e} className="border-l-2 border-neutral-200 pl-2 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
              {e}
            </p>
          ))}
          {c.checkLine ? <p className="text-xs text-neutral-500">{c.checkLine}</p> : null}
          {c.pendingLine ? <p className="text-xs text-neutral-500">{c.pendingLine}</p> : null}

          {c.notice ? (
            <div role="status" className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="font-medium">{c.notice.title}</p>
              <p className="text-xs">{c.notice.detail}</p>
              {admin ? (
                <div className="flex gap-2">
                  <button type="button" disabled={busy !== null} className={BTN} onClick={() => void act(`keep:${c.scope}`, { op: "keep", target: { scope: c.scope } }, () => ({ scope: c.scope, text: KEPT_DONE }))}>
                    {INTRO_KEEP}
                  </button>
                  <button type="button" disabled={busy !== null} className={PRIMARY} onClick={() => void act(`back:${c.scope}`, { op: "go_back", target: { scope: c.scope } }, (d) => ({ scope: c.scope, text: introBackToLine(d.restored ?? c.v - 1, d.restoredAt) }))}>
                    Go back
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {done?.scope === c.scope ? (
            <p role="status" className="text-xs text-neutral-600 dark:text-neutral-400">
              {done.text}
            </p>
          ) : null}

          {admin && (c.canUndo || c.canForget || c.history.length) ? (
            <div className="flex flex-wrap items-center gap-2">
              {c.canUndo ? (
                <button type="button" disabled={busy !== null} className={BTN} onClick={() => void act(`undo:${c.scope}`, { op: "undo", scope: c.scope }, (d) => ({ scope: c.scope, text: `Undone. ${introBackToLine(d.restored ?? 0, d.restoredAt)}` }))}>
                  {busy === `undo:${c.scope}` ? "Undoing…" : "Undo"}
                </button>
              ) : null}
              <button type="button" className={BTN} aria-expanded={panel?.scope === c.scope && panel.kind === "more"} onClick={() => setPanel(panel?.scope === c.scope && panel.kind === "more" ? null : { scope: c.scope, kind: "more" })}>
                More
              </button>
              {panel?.scope === c.scope && panel.kind === "more" ? (
                <span className="flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => openEdit(c)}>
                    Edit the rules
                  </button>
                  {c.canForget ? (
                    <button type="button" className={BTN} onClick={() => setPanel({ scope: c.scope, kind: "forget" })}>
                      Forget
                    </button>
                  ) : null}
                  {c.history.length ? (
                    <button type="button" className={BTN} onClick={() => setPanel({ scope: c.scope, kind: "history" })}>
                      History
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
          ) : admin ? (
            <button type="button" className={BTN} onClick={() => openEdit(c)}>
              Write rules
            </button>
          ) : null}

          {panel?.scope === c.scope && panel.kind === "edit" ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act(`edit:${c.scope}`, { op: "edit", scope: c.scope, rules: linesOf(rules), examples: linesOf(examples) }, () => ({ scope: c.scope, text: INTRO_SAVED }));
              }}
            >
              <label className="block space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
                <span>{INTRO_RULE_HELP}</span>
                <textarea value={rules} onChange={(e) => setRules(e.target.value)} rows={6} className="w-full rounded-md border border-neutral-300 bg-white p-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100" />
              </label>
              <label className="block space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
                <span>{INTRO_EXAMPLE_HELP}</span>
                <textarea value={examples} onChange={(e) => setExamples(e.target.value)} rows={3} className="w-full rounded-md border border-neutral-300 bg-white p-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100" />
              </label>
              <div className="flex gap-2">
                <button type="submit" disabled={busy !== null || linesOf(rules).length === 0} className={PRIMARY}>
                  {busy === `edit:${c.scope}` ? "Saving…" : "Save"}
                </button>
                <button type="button" className={BTN} onClick={() => setPanel(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          {panel?.scope === c.scope && panel.kind === "forget" ? (
            <div role="alertdialog" aria-label={`Forget ${c.name} rules`} className="space-y-2 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <p>{introForgetAsk(c.scope)}</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy !== null} className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50" onClick={() => void act(`forget:${c.scope}`, { op: "forget", scope: c.scope }, () => ({ scope: c.scope, text: INTRO_FORGOTTEN }))}>
                  {busy === `forget:${c.scope}` ? "Forgetting…" : "Forget"}
                </button>
                <button type="button" className={BTN} onClick={() => setPanel(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          {panel?.scope === c.scope && panel.kind === "history" ? (
            <ul className="space-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
              {c.history.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}

      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <p className="border-t border-neutral-200 pt-3 text-xs text-neutral-500 dark:border-neutral-800">{admin ? INTRO_CARD_FOOT : `${INTRO_CARD_FOOT} ${INTRO_MEMBER_LINE}`}</p>
    </section>
  );
}
