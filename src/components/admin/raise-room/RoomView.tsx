"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { DrivePicker } from "@/components/admin/connectors/DrivePicker";
import { CAP_TABLE_COPY, type CapTableItemLines } from "@/lib/raise/capTable/words";
import { ROOM_API, ROOM_CAP_TABLE_API } from "@/lib/raise/room/paths";
import type { RoomStoryRead } from "@/lib/raise/room/story/api";
import type { WaitingRoomChange } from "@/lib/raise/room/suggestions";
import { ROOM_GROUPS, ROOM_KITS, ROOM_STATUSES, ROOM_WHERE, opensFile, type RoomGroup, type RoomItemView, type RoomKit, type RoomStatus, type RoomView as Room, type RoomWhere } from "@/lib/raise/room/types";
import {
  ROOM_DRIVE_WORDS as DW,
  ROOM_GROUP_WORDS as G,
  ROOM_KIT_WORDS as K,
  ROOM_STATUS_WORDS as ST,
  ROOM_VIEWS_WORDS as VW,
  ROOM_VIZZY_WORDS as VZ,
  ROOM_WHERE_WORDS as WH,
  ROOM_WORDS as W,
  agoWords,
  checkedByDrive,
  fileCheckLines,
  fileLine,
  roomMessage,
  shortDay,
  viewsItemLines,
} from "@/lib/raise/room/words";
import { RoomStoryCard } from "./RoomStoryCard";

/**
 * Content › Raise kit › Room (RAISE_ROOM_ENABLED): the brand's data room checklist, grouped, with how
 * many items are ready. An admin sets each item's status, link, where it lives and a note, switches
 * the list between an investor round and a loan or grant, hides starter items and adds their own.
 * Members read it. Files stay in the brand's own tool: Open goes to the link.
 *
 * With RAISE_ROOM_VIZZY_ENABLED (`vizzy`), a suggestion Vizzy made in a chat waits under its item, with
 * Confirm and Dismiss for admins, and Ask Vizzy what's missing opens the chat.
 *
 * With Drive on (`drive`, isRoomDriveEnabled), an admin who signed in to a Google Drive and Slides
 * connection picks a file for an item in Google's Picker; the server keeps what Drive says. Under an
 * item with a picked file: its name, kind and edit date, when it was last checked (Check again for
 * admins), and what the check found (who can open it, the trash, or gone).
 *
 * With RAISE_ROOM_STORY_ENABLED (`story`), the brand's own introduction to the room page sits above the
 * list (RoomStoryCard).
 *
 * With RAISE_ROOM_VIEWS_ENABLED, under an item whose link is one of the brand's Papermark links: how
 * often and by how many people it was opened, and with personal data on the brand's own people who
 * opened it by name, then how many more; what the last try that couldn't finish found; when it was
 * checked, or Not checked yet, with Check again for admins.
 */

/** Pick from Drive on the Room tab: the admin's own Google Drive and Slides connections, and the server's time for "3 hours ago". */
export interface RoomDrive {
  mine: { id: string; label: string }[];
  now: string;
}

/** The label of a Pick from Drive button: the address only when the admin has more than one connection to pick with. */
export function pickLabel(mine: readonly { label: string }[], label: string): string {
  return mine.length > 1 ? DW.pickFrom(label) : DW.pick;
}

type Draft = { status: RoomStatus; link: string; where: RoomWhere | ""; note: string };

/** The fields a Save changes: only those that differ from the item as the page last read it. */
export function itemChanges(item: Pick<RoomItemView, "status" | "link" | "where" | "note">, draft: Draft): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (draft.status !== item.status) out.status = draft.status;
  if (draft.link.trim() !== (item.link ?? "")) out.link = draft.link.trim();
  if ((draft.where || null) !== item.where) out.where = draft.where || null;
  if (draft.note.trim() !== (item.note ?? "")) out.note = draft.note.trim();
  return out;
}

