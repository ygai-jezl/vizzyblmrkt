"use client";

import { useEffect, useRef, useState } from "react";
import { TERMS_RE } from "@/lib/raise/docs/checks";
import { ROOM_STORY_API } from "@/lib/raise/room/paths";
import type { RoomStoryRead, StoryDraft } from "@/lib/raise/room/story/api";
import { STORY_LIMITS, STORY_NUMBERS_BEFORE, STORY_PARTS, type StoryPartKey } from "@/lib/raise/room/story/types";
import type { StoryNumberView } from "@/lib/raise/room/story/view";
import { STORY_PART_WORDS as P, STORY_UK_REMINDER, STORY_WORDS as W, storyMessage } from "@/lib/raise/room/story/words";
import type { RoomKit } from "@/lib/raise/room/types";

/**
 * Content › Raise kit › Room › Your story (RAISE_ROOM_STORY_ENABLED): the short introduction above the
 * files on every investor's room page. It shows its first line, with the rest a click away, so the
 * room's list stays near the top; an admin opens it for a box for each part, filled from one of the
 * brand's decks if they like, and the deck's numbers to tick. Nothing reaches an investor until it is
 * saved and turned on, which asks first. A save and Turn on say which story this page showed, so words
 * another admin changed since are never saved over or put in front of investors unread. Members read it.
 */

const BUTTON = "rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-md bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";
const WARNING = "rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200";
const QUIET = "text-xs text-neutral-500";

/** What the boxes hold while an admin changes the story. */
export interface StoryForm {
  parts: Partial<Record<StoryPartKey, string>>;
  offered: StoryNumberView[];
  ticked: string[];
  deck: { id: string; n: number; title: string | null } | null;
  language: string | null;
}

/** The boxes as the saved story has them; empty when there is none for this list. */
export function formOf(read: Pick<RoomStoryRead, "kit" | "story" | "offered">): StoryForm {
  const s = read.story && read.story.kit === read.kit ? read.story : null;
  if (!s) return { parts: {}, offered: [], ticked: [], deck: null, language: null };
  return { parts: { ...s.parts }, offered: read.offered, ticked: s.ticked, deck: s.deck ? { id: s.deck.id, n: s.deck.n, title: s.deck.title } : null, language: s.language };
}

/** The boxes after Fill: every part is the deck's, and one it has nothing for is empty. */
export const formFromDraft = (d: StoryDraft): StoryForm => ({ parts: { ...d.parts }, offered: d.offered, ticked: d.ticked, deck: d.deck, language: d.language });

/** Tick or untick a number, never more than the page shows. */
export function toggled(ticked: readonly string[], id: string): string[] {
  if (ticked.includes(id)) return ticked.filter((x) => x !== id);
  return ticked.length < STORY_LIMITS.numbers ? [...ticked, id] : [...ticked];
}

/** What a save or a preview sends: the words, the ticked numbers by id and the deck version, never a figure. */
export function storyBody(kit: RoomKit, form: StoryForm) {
  return {
    kit,
    parts: Object.fromEntries(STORY_PARTS[kit].map((k) => [k, form.parts[k] ?? ""])),
    numbers: form.ticked,
    deck: form.deck ? { id: form.deck.id, n: form.deck.n } : null,
  };
}

/** Which story a page showed, for a save and Turn on; null when it showed none. */
export const seenOf = (story: RoomStoryRead["story"]) => (story ? { at: story.at, on: story.on } : null);

/** The deck Fill reads: the one picked, or the first when that one isn't offered (it has gone, or is for the other list). */
export const deckToFill = (decks: RoomStoryRead["decks"], picked: string) => (decks.some((d) => d.id === picked) ? picked : (decks[0]?.id ?? ""));

/** The line under the boxes a deck had nothing for, or null. */
export const missingLine = (missing: readonly StoryPartKey[]) => (missing.length ? W.emptyParts(missing.map((k) => P[k]).join(", ")) : null);

async function post<T>(body: unknown): Promise<{ ok: boolean; data: T & { error?: string } }> {
  try {
    const res = await fetch(ROOM_STORY_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T & { error?: string } };
  } catch {
    return { ok: false, data: { error: "network" } as T & { error?: string } };
  }
}

