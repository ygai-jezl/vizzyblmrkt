"use client";

import { useMemo, useState } from "react";
import { usePersonRefresh } from "@/components/admin/audience/personRefresh";
import { day } from "@/components/admin/people/format";
import { gmailComposeUrl, mailtoUrl } from "@/lib/raise/said/links";
import { ROOM_HREF, ROOM_LINKS_API, ROOM_SENT_API } from "@/lib/raise/room/paths";
import { ROOM_SEND_WORDS as W, ROOM_VIEWS_WORDS, ROOM_WORDS, agoWords, durationWords, roomSendMessage } from "@/lib/raise/room/words";
import type { RoomSendContext } from "@/lib/raise/room/sendApi";
import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";
import { SEND_CHECK_WORDS } from "@/lib/raise/ready/checkWords";
import { ROOM_CHAT_WORDS } from "@/lib/raise/room/chat/words";

/**
 * Send the room on a person (RAISE_ROOM_LINKS_ENABLED): their own room link (make it, copy it,
 * switch it off or make a new one), a short note with the link and what is still on its way (Open in
 * Gmail, the mail app, or Copy; YouGrow never sends it), and I sent it, which sets Room shared and
 * Last touch to today. Admins only: the page passes this only for an admin.
 */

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

export function RoomSendPanel({ initial }: { initial: RoomSendContext }) {
  const refresh = usePersonRefresh();
  const [ctx, setCtx] = useState(initial);
  const [confirm, setConfirm] = useState<null | "off" | "new">(null);
  const [dropQuestions, setDropQuestions] = useState(false);
  const [busy, setBusy] = useState<null | "link" | "sent">(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const draft = useMemo(() => (ctx.link ? { subject: W.subject(ctx.brand || null), body: W.body(ctx.firstName, ctx.link, ctx.gaps) } : null), [ctx]);
  const [body, setBody] = useState(draft?.body ?? "");
  const [subject, setSubject] = useState(draft?.subject ?? "");

  async function link(op: "make" | "new" | "off") {
    setBusy("link");
    setNote(null);
    setConfirm(null);
    const r = await post<{ link?: string | null }>(ROOM_LINKS_API, { op, personId: ctx.personId, ...(op === "off" && ctx.askOn && dropQuestions ? { deleteQuestions: true } : {}) });
    setDropQuestions(false);
    setBusy(null);
    if (!r.ok) return setNote({ tone: "error", text: roomSendMessage(r.data.error) });
    const next = { ...ctx, link: r.data.link ?? null };
    setCtx(next);
    if (next.link) {
      setSubject(W.subject(ctx.brand || null));
      setBody(W.body(ctx.firstName, next.link, ctx.gaps));
    } else setNote({ tone: "ok", text: W.off });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote({ tone: "ok", text: W.copied });
    } catch {
      setNote({ tone: "error", text: roomSendMessage(undefined) });
    }
  }

  async function sentIt() {
    setBusy("sent");
    setNote(null);
    const r = await post<{ roomShared?: string }>(ROOM_SENT_API, { personId: ctx.personId });
    setBusy(null);
    if (!r.ok) return setNote({ tone: "error", text: roomSendMessage(r.data.error) });
    setCtx({ ...ctx, roomShared: r.data.roomShared ?? ctx.roomShared });
    setNote({ tone: "ok", text: W.sent });
    refresh?.();
  }

  return (
    <section id="room" aria-labelledby="room-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="room-h" className="text-sm font-semibold">
          {W.title}
        </h2>
        <span className="text-xs text-neutral-500">
          {ROOM_WORDS.progress(ctx.ready, ctx.counted)} · {ctx.gaps.length ? W.gaps(ctx.gaps.length) : W.allReady}
        </span>
        <a href={ROOM_HREF} className="text-xs text-blue-700 underline dark:text-blue-300">
          {ROOM_WORDS.title}
        </a>
      </div>
      <p className="text-xs text-neutral-500">{W.line}</p>
      {/* Only beside a link: that is when there is something to send, and when Raise kit shows the card this opens. */}
      {ctx.link && ctx.check ? (
        <p className="text-sm">
          {ctx.check}{" "}
          <a href={RAISE_KIT_HREF} className="text-blue-700 underline dark:text-blue-300">
            {SEND_CHECK_WORDS.send.see}
          </a>
        </p>
      ) : null}
      {ctx.opened.length ? (
        <p className="text-sm">
          {ROOM_VIEWS_WORDS.personOpened(ctx.opened.map((o) => ROOM_VIEWS_WORDS.personItem(o.item, agoWords(o.at, Date.parse(ctx.now)), durationWords(o.seconds))).join(", "))}
        </p>
      ) : null}

      {ctx.link ? (
        <div className="space-y-2">
          <label className="block text-sm">
            <span className="text-xs text-neutral-500">{W.link}</span>
            <input readOnly value={ctx.link} onFocus={(e) => e.currentTarget.select()} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-950" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={() => void copy(ctx.link!)}>
              {W.copyLink}
            </button>
            {confirm ? (
              <>
                {confirm === "off" && ctx.askOn ? (
                  <label className="flex w-full items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={dropQuestions} onChange={(e) => setDropQuestions(e.target.checked)} />
                    {ROOM_CHAT_WORDS.deleteQuestions}
                  </label>
                ) : null}
                <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void link(confirm)}>
                  {confirm === "off" ? W.switchOffSure : W.newLinkSure}
                </button>
                <button type="button" className={BUTTON} onClick={() => setConfirm(null)}>
                  {W.cancel}
                </button>
              </>
            ) : (
              <>
                <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => setConfirm("off")}>
                  {W.switchOff}
                </button>
                <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => setConfirm("new")}>
                  {W.newLink}
                </button>
              </>
            )}
          </div>
          <label className="block text-sm">
            <span className="text-xs text-neutral-500">{W.draftLabel}</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
          </label>
          <textarea aria-label={W.draftLabel} value={body} onChange={(e) => setBody(e.target.value)} rows={7} className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950" />
          <div className="flex flex-wrap gap-2">
            <a className={BUTTON} href={gmailComposeUrl({ to: ctx.email, subject, body })} target="_blank" rel="noopener noreferrer">
              {W.gmail}
            </a>
            <a className={BUTTON} href={mailtoUrl({ to: ctx.email, subject, body })}>
              {W.mailApp}
            </a>
            <button type="button" className={BUTTON} onClick={() => void copy(`${subject}\n\n${body}`)}>
              {W.copy}
            </button>
          </div>
          <p className="text-xs text-neutral-500">{W.never}</p>
        </div>
      ) : (
        <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void link("make")}>
          {W.make}
        </button>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-800">
        <button type="button" className={BUTTON} disabled={busy !== null || !ctx.link || !ctx.setUp} onClick={() => void sentIt()}>
          {W.sentIt}
        </button>
        {ctx.roomShared ? (
          <span className="text-xs text-neutral-500">
            {W.sharedOn}: {day(`${ctx.roomShared}T12:00:00.000Z`, "UTC")}
          </span>
        ) : null}
        {!ctx.setUp ? <span className="text-xs text-neutral-500">{roomSendMessage("setup_needed")}</span> : null}
      </div>
      {note ? (
        <p role={note.tone === "error" ? "alert" : "status"} className={`text-sm ${note.tone === "error" ? "text-red-700 dark:text-red-400" : "text-green-800 dark:text-green-300"}`}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
