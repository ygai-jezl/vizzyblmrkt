"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { dayText, daysSince, listValueText } from "@/lib/lists/display";
import { LIST_MESSAGES, LIST_WORDS } from "@/lib/lists/words";
import { sameFieldValue, type FieldValue, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { Banner, Button, inputClass, Section } from "../connect/ui";
import { FieldInput } from "../audience/FieldsPanel";
import { addEntries, decideSuggestion, errorWords, listHref, loadRecordLists, moveEntry, removeEntry, setEntryValues, undoRemoval, type RecordListsAnswer } from "./listsApi";

/**
 * In lists (piece E), on a person's page under Fields and on a company: each list they are in with
 * its stage (admins change it here), days in stage, the list's own fields, and Remove from list,
 * with Undo for 10 seconds. Add to a list puts them in another. Lists never send: joining one adds
 * no consent and starts no email.
 */

const UNDO_MS = 10_000;

function ValueRow({ field, value, team, canEdit, onSave }: { field: RecordField; value: FieldValue | undefined; team: RecordListsAnswer["team"]; canEdit: boolean; onSave: (v: unknown) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<unknown>(value ?? null);
  const shown = listValueText(field, value, team);
  if (editing) {
    return (
      <span className="flex flex-col gap-1.5">
        <span className="text-xs text-neutral-500">{field.label}</span>
        <FieldInput field={field} value={value} team={team} onChange={setDraft} />
        <span className="flex gap-2">
          <Button
            tone="primary"
            disabled={sameFieldValue((value ?? null) as FieldValue | null, draft as FieldValue | null)}
            onClick={() => void onSave(draft).then(() => setEditing(false))}
          >
            {LIST_WORDS.save}
          </Button>
          <Button onClick={() => setEditing(false)}>{LIST_WORDS.cancel}</Button>
        </span>
      </span>
    );
  }
  return (
    <span className="text-xs">
      <span className="text-neutral-500">{field.label}</span> {shown ?? <span className="text-neutral-400">{LIST_WORDS.notSet}</span>}
      {canEdit ? (
        <button type="button" className="ml-1.5 text-neutral-500 underline underline-offset-2" onClick={() => setEditing(true)}>
          {LIST_WORDS.edit}
        </button>
      ) : null}
    </span>
  );
}

export function InLists({ object, recordId, onChanged }: { object: RecordFieldObject; recordId: string; onChanged?: () => void }) {
  const [data, setData] = useState<RecordListsAnswer | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [undo, setUndo] = useState<{ listId: string; entryId: string; event: string; name: string } | null>(null);
  const [adding, setAdding] = useState<{ listId: string; stage: string }>({ listId: "", stage: "" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    void loadRecordLists(object, recordId).then((r) => r.ok && setData(r.data));
  }, [object, recordId]);
  useEffect(() => load(), [load]);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

  if (!data) return null;
  const changed = () => {
    load();
    onChanged?.();
  };

  async function move(listId: string, entryId: string, to: string, from: string) {
    const r = await moveEntry(listId, entryId, to, from);
    setMsg(r.ok ? null : { tone: "err", text: r.data?.error === "stale" ? LIST_MESSAGES.stale : errorWords(r.data) });
    changed();
  }

  async function remove(listId: string, entryId: string, name: string) {
    const r = await removeEntry(listId, entryId);
    if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
    if (r.data.undo) {
      setUndo({ listId, entryId, event: r.data.undo, name });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setUndo(null), UNDO_MS);
    }
    changed();
  }

  async function putBack() {
    if (!undo) return;
    const r = await undoRemoval(undo.listId, undo.entryId, undo.event);
    setUndo(null);
    if (!r.ok) setMsg({ tone: "err", text: errorWords(r.data) });
    changed();
  }

  async function decide(id: string, decision: "confirm" | "dismiss" | "undo", rev: number) {
    const r = await decideSuggestion(id, decision, rev);
    setMsg(r.ok ? null : { tone: "err", text: r.data?.error === "stale" ? LIST_MESSAGES.stale : errorWords(r.data) });
    changed();
  }

  async function add() {
    if (!adding.listId) return;
    const r = await addEntries(adding.listId, { recordIds: [recordId], stage: adding.stage || null });
    if (!r.ok) setMsg({ tone: "err", text: errorWords(r.data) });
    setAdding({ listId: "", stage: "" });
    changed();
  }

  const target = data.lists.find((l) => l.id === adding.listId);
  return (
    <Section title={LIST_WORDS.inLists} description={LIST_MESSAGES.neverSends}>
      {undo ? (
        <p className="flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-sm dark:border-neutral-800">
          {LIST_WORDS.removed(undo.name)}
          <button type="button" className="underline underline-offset-2" onClick={() => void putBack()}>
            {LIST_WORDS.undo}
          </button>
        </p>
      ) : null}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {data.suggestions?.length ? (
        <ul className="space-y-1.5">
          {data.suggestions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-sm dark:border-violet-900 dark:bg-violet-950/30">
              <span className="text-xs font-medium text-violet-800 dark:text-violet-300">{LIST_WORDS.vizzySuggests}</span>
              <span>{s.state === "acted" ? LIST_WORDS.suggestionDone(s.to, s.list) : LIST_WORDS.suggestionLine(s.to, s.list, s.from)}</span>
              {data.canChange ? (
                <span className="ml-auto flex gap-2">
                  {s.state === "acted" ? (
                    <Button onClick={() => void decide(s.id, "undo", s.rev)}>{LIST_WORDS.undo}</Button>
                  ) : (
                    <>
                      <Button tone="primary" onClick={() => void decide(s.id, "confirm", s.rev)}>
                        {LIST_WORDS.confirm}
                      </Button>
                      <Button onClick={() => void decide(s.id, "dismiss", s.rev)}>{LIST_WORDS.dismiss}</Button>
                    </>
                  )}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {data.entries.length ? (
        <ul className="space-y-3">
          {data.entries.map((e) => {
            const live = e.list.stages.filter((s) => !s.archivedAt || s.id === e.stage);
            const fields = e.list.fields.filter((f) => !f.archivedAt);
            // An archived list: still in it, shown marked, read only (bring the list back to change it).
            const canChange = data.canChange && !e.archived;
            return (
              <li key={e.entryId} className="space-y-1.5 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link href={listHref(e.list.id)} className="font-medium hover:underline">
                    {e.list.name}
                  </Link>
                  {e.archived ? <span className="rounded border border-neutral-200 px-1.5 py-0.5 text-xs text-neutral-500 dark:border-neutral-800">{LIST_WORDS.archivedTag}</span> : null}
                  {canChange ? (
                    <select
                      aria-label={`${LIST_WORDS.stage} in ${e.list.name}`}
                      value={e.stage}
                      onChange={(ev) => void move(e.list.id, e.entryId, ev.target.value, e.stage)}
                      className={`${inputClass} w-auto py-0.5`}
                    >
                      {live.map((s) => (
                        <option key={s.id} value={s.id} disabled={!!s.archivedAt}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span>{e.list.stages.find((s) => s.id === e.stage)?.label ?? LIST_WORDS.noLongerInUse}</span>
                  )}
                  <span className="text-xs text-neutral-500">{LIST_WORDS.since(dayText(e.stageAt), daysSince(e.stageAt))}</span>
                  {canChange ? (
                    <button type="button" className="ml-auto text-xs text-neutral-500 underline underline-offset-2" onClick={() => void remove(e.list.id, e.entryId, e.list.name)}>
                      {LIST_WORDS.removeFromList}
                    </button>
                  ) : null}
                </div>
                {fields.length ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {fields.map((f) => (
                      <ValueRow
                        key={f.key}
                        field={f}
                        value={e.values[f.key]}
                        team={data.team}
                        canEdit={canChange}
                        onSave={async (v) => {
                          const r = await setEntryValues(e.list.id, e.entryId, { [f.key]: v });
                          if (!r.ok) setMsg({ tone: "err", text: errorWords(r.data) });
                          changed();
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-neutral-500">{LIST_WORDS.notInAny}</p>
      )}
      {data.canChange && data.lists.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={LIST_WORDS.chooseList} value={adding.listId} onChange={(e) => setAdding({ listId: e.target.value, stage: "" })} className={`${inputClass} w-auto`}>
            <option value="">{LIST_WORDS.addToList}</option>
            {data.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          {target ? (
            <select aria-label={LIST_WORDS.atStage} value={adding.stage} onChange={(e) => setAdding({ ...adding, stage: e.target.value })} className={`${inputClass} w-auto`}>
              {target.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          ) : null}
          <Button disabled={!adding.listId} onClick={() => void add()}>
            {LIST_WORDS.addToListShort}
          </Button>
        </div>
      ) : null}
      {data.canChange ? <p className="text-xs text-neutral-500">{LIST_MESSAGES.consent}</p> : null}
    </Section>
  );
}