function Numbers({ list }: { list: readonly StoryNumberView[] }) {
  return (
    <ul className="mt-1 flex flex-wrap gap-2">
      {list.map((n) => (
        <li key={n.id} className="rounded-md border border-neutral-200 px-3 py-1.5 dark:border-neutral-800">
          <span className="block font-semibold tabular-nums">{n.display}</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">{n.words}</span>
          <span className={`block ${QUIET}`}>{n.from}</span>
        </li>
      ))}
    </ul>
  );
}

export function RoomStoryCard({ initial, isAdmin, kit }: { initial: RoomStoryRead; isAdmin: boolean; kit: RoomKit }) {
  const [read, setRead] = useState(initial);
  const [form, setForm] = useState<StoryForm | null>(null);
  const [docId, setDocId] = useState(initial.story?.deck?.id ?? "");
  const [missing, setMissing] = useState<readonly StoryPartKey[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const canEdit = isAdmin && read.included;

  const open = form !== null;
  const boxes = useRef(open);
  useEffect(() => {
    boxes.current = open;
  }, [open]);

  // The list above changed (an investor round, or a loan or a grant): read the story again for it.
  const shownKit = useRef(initial.kit);
  useEffect(() => {
    if (shownKit.current === kit) return;
    shownKit.current = kit;
    const lost = boxes.current;
    let gone = false;
    void fetch(ROOM_STORY_API, { headers: { accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<RoomStoryRead>) : null))
      .catch(() => null)
      .then((next) => {
        if (gone) return;
        setForm(null);
        setMissing([]);
        setConfirming(false);
        setPreview(null);
        // Not read, or the list moved on again: the card stays shut and says to reload.
        const shut = next?.kit !== kit;
        setNote(shut && lost ? W.boxesClosed : null);
        setError(shut ? storyMessage("wrong_kit") : lost ? W.boxesClosed : null);
        if (!next || shut) return;
        setRead(next);
        setDocId(next.story?.deck?.id ?? "");
      });
    return () => {
      gone = true;
    };
  }, [kit]);

  const saved = read.story && read.story.kit === read.kit ? read.story : null;
  const shown = form ?? formOf(read);
  const parts = STORY_PARTS[read.kit];
  /** Every part but the opening line, which the card always shows. */
  const rest = parts.filter((k) => k !== "what");
  const has = parts.some((k) => shown.parts[k]) || shown.ticked.length > 0;
  const fillFrom = deckToFill(read.decks, docId);
  const stale = saved?.deck && saved.deck.newest !== null && saved.deck.newest > saved.deck.n ? { n: saved.deck.n, newest: saved.deck.newest, id: saved.deck.id } : null;

  async function run<T>(body: unknown, then: (data: T) => void) {
    setBusy(true);
    setError(null);
    setNote(null);
    const r = await post<T>(body);
    setBusy(false);
    // The list changed while this was on its way: the card shows the new list's story, not this answer.
    if (shownKit.current !== kit) return;
    if (r.ok) then(r.data);
    else setError(storyMessage(r.data.error));
  }

  const fill = (id: string) =>
    run<{ draft: StoryDraft }>({ op: "fill", kit: read.kit, docId: id }, ({ draft }) => {
      setForm(formFromDraft(draft));
      setMissing(draft.missing);
      setDocId(id);
      setNote(W.filled);
      setPreview(null);
      setConfirming(false);
    });

  const save = () =>
    run<RoomStoryRead>({ op: "save", ...storyBody(read.kit, shown), seen: seenOf(read.story) }, (next) => {
      setRead(next);
      setForm(null);
      setMissing([]);
      setPreview(null);
      const s = next.story;
      setNote(!s || (!Object.values(s.parts).some(Boolean) && !s.ticked.length) ? W.savedEmpty : s.on ? W.savedLive : W.saved);
    });

  const turn = (on: boolean) =>
    run<RoomStoryRead>({ op: "on", kit: read.kit, on, seen: seenOf(read.story) }, (next) => {
      setRead(next);
      setConfirming(false);
    });

  const see = () => run<{ html: string }>({ op: "preview", ...storyBody(read.kit, shown) }, ({ html }) => setPreview(html));

  function openBoxes() {
    setForm(formOf(read));
    setMissing([]);
    setNote(null);
    setError(null);
    setConfirming(false);
    setPreview(null);
  }

  /** A change in the boxes. A look at the page from before it would show the old words, so it closes. */
  function change(next: StoryForm) {
    setForm(next);
    setPreview(null);
  }

  function close() {
    setForm(null);
    setMissing([]);
    setNote(null);
    setError(null);
    setPreview(null);
  }

  const on = !!saved?.on;
  const numbersAt = STORY_NUMBERS_BEFORE[read.kit];
  const full = shown.ticked.length >= STORY_LIMITS.numbers;
  /** The words name a valuation or terms on an investor round. The check reads English only. */
  const saysTerms = (words: string) => read.kit === "investor" && !shown.language && TERMS_RE.test(words);

  if (read.kit !== kit) {
    return (
      <section aria-labelledby="room-story-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
        <h3 id="room-story-h" className="text-base font-semibold">
          {W.title}
        </h3>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : (
          <p className={QUIET}>{W.reading}</p>
        )}
        {error && note ? <p className={QUIET}>{note}</p> : null}
      </section>
    );
  }

  return (
    <section aria-labelledby="room-story-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h3 id="room-story-h" className="text-base font-semibold">
            {W.title}{" "}
            <span className={`ml-1 rounded-full px-2 py-0.5 text-xs ${on ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400"}`}>{on ? W.on : W.off}</span>
          </h3>
          <p className="max-w-prose text-sm text-neutral-600 dark:text-neutral-400">{W.line}</p>
        </div>
        {canEdit && !form ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} disabled={busy} onClick={openBoxes}>
              {has ? W.change : W.write}
            </button>
            {has ? (
              <button type="button" className={BUTTON} disabled={busy} onClick={() => (on ? void turn(false) : setConfirming(true))}>
                {on ? W.turnOff : W.turnOn}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {read.story && read.story.kit !== read.kit ? <p className={WARNING}>{W.otherKit[read.story.kit]}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <p aria-live="polite" className={note ? "text-sm text-green-700 dark:text-green-400" : "sr-only"}>
        {note ?? ""}
      </p>

      {confirming && !on ? (
        <div role="group" aria-labelledby="room-story-confirm" className={`space-y-2 ${WARNING}`}>
          <p id="room-story-confirm" className="font-semibold">
            {W.confirmTitle}
          </p>
          <p>{W.confirmLinks(read.links)}</p>
          {read.kit === "investor" ? <p>{STORY_UK_REMINDER}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void turn(true)}>
              {W.confirm}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => setConfirming(false)}>
              {W.cancel}
            </button>
          </div>
        </div>
      ) : null}

      {form ? (
        <div className="space-y-3">
          {read.decks.length ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex flex-wrap items-center gap-2">
                <span className={QUIET}>{W.startFrom}</span>
                <select value={fillFrom} disabled={busy} onChange={(e) => setDocId(e.target.value)} className="max-w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950">
                  {read.decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {W.deckOption(d.title, d.n)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={BUTTON} disabled={busy} onClick={() => void fill(fillFrom)}>
                {W.fill}
              </button>
              {has ? <span className={QUIET}>{W.fillReplaces}</span> : null}
            </div>
          ) : (
            <p className={QUIET}>{W.noDecks[read.kit]}</p>
          )}
          {missingLine(missing) ? <p className={WARNING}>{missingLine(missing)}</p> : null}
          {form.language && read.kit === "investor" ? <p className={WARNING}>{W.termsUnread}</p> : null}
          {parts.map((k) => (
            <div key={k} className="space-y-3">
              {k === numbersAt && form.deck ? (
                <fieldset className="space-y-1">
                  <legend className="text-sm font-medium">{W.numbers}</legend>
                  {form.offered.length ? (
                    <>
                      <p className={QUIET}>{full ? W.numbersFull(STORY_LIMITS.numbers) : W.numbersLine(STORY_LIMITS.numbers)}</p>
                      <ul className="space-y-1 text-sm">
                        {form.offered.map((n) => {
                          const ticked = form.ticked.includes(n.id);
                          return (
                            <li key={n.id}>
                              <label className="flex flex-wrap items-baseline gap-x-2">
                                <input type="checkbox" checked={ticked} disabled={busy || (full && !ticked)} onChange={() => change({ ...form, ticked: toggled(form.ticked, n.id) })} />
                                <b className="tabular-nums">{n.display}</b>
                                <span>{n.words}</span>
                                <span className={QUIET}>{n.from}</span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      {form.offered.some((n) => form.ticked.includes(n.id) && saysTerms(n.words)) ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.terms}</p> : null}
                    </>
                  ) : (
                    <p className={QUIET}>{W.noNumbers}</p>
                  )}
                </fieldset>
              ) : null}
              <label className="block text-sm">
                <span className="font-medium">{P[k]}</span>
                <textarea
                  value={form.parts[k] ?? ""}
                  maxLength={STORY_LIMITS.part}
                  rows={2}
                  dir="auto"
                  lang={form.language ?? undefined}
                  disabled={busy}
                  onChange={(e) => change({ ...form, parts: { ...form.parts, [k]: e.target.value } })}
                  className="mt-1 block w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                />
              </label>
              {saysTerms(form.parts[k] ?? "") ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.terms}</p> : null}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void save()}>
              {W.save}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void see()}>
              {W.preview}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={close}>
              {W.cancel}
            </button>
            {on ? <span className={QUIET}>{W.liveNote}</span> : null}
          </div>
        </div>
      ) : has ? (
        <div className="space-y-2 text-sm">
          {shown.parts.what ? (
            <p dir="auto" lang={shown.language ?? undefined}>
              {shown.parts.what}
            </p>
          ) : null}
          {rest.some((k) => shown.parts[k]) || shown.ticked.length ? (
            <details>
              <summary className="cursor-pointer text-neutral-600 dark:text-neutral-400">{W.readAll}</summary>
              <dl className="mt-2 space-y-2">
                {rest.map((k) => (
                  <div key={k} className="space-y-2">
                    {k === numbersAt && shown.ticked.length ? (
                      <div>
                        <dt className={QUIET}>{W.numbers}</dt>
                        <dd>
                          <Numbers list={shown.offered.filter((n) => shown.ticked.includes(n.id))} />
                        </dd>
                      </div>
                    ) : null}
                    {shown.parts[k] ? (
                      <div>
                        <dt className={QUIET}>{P[k]}</dt>
                        <dd dir="auto" lang={shown.language ?? undefined}>
                          {shown.parts[k]}
                        </dd>
                      </div>
                    ) : null}
                  </div>
                ))}
              </dl>
            </details>
          ) : null}
          {stale ? (
            <p className="flex flex-wrap items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
              {W.stale(stale.n, stale.newest)}
              {canEdit ? (
                <button type="button" className={BUTTON} disabled={busy} onClick={() => void fill(stale.id)}>
                  {W.fillAgain}
                </button>
              ) : null}
            </p>
          ) : saved?.deck && (saved.deck.gone || saved.deck.title !== null) ? (
            <p className={QUIET}>{saved.deck.title === null ? W.deckGone : W.filledFrom(saved.deck.title, saved.deck.n)}</p>
          ) : null}
          {canEdit ? (
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void see()}>
              {W.preview}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.empty}</p>
      )}

      {preview !== null ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className={QUIET}>{W.previewNote}</span>
            <button type="button" className={BUTTON} onClick={() => setPreview(null)}>
              {W.closePreview}
            </button>
          </div>
          <iframe title={W.previewTitle} sandbox="" srcDoc={preview} className="h-[560px] w-full rounded-md border border-neutral-200 bg-white dark:border-neutral-800" />
        </div>
      ) : null}

      {read.included && !isAdmin ? <p className={QUIET}>{W.memberNote}</p> : null}
    </section>
  );
}
