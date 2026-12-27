"use client";

import { useState } from "react";
import type { RoomChatRead } from "@/lib/raise/room/chat/adminApi";
import { BRAND_LINE_KEYS, ROOM_CHAT_LIMITS, type BrandLineKey, type RoomOutcome } from "@/lib/raise/room/chat/types";
import { BRAND_LINE_WORDS, DECLINE_KIND_WORDS, ROOM_CHAT_WORDS as W, ROOM_COUNTS_WORDS as N, roomChatMessage } from "@/lib/raise/room/chat/words";
import { DECLINE_KINDS } from "@/lib/raise/room/chat/types";
import { RAISE_FAQ_HREF, ROOM_CHAT_API } from "@/lib/raise/room/paths";

/**
 * Content › Raise kit › Room › Ask the room (ROOM_CHAT_ENABLED): on or off for the brand, what it
 * knows (the deck, Your story while it's on the room page, FAQ answers people wrote or accepted, the
 * room's item names and the brand map lines ticked here), the name a hand off gives, this month's
 * use, each investor's link on or off, and Try it as one of them. Members read it; admins change it.
 */

type TryResult = { question: string; outcome: RoomOutcome; reply: string; labels: string[] };

async function post<T>(body: unknown): Promise<{ ok: boolean; data: T & { error?: string } }> {
  try {
    const res = await fetch(ROOM_CHAT_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T & { error?: string } };
  } catch {
    return { ok: false, data: { error: "network" } as T & { error?: string } };
  }
}

const BUTTON = "rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-neutral-200 py-2 first:border-t-0 dark:border-neutral-800";