async function post(body: unknown): Promise<{ ok: boolean; room?: Room; suggestions?: WaitingRoomChange[]; error?: string }> {
  try {
    const res = await fetch(ROOM_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { room?: Room; suggestions?: WaitingRoomChange[]; error?: string };
    return { ok: res.ok, room: data.room, suggestions: data.suggestions, error: data.error };
  } catch {
    return { ok: false, error: "network" };
  }
}

const pill: Record<RoomStatus, string> = {
  ready: "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300",
  missing: "border border-dashed border-amber-600 text-amber-800 dark:text-amber-300",
  not_needed: "text-neutral-500",
};

/** The cap table's lines by the starter item each sits under (s_cap_table, s_option_pool, s_earlier_rounds). */
export function capLinesByItem(lines: CapTableItemLines): Record<string, string> {
  return Object.fromEntries(Object.entries(lines).filter(([, v]) => !!v).map(([k, v]) => [`s_${k}`, v as string]));
}

/** The starter items the cap table's lines sit under. */
export const CAP_ITEMS: readonly string[] = ["s_cap_table", "s_option_pool", "s_earlier_rounds"];

/**
 * The first cap item the room shows, or null. A hidden item doesn't count, and a list without any
 * (the funding list) has none: then the cap table isn't read at all.
 */
export function capItemShown(items: readonly Pick<RoomItemView, "id">[]): string | null {
  return items.find((i) => CAP_ITEMS.includes(i.id))?.id ?? null;
}

/**
 * The cap table's lines by item, asked for after the tab opens. None when the cap table is off for
 * the brand (404, or 403 for a plan without the Raise kit). A line about the whole read, such as too
 * many reads, a sign in that ended or a connection not given to members and Vizzy, sits under the
 * first cap item the room shows (`under`), and so does the line when the ask gets no answer it can
 * read (a 500, the network): never silence, whichever items are hidden.
 */
export async function loadCapLines(get: typeof fetch = fetch, under = "s_cap_table"): Promise<Record<string, string>> {
  const lost = { [under]: CAP_TABLE_COPY.roomLost };
  try {
    const res = await get(ROOM_CAP_TABLE_API, { headers: { accept: "application/json" } });
    if (!res.ok) return res.status === 403 || res.status === 404 ? {} : lost;
    const data = (await res.json()) as { state?: string; lines?: CapTableItemLines };
    if (!data.lines) return {};
    const lines = capLinesByItem(data.lines);
    const whole = lines.s_cap_table;
    if (data.state === "read" || !whole || under === "s_cap_table") return lines;
    const { s_cap_table: _moved, ...rest } = lines;
    return { ...rest, [under]: whole };
  } catch {
    return lost;
  }
}

/** Each item's waiting suggestion, by item id. */
export function waitingByItem(suggestions: readonly WaitingRoomChange[] | undefined): Map<string, WaitingRoomChange> {
  const out = new Map<string, WaitingRoomChange>();
  for (const s of suggestions ?? []) if (!out.has(s.itemId)) out.set(s.itemId, s);
  return out;
}

/** A refusal, with the item it is about, or null when it is about the whole room (the list, Add an item). */
export type RoomError = { text: string; itemId: string | null };

/**
 * What the tab does with an answer to a change: shows the room it came with, a refusal's too (a Check
 * again that couldn't finish keeps its try, a suggestion set aside shows what changed it), and the
 * refusal's message under the item it was about.
 */
export function afterAnswer(r: { ok: boolean; room?: Room; error?: string }, itemId: string | null): { room: Room | null; error: RoomError | null } {
  return { room: r.room ?? null, error: r.ok && r.room ? null : { text: roomMessage(r.error), itemId } };
}

/** The refusal to show at one place: under an item's row (its id) or under the list (null). */
export function errorAt(error: RoomError | null, at: string | null): string | null {
  return error && error.itemId === at ? error.text : null;
}

/**
 * An item's editor closes (Cancel, or Save with nothing to send): its refusal goes with the editor;
 * one about another item or the whole room stays.
 */
export function errorAfterClose(error: RoomError | null, itemId: string): RoomError | null {
  return error && error.itemId === itemId ? null : error;
}

export function RoomView({
  initial,
  granted,
  isAdmin,
  suggestions: initialSuggestions,
  vizzy = false,
  drive,
  now,
  views = false,
  viewsPeople = false,
  capTable = false,
  story,
}: {
  initial: Room;
  granted: boolean;
  isAdmin: boolean;
  /** Vizzy's suggestions waiting (RAISE_ROOM_VIZZY_ENABLED). */
  suggestions?: WaitingRoomChange[];
  /** RAISE_ROOM_VIZZY_ENABLED is on. */
  vizzy?: boolean;
  /** Pick from Drive (isRoomDriveEnabled): absent with Drive off. */
  drive?: RoomDrive;
  /** The server's time, for "2 days ago" before the page loads. */
  now?: string;
  /** Who opened a Papermark item's link (isRoomViewsEnabled): a Papermark item shows its check, or Not checked yet. */
  views?: boolean;
  /** Who opened a Papermark item's link names the brand's own people (isRoomViewsPeopleEnabled). */
  viewsPeople?: boolean;
  /** The cap table's lines under the Cap table, Option pool and Earlier rounds items (isRoomCapTableEnabled), read after the tab opens. */
  capTable?: boolean;
  /** Your story above the list (isRoomStoryEnabled): absent with it off, or when it couldn't be read. */
  story?: RoomStoryRead;
}) {
  const shell = useShell();
  const [room, setRoom] = useState(initial);
  const [suggestions, setSuggestions] = useState(initialSuggestions ?? []);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RoomError | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [addName, setAddName] = useState("");
  const [addGroup, setAddGroup] = useState<RoomGroup>("other");
  const canEdit = isAdmin && granted;
  // "3 hours ago" from the server's time first, so the page reads the same before and after it loads; the browser's after a change.
  const [nowMs, setNowMs] = useState(() => Date.parse(drive?.now ?? now ?? "") || 0);
  const mine = drive?.mine ?? [];

  // Vizzy saved a room suggestion in the chat: read the room and what waits again (its card's link
  // only changes the hash, so nothing reloads by itself).
  const reload = useCallback(async () => {
    try {
      const res = await fetch(ROOM_API, { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = (await res.json()) as { room?: Room; suggestions?: WaitingRoomChange[] };
      if (data.room) setRoom(data.room);
      if (data.suggestions) setSuggestions(data.suggestions);
    } catch {
      // The next change or reload shows it.
    }
  }, []);
  // The cap table is read live from the brand's tool after the tab opens, so the room shows at once,
  // and only while the room shows an item its lines sit under: no read for lines nobody sees.
  const [capLines, setCapLines] = useState<Record<string, string>>({});
  const capAt = capTable ? capItemShown(room.items) : null;
  useEffect(() => {
    if (!capAt) return;
    let gone = false;
    void loadCapLines(fetch, capAt).then((lines) => {
      if (!gone) setCapLines(lines);
    });
    return () => {
      gone = true;
    };
  }, [capAt]);

  const subscribe = shell?.onCanvasSaved ?? null;
  useEffect(() => {
    if (!subscribe || !vizzy) return;
    return subscribe((card) => {
      if (card.kind === "raise_room") void reload();
    });
  }, [subscribe, vizzy, reload]);

  /** `itemId`: the item the change is about, so a refusal shows under it and not at the foot of a long list. */
  async function change(body: Record<string, unknown>, itemId: string | null = null): Promise<boolean> {
    setBusy(true);
    setError(null);
    const r = await post(body);
    setBusy(false);
    // What waits comes back with every answer, a refusal too, so a line set aside goes at once.
    if (r.suggestions) setSuggestions(r.suggestions);
    // So does the room, with some refusals: shown with the refusal's message under it (afterAnswer).
    const next = afterAnswer(r, itemId);
    if (next.room) {
      setRoom(next.room);
      setNowMs(Date.now());
    }
    if (!next.error) return true;
    setError(next.error);
    return false;
  }

  function startEdit(item: RoomItemView) {
    setEditing(item.id);
    setDraft({ status: item.status, link: item.link ?? "", where: item.where ?? "", note: item.note ?? "" });
    setError(null);
  }

  async function saveEdit(item: RoomItemView) {
    if (!draft) return;
    // Only what was changed, so two admins editing one item don't undo each other's other fields.
    const body = itemChanges(item, draft);
    const ok = Object.keys(body).length ? await change({ op: "item", id: item.id, ...body }, item.id) : true;
    if (ok) {
      setEditing(null);
      setDraft(null);
      setError((e) => errorAfterClose(e, item.id));
    }
  }

  async function add() {
    if (!addName.trim()) return;
    if (await change({ op: "add", name: addName, group: addGroup })) setAddName("");
  }

  const waiting = vizzy ? waitingByItem(suggestions) : new Map<string, WaitingRoomChange>();
  const groups = ROOM_GROUPS.map((g) => ({ g, items: room.items.filter((i) => i.group === g) })).filter((x) => x.items.length);

  return (
    <section aria-labelledby="room-h" className="space-y-4">
      <div className="space-y-1">
        <h2 id="room-h" className="text-lg font-semibold">
          {W.title}
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.line}</p>
      </div>
      {!granted ? <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">{W.notIncluded}</p> : null}

      {story ? <RoomStoryCard initial={story} isAdmin={isAdmin} kit={room.kit} /> : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <b className="tabular-nums">{W.progress(room.ready, room.counted)}</b>
        <span className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800" aria-hidden="true">
          <span className="block h-full rounded-full bg-blue-600" style={{ width: `${room.counted ? Math.round((room.ready / room.counted) * 100) : 0}%` }} />
        </span>
        <label className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
          {W.kitLabel}
          {canEdit ? (
            <select
              className="rounded-md border border-neutral-300 px-2 py-1 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
              value={room.kit}
              disabled={busy}
              onChange={(e) => void change({ op: "kit", kit: e.target.value as RoomKit })}
            >
              {ROOM_KITS.map((k) => (
                <option key={k} value={k}>
                  {K[k]}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-neutral-900 dark:text-neutral-100">{K[room.kit]}</span>
          )}
        </label>
        {vizzy && granted && shell ? (
          <button type="button" className="rounded-md border border-neutral-300 px-3 py-1 text-sm dark:border-neutral-700" onClick={() => shell.ask(VZ.askPrompt)}>
            {VZ.ask}
          </button>
        ) : null}
      </div>

      <div className="rounded-md border border-neutral-200 dark:border-neutral-800">
        {groups.map(({ g, items }) => (
          <div key={g}>
            <h3 className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">{G[g]}</h3>
            <ul>
              {items.map((item) => (
                <li key={item.id} id={`room-${item.id}`} className="scroll-mt-20 border-t border-neutral-100 px-3 py-2 text-sm first:border-0 dark:border-neutral-900">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1">
                      <b className="font-medium">{item.name}</b>
                      {item.hint ? <span className="block text-xs text-neutral-500">{item.hint}</span> : null}
                      {item.note ? <span className="block text-xs text-neutral-600 dark:text-neutral-400">{item.note}</span> : null}
                    </span>
                    <span className={`rounded-full px-2 text-xs ${pill[item.status]}`}>{ST[item.status]}</span>
                    {item.where ? <span className="text-xs text-neutral-500">{WH[item.where]}</span> : null}
                    {opensFile(item) ? (
                      <a href={item.link ?? undefined} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-700 underline dark:text-blue-300">
                        {W.open}
                      </a>
                    ) : null}
                    {canEdit && editing !== item.id ? (
                      <button type="button" className="text-xs text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy} onClick={() => startEdit(item)}>
                        {W.edit}
                      </button>
                    ) : null}
                    {canEdit && drive && editing !== item.id
                      ? mine.map((c) => (
                          <DrivePicker
                            key={c.id}
                            connectionId={c.id}
                            label={pickLabel(mine, c.label)}
                            disabled={busy}
                            onPicked={(files) => void change({ op: "pick", id: item.id, connectionId: c.id, fileId: files[0]!.fileId }, item.id)}
                            onError={(text) => setError({ text, itemId: item.id })}
                          />
                        ))
                      : null}
                  </div>
                  {drive && item.file ? <FileLines file={item.file} nowMs={nowMs} busy={busy} canCheck={canEdit} onCheck={() => void change({ op: "check", id: item.id }, item.id)} /> : null}
                  {views && item.where === "papermark" && item.link ? (
                    <ViewsLines item={item} nowMs={nowMs} people={viewsPeople} busy={busy} canCheck={canEdit} onCheck={() => void change({ op: "views", id: item.id }, item.id)} />
                  ) : null}
                  {capLines[item.id] ? <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{capLines[item.id]}</p> : null}
                  {(() => {
                    const s = waiting.get(item.id);
                    if (!s) return null;
                    return (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-violet-50 px-2 py-1.5 text-xs text-violet-950 dark:bg-violet-950 dark:text-violet-100">
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{VZ.suggests(ST[s.status], s.note)}</span>
                          <span className="block text-violet-800 dark:text-violet-300">{VZ.fromChat(shortDay(s.at))}</span>
                        </span>
                        {/* Not while this item's editor is open: a later Save would put the draft's old values back. */}
                        {canEdit && editing !== item.id ? (
                          <span className="flex items-center gap-2">
                            <button type="button" className="rounded-md bg-violet-700 px-2.5 py-1 font-medium text-white disabled:opacity-50" disabled={busy} onClick={() => void change({ op: "suggestion", id: s.id, decision: "confirm" }, item.id)}>
                              {VZ.confirm}
                            </button>
                            <button type="button" className="rounded-md border border-violet-300 px-2.5 py-1 disabled:opacity-50 dark:border-violet-700" disabled={busy} onClick={() => void change({ op: "suggestion", id: s.id, decision: "dismiss" }, item.id)}>
                              {VZ.dismiss}
                            </button>
                          </span>
                        ) : null}
                      </div>
                    );
                  })()}
                  {canEdit && editing === item.id && draft ? (
                    <div className="mt-2 space-y-2 rounded-md border border-blue-300 p-3 dark:border-blue-800">
                      <fieldset className="flex flex-wrap items-center gap-3">
                        <legend className="sr-only">{W.status}</legend>
                        {ROOM_STATUSES.map((s) => (
                          <label key={s} className="flex items-center gap-1">
                            <input type="radio" name={`status-${item.id}`} checked={draft.status === s} onChange={() => setDraft({ ...draft, status: s })} />
                            {ST[s]}
                          </label>
                        ))}
                      </fieldset>
                      <label className="block">
                        <span className="text-xs text-neutral-500">{W.link}</span>
                        <input
                          type="url"
                          inputMode="url"
                          className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                          placeholder={W.linkPlaceholder}
                          value={draft.link}
                          onChange={(e) => setDraft({ ...draft, link: e.target.value })}
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs text-neutral-500">{W.where}</span>
                        <select
                          className="mt-1 block rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                          value={draft.where}
                          onChange={(e) => setDraft({ ...draft, where: e.target.value as RoomWhere | "" })}
                        >
                          <option value="">{W.wherePick}</option>
                          {ROOM_WHERE.map((w) => (
                            <option key={w} value={w}>
                              {WH[w]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-xs text-neutral-500">{W.note}</span>
                        <input
                          className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                          placeholder={W.notePlaceholder}
                          maxLength={200}
                          value={draft.note}
                          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <button type="button" className="rounded-md bg-blue-600 px-3 py-1 font-medium text-white disabled:opacity-50" disabled={busy} onClick={() => void saveEdit(item)}>
                          {W.save}
                        </button>
                        <button
                          type="button"
                          className="rounded-md border border-neutral-300 px-3 py-1 dark:border-neutral-700"
                          disabled={busy}
                          onClick={() => {
                            setEditing(null);
                            setDraft(null);
                            setError((e) => errorAfterClose(e, item.id));
                          }}
                        >
                          {W.cancel}
                        </button>
                        {item.custom ? (
                          <button type="button" className="ml-auto text-red-700 underline disabled:opacity-50 dark:text-red-400" disabled={busy} onClick={() => void change({ op: "remove", id: item.id }, item.id).then((ok) => ok && setEditing(null))}>
                            {W.remove}
                          </button>
                        ) : (
                          <button type="button" className="ml-auto text-neutral-600 underline disabled:opacity-50 dark:text-neutral-400" disabled={busy} onClick={() => void change({ op: "hide", id: item.id }, item.id).then((ok) => ok && setEditing(null))}>
                            {W.hide}
                          </button>
                        )}
                      </div>
                    </div>
                  ) : null}
                  {errorAt(error, item.id) ? (
                    <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">
                      {errorAt(error, item.id)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {room.hidden.length ? (
        <div className="text-sm">
          <button type="button" className="text-neutral-600 underline dark:text-neutral-400" aria-expanded={showHidden} onClick={() => setShowHidden((v) => !v)}>
            {W.hidden(room.hidden.length)}
          </button>
          {showHidden ? (
            <ul className="mt-2 space-y-1">
              {room.hidden.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2">
                  <span>{item.name}</span>
                  {canEdit ? (
                    <button type="button" className="text-xs text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy} onClick={() => void change({ op: "show", id: item.id })}>
                      {W.show}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex min-w-[200px] flex-1 flex-col">
            <span className="text-xs text-neutral-500">{W.addName}</span>
            <input className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" maxLength={80} value={addName} onChange={(e) => setAddName(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="text-xs text-neutral-500">{W.addGroup}</span>
            <select className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" value={addGroup} onChange={(e) => setAddGroup(e.target.value as RoomGroup)}>
              {ROOM_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {G[g]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="rounded-md border border-neutral-300 px-3 py-1 disabled:opacity-50 dark:border-neutral-700" disabled={busy || !addName.trim()} onClick={() => void add()}>
            {W.add}
          </button>
        </div>
      ) : !isAdmin ? (
        <p className="text-xs text-neutral-500">{W.memberNote}</p>
      ) : null}

      {canEdit && drive && !mine.length ? (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          {DW.connectOwnLead}{" "}
          <Link href="/admin/account/connections/browse" className="text-blue-700 underline dark:text-blue-300">
            {DW.connectOwnPage}
          </Link>
          .
        </p>
      ) : null}
      <p className="text-xs text-neutral-500">{W.filesStay}</p>
      {errorAt(error, null) ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {errorAt(error, null)}
        </p>
      ) : null}
    </section>
  );
}

/** Under an item with a picked file: its name, kind and edit date, the last check, and what it found. */
function FileLines({ file, nowMs, busy, canCheck, onCheck }: { file: NonNullable<RoomItemView["file"]>; nowMs: number; busy: boolean; canCheck: boolean; onCheck: () => void }) {
  const lines = fileCheckLines(file.check);
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      <p className="text-neutral-700 dark:text-neutral-300">{fileLine(file, nowMs)}</p>
      <p className="flex flex-wrap items-center gap-x-2 text-neutral-500">
        {checkedByDrive(file.check) ? <span>{DW.checked(agoWords(file.check.at, nowMs))}</span> : null}
        {canCheck ? (
          <button type="button" className="text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy} onClick={onCheck}>
            {DW.checkAgain}
          </button>
        ) : null}
      </p>
      {lines.map((line) => (
        <p key={line.text} className={line.warning ? "text-amber-800 dark:text-amber-300" : "text-neutral-600 dark:text-neutral-400"}>
          {line.warning ? <span aria-hidden="true">⚠ </span> : null}
          {line.text}
        </p>
      ))}
    </div>
  );
}

/** Under a Papermark item: what Papermark last said about its link, who opened it, what the last try found, and when, or Not checked yet. */
function ViewsLines({ item, nowMs, people, busy, canCheck, onCheck }: { item: Pick<RoomItemView, "views" | "viewsTried">; nowMs: number; people: boolean; busy: boolean; canCheck: boolean; onCheck: () => void }) {
  const { lines, when } = viewsItemLines(item, nowMs, people);
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      {lines.map((line, i) => (
        <p key={line} className={i === 0 ? "text-neutral-700 dark:text-neutral-300" : "text-neutral-600 dark:text-neutral-400"}>
          {line}
        </p>
      ))}
      <p className="flex flex-wrap items-center gap-x-2 text-neutral-500">
        {when.map((w) => (
          <span key={w}>{w}</span>
        ))}
        {canCheck ? (
          <button type="button" className="text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy} onClick={onCheck}>
            {VW.checkAgain}
          </button>
        ) : null}
      </p>
    </div>
  );
}
