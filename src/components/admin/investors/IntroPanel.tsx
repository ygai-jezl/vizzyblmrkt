"use client";

import { useState } from "react";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { usePersonRefresh } from "@/components/admin/audience/personRefresh";
import type { IntroContext } from "@/lib/raise/said/introContext";
import { LINKEDIN_NOTE_MAX, gmailComposeUrl, mailtoUrl, withPrivacy } from "@/lib/raise/said/links";
import { INTRO_WORDS as W, saidMessage } from "@/lib/raise/said/words";

/**
 * The Intro panel on an investor's page (RAISE_REASONS_ENABLED, screen 1): pick a deck (this fund's
 * first, or make one for them), send by email or LinkedIn (LinkedIn only people are never emailed),
 * draft it with Vizzy, then open it in Gmail or the mail app, or copy it and open their profile.
 * YouGrow never sends it. I sent it records Stage, Last touch and Deck sent. Admins only.
 */

type Channel = "email" | "linkedin";
interface Draft {
  subject: string;
  body: string;
  privacyLine: string | null;
  to: string | null;
  profile: string | null;
  warm: string | null;
  drafted: boolean;
}

const BUTTON = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700";
const PRIMARY = "rounded-md border border-blue-700 bg-blue-700 px-3 py-1.5 text-sm text-white disabled:opacity-50";

async function post<T>(path: string, body: unknown): Promise<{ ok: boolean; data: T & { error?: string } }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T & { error?: string } };
  } catch {
    return { ok: false, data: { error: "network" } as T & { error?: string } };
  }
}