export function RoomChatPanel({ initial, isAdmin, brand }: { initial: RoomChatRead; isAdmin: boolean; brand: string }) {
  const [read, setRead] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [name, setName] = useState(initial.settings.name);
  const [tryAs, setTryAs] = useState<string>(initial.links[0]?.personId ?? "");
  const [question, setQuestion] = useState("");
  const [tried, setTried] = useState<TryResult | null>(null);
  const canEdit = isAdmin && read.included;

  async function change(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setSaved(false);
    const r = await post<RoomChatRead>(body);
    setBusy(false);
    if (r.ok && "settings" in r.data) {
      setRead(r.data);
      return true;
    }
    setError(roomChatMessage(r.data.error));
    return false;
  }

  function toggleLine(key: BrandLineKey) {
    const lines = read.settings.lines.includes(key) ? read.settings.lines.filter((k) => k !== key) : [...read.settings.lines, key];
    void change({ op: "settings", lines });
  }

  async function saveName() {
    if (await change({ op: "settings", name })) setSaved(true);
  }

  async function tryIt() {
    if (!question.trim()) return setError(roomChatMessage("empty"));
    setBusy(true);
    setError(null);
    setTried(null);
    const r = await post<{ result?: TryResult }>({ op: "try", personId: tryAs || null, question });
    setBusy(false);
    if (r.ok && r.data.result) setTried(r.data.result);
    else setError(roomChatMessage(r.data.error));
  }

  const tryName = read.links.find((l) => l.personId === tryAs)?.name ?? brand;

  return (
    <section aria-labelledby="room-chat-h" className="space-y-4 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 id="room-chat-h" className="text-base font-semibold">
            {W.title}{" "}
            <span className={`ml-1 rounded-full px-2 py-0.5 text-xs ${read.settings.on ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400"}`}>
              {read.settings.on ? W.on : W.off}
            </span>
          </h2>
          <p className="max-w-prose text-sm text-neutral-600 dark:text-neutral-400">{read.questions ? W.line : W.lineDirect}</p>
        </div>
        {canEdit ? (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void change({ op: "settings", on: !read.settings.on })}>
            {read.settings.on ? W.turnOff : W.turnOn}
          </button>
        ) : null}
      </div>
      {!read.included ? <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">{W.planNeeded}</p> : null}
      {read.included && !read.privacy ? <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">{W.privacyNeeded}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}

      <div>
        <h3 className="text-sm font-semibold">{W.knowsTitle}</h3>
        <ul className="mt-1 text-sm">
          <li className={ROW}>
            <span>
              {W.deck}
              <span className="block text-xs text-neutral-500">{W.deckLine}</span>
            </span>
            <span className="tabular-nums text-neutral-600 dark:text-neutral-400">
              {read.knows.deck ? `${W.deckOf(read.knows.deck.title, read.knows.deck.n)} · ${W.slides(read.knows.slides)}` : W.noDeck}
            </span>
          </li>
          <li className={ROW}>
            <label className="flex flex-wrap items-center gap-2">
              <span>{W.deckChoice}</span>
              <select
                value={read.settings.deckId ?? ""}
                disabled={!canEdit || busy}
                onChange={(e) => void change({ op: "settings", deckId: e.target.value || null })}
                className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
              >
                <option value="">{W.deckNone}</option>
                {read.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.kind})
                  </option>
                ))}
              </select>
            </label>
          </li>
          {read.knows.story ? (
            <li className={ROW}>
              <span>
                {W.story}
                <span className="block text-xs text-neutral-500">{W.storyLine}</span>
              </span>
            </li>
          ) : null}
          <li className={ROW}>
            <span>
              {W.faq}
              <span className="block text-xs text-neutral-500">{W.faqLine(read.knows.faqDrafts)}</span>
            </span>
            <a href={RAISE_FAQ_HREF} className="tabular-nums text-blue-700 underline dark:text-blue-300">
              {W.answers(read.knows.faqAnswers)}
            </a>
          </li>
          <li className={ROW}>
            <span>
              {W.room}
              <span className="block text-xs text-neutral-500">{W.roomLine}</span>
            </span>
            <span className="tabular-nums text-neutral-600 dark:text-neutral-400">{W.items(read.knows.roomItems)}</span>
          </li>
          <li className={ROW}>
            <span className="w-full sm:w-auto">
              {W.brand}
              <span className="block text-xs text-neutral-500">{W.brandLine}</span>
              <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {BRAND_LINE_KEYS.filter((k) => read.available.includes(k)).map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={read.settings.lines.includes(k)} disabled={!canEdit || busy} onChange={() => toggleLine(k)} />
                    {BRAND_LINE_WORDS[k]}
                  </label>
                ))}
              </span>
            </span>
            <span className="tabular-nums text-neutral-600 dark:text-neutral-400">{W.ticked(read.settings.lines.filter((k) => read.available.includes(k)).length, read.available.length)}</span>
          </li>
        </ul>
        <p className="mt-1 text-xs text-neutral-500">{W.never}</p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          <span className="text-xs text-neutral-500">{W.nameLabel}</span>
          <input
            value={name}
            maxLength={ROOM_CHAT_LIMITS.name}
            disabled={!canEdit}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            className="mt-1 block w-56 rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
          />
          <span className="text-xs text-neutral-500">{W.nameHint(brand)}</span>
        </label>
        {canEdit ? (
          <button type="button" className={BUTTON} disabled={busy || name.trim() === read.settings.name} onClick={() => void saveName()}>
            {W.save}
          </button>
        ) : null}
        {saved ? <span className="text-xs text-green-700 dark:text-green-400">{W.saved}</span> : null}
      </div>

      <div>
        <h3 className="text-sm font-semibold">{W.capsTitle}</h3>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.caps(read.used)}</p>
        {read.counts ? (
          <div className="space-y-0.5 pt-1 text-sm text-neutral-600 dark:text-neutral-400">
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{N.title}</h3>
            {read.counts.asked ? (
              <>
                <p>
                  {[N.asked(read.counts.asked), N.answered(read.counts.answered), N.notAnswered(read.counts.notAnswered), N.turnedDown(read.counts.turnedDown), N.overCap(read.counts.overCap)].join(" · ")}
                </p>
                {read.counts.turnedDown ? (
                  <p className="text-xs">
                    {DECLINE_KINDS.filter((k) => read.counts!.byKind[k])
                      .map((k) => N.byKind(DECLINE_KIND_WORDS[k], read.counts!.byKind[k]!))
                      .join(" · ")}
                  </p>
                ) : null}
                {read.counts.teamAnswered ? <p className="text-xs">{N.teamAnswered(read.counts.teamAnswered)}</p> : null}
                {read.counts.right || read.counts.wrong ? <p className="text-xs">{N.verdicts(read.counts.right, read.counts.wrong)}</p> : null}
              </>
            ) : (
              <p>{N.none}</p>
            )}
          </div>
        ) : null}
      </div>

      <div>
        <h3 className="text-sm font-semibold">{W.linksTitle}</h3>
        <p className="text-xs text-neutral-500">{W.linksLine}</p>
        {read.links.length ? (
          <ul className="mt-1 text-sm">
            {read.links.map((l) => (
              <li key={l.personId} className={ROW}>
                <span>{l.name}</span>
                <label className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={l.on} disabled={!canEdit || busy} onChange={() => void change({ op: "link", personId: l.personId, on: !l.on })} />
                  {l.on ? W.linkOn : W.linkOff}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{W.noLinks}</p>
        )}
      </div>

      {canEdit && read.links.length ? (
        <div className="space-y-2 rounded-md border border-dashed border-neutral-300 p-3 dark:border-neutral-700">
          <h3 className="text-sm font-semibold">{W.tryTitle(tryName)}</h3>
          <p className="text-xs text-neutral-500">{W.tryLine}</p>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-xs text-neutral-500">{W.tryAs}</span>
            <select value={tryAs} onChange={(e) => setTryAs(e.target.value)} className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950">
              {read.links.map((l) => (
                <option key={l.personId} value={l.personId}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <textarea
            aria-label={W.tryTitle(tryName)}
            value={question}
            maxLength={ROOM_CHAT_LIMITS.question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"
          />
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void tryIt()}>
            {W.tryAsk}
          </button>
          {tried ? (
            <div className="space-y-1 text-sm" aria-live="polite">
              <p className="text-xs text-neutral-500">{W.outcome(tried.outcome, read.questions)}</p>
              {tried.reply.split("\n").map((text, i) => (
                <div key={i}>
                  <p>{text}</p>
                  {tried.outcome === "answered" && tried.labels[i] ? <p className="text-xs text-neutral-500">{tried.labels[i]}</p> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