export function IntroPanel({ initial }: { initial: IntroContext }) {
  const shell = useShell();
  // I sent it changes Stage, Last touch and Deck sent: the page's Fields and timeline read them again.
  const refresh = usePersonRefresh();
  const [ctx, setCtx] = useState(initial);
  const [deckId, setDeckId] = useState(initial.decks[0]?.id ?? "");
  // A warm intro goes to whoever Route in names, by either channel, whatever the investor's own details.
  const warm = !!initial.routeIn;
  const can = (c: Channel) => warm || (c === "email" ? !!initial.email : !!initial.profile);
  const [channel, setChannel] = useState<Channel>(initial.email || warm ? "email" : "linkedin");
  const [privacy, setPrivacy] = useState(initial.fromPaste);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<null | "draft" | "copy" | "sent">(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const deck = ctx.decks.find((d) => d.id === deckId) ?? null;
  const fund = ctx.company?.name || ctx.firm;
  const hasFundDeck = !!fund && ctx.decks.some((d) => d.fund && d.fund.toLowerCase() === fund.toLowerCase());
  const full = draft ? withPrivacy(draft.body, draft.privacyLine) : "";

  async function makeDraft() {
    setBusy("draft");
    setNote(null);
    const r = await post<Draft>("/api/admin/raise/said/intro", { personId: ctx.personId, channel, privacy, ...(deckId ? { docId: deckId } : {}) });
    setBusy(null);
    if (r.ok) setDraft(r.data);
    else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  async function makeFundDeck() {
    if (!deckId || !fund) return;
    setBusy("copy");
    setNote(null);
    const r = await post<{ doc?: { id: string; title: string; version: number } }>(`/api/admin/raise/docs/${encodeURIComponent(deckId)}/copy`, { fund, ...(ctx.company ? { companyId: ctx.company.id } : {}) });
    setBusy(null);
    if (r.ok && r.data.doc) {
      const d = r.data.doc;
      setCtx({ ...ctx, decks: [{ id: d.id, title: d.title, version: d.version, fund }, ...ctx.decks], canMakeDeck: ctx.decks.length + 1 < 20 });
      setDeckId(d.id);
      setNote({ tone: "ok", text: W.madeForFund(fund) });
    } else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(channel === "email" && draft?.subject ? `${draft.subject}\n\n${full}` : full);
      setNote({ tone: "ok", text: W.copied });
    } catch {
      setNote({ tone: "error", text: saidMessage(undefined) });
    }
  }

  async function sentIt() {
    if (!deck) return;
    setBusy("sent");
    setNote(null);
    // No version: the server records the deck as it is now, also when Vizzy tuned it after this page loaded.
    const r = await post<{ stage?: string | null; deckSent?: string }>("/api/admin/raise/said/sent", { personId: ctx.personId, docId: deck.id });
    setBusy(null);
    if (r.ok) {
      setCtx({ ...ctx, deckSent: r.data.deckSent ?? ctx.deckSent });
      setNote({ tone: "ok", text: W.sent(r.data.stage ?? null) });
      refresh?.();
    } else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  const count = full.length;
  return (
    <section id="intro" aria-labelledby="intro-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 id="intro-h" className="text-sm font-semibold">
        {W.title}
      </h2>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-16 text-xs text-neutral-500">{W.deck}</span>
        {ctx.decks.length ? (
          <select aria-label={W.deck} value={deckId} onChange={(e) => setDeckId(e.target.value)} className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950">
            {ctx.decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} · v{d.version}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-neutral-500">{W.noDeck}</span>
        )}
        {fund && !hasFundDeck && deckId && ctx.canMakeDeck ? (
          <button type="button" className="text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy !== null} onClick={() => void makeFundDeck()}>
            {W.makeForFund}
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-16 text-xs text-neutral-500">{W.sendBy}</span>
        <div role="radiogroup" aria-label={W.sendBy} className="inline-flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700">
          {(["email", "linkedin"] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={channel === c}
              aria-disabled={!can(c)}
              disabled={!can(c)}
              onClick={() => {
                setChannel(c);
                setDraft(null);
              }}
              className={`px-3 py-1 disabled:opacity-40 ${channel === c ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : ""}`}
            >
              {c === "email" ? W.email : W.linkedin}
            </button>
          ))}
        </div>
        {warm ? (
          <span className="text-xs text-neutral-500">{W.warm(initial.routeIn!)}</span>
        ) : !ctx.email ? (
          <span className="text-xs text-neutral-500">{W.linkedinOnly}</span>
        ) : !ctx.profile ? (
          <span className="text-xs text-neutral-500">{W.noLinkedin}</span>
        ) : null}
      </div>
      {warm ? null : (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
          {W.privacy}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} disabled={busy !== null || !can(channel)} onClick={() => void makeDraft()}>
          {busy === "draft" ? W.drafting : draft ? W.redraft : W.draft}
        </button>
      </div>
      {draft ? (
        <div className="space-y-2">
          {draft.warm ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.warm(draft.warm)}</p> : null}
          {!draft.drafted ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.outline}</p> : null}
          {channel === "email" ? (
            <label className="block text-sm">
              <span className="text-xs text-neutral-500">{W.subject}</span>
              <input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
            </label>
          ) : null}
          <label className="block text-sm">
            <span className="text-xs text-neutral-500">{W.message}</span>
            <textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={channel === "email" ? 8 : 5} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
          </label>
          {draft.privacyLine ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{draft.privacyLine}</p> : null}
          {channel === "linkedin" ? <p className={`text-xs ${count > LINKEDIN_NOTE_MAX ? "text-red-700 dark:text-red-400" : "text-neutral-500"}`}>{count > LINKEDIN_NOTE_MAX ? W.tooLong(count) : W.count(count)}</p> : null}
          <div className="flex flex-wrap gap-2">
            {channel === "email" ? (
              <>
                <a className={BUTTON} href={gmailComposeUrl({ to: draft.to, subject: draft.subject, body: full })} target="_blank" rel="noopener noreferrer">
                  {W.gmail}
                </a>
                <a className={BUTTON} href={mailtoUrl({ to: draft.to, subject: draft.subject, body: full })}>
                  {W.mailApp}
                </a>
                <button type="button" className={BUTTON} onClick={() => void copy()}>
                  {W.copy}
                </button>
              </>
            ) : (
              <>
                <button type="button" className={BUTTON} onClick={() => void copy()}>
                  {W.copyMessage}
                </button>
                {draft.profile ? (
                  <a className={BUTTON} href={draft.profile} target="_blank" rel="noopener noreferrer">
                    {W.openProfile}
                  </a>
                ) : null}
              </>
            )}
            <button type="button" className={BUTTON} onClick={() => shell?.setVizzyOpen(true)}>
              {W.askVizzy}
            </button>
          </div>
          <p className="text-xs text-neutral-500">{W.never}</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-800">
        <button type="button" className={BUTTON} disabled={busy !== null || !deck || !ctx.setUp} onClick={() => void sentIt()}>
          {W.sentIt}
        </button>
        {ctx.deckSent ? (
          <span className="text-xs text-neutral-500">
            {W.deckSentNow}: {ctx.deckSent.replace(/\s*\(rd_[a-z0-9]{12}\)\s*$/, "")}
          </span>
        ) : null}
        {!ctx.setUp ? <span className="text-xs text-neutral-500">{saidMessage("setup_needed")}</span> : null}
      </div>
      {note ? (
        <p role={note.tone === "error" ? "alert" : "status"} className={`text-sm ${note.tone === "error" ? "text-red-700 dark:text-red-400" : "text-green-800 dark:text-green-300"}`}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
