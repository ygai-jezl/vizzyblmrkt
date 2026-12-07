"use client";

import { useEffect, useState } from "react";
import { addedText, LIST_MESSAGES, LIST_WORDS } from "@/lib/lists/words";
import type { RecordFieldObject } from "@/lib/types/recordField";
import { Banner, Button, inputClass } from "../connect/ui";
import { Modal } from "../email/Modal";
import { addEntries, errorWords, loadIndex, type IndexList, type ListSource } from "./listsApi";

/**
 * Add to list from People (piece E, admins): the people ticked on the list (up to 50), or everyone
 * in the group or team view it shows (up to 2,000, resolved on the server), into a list of people at
 * a stage. Safe to repeat; joining a list never adds consent and no email goes to a list.
 */
/**
 * An add dialog's buttons: Cancel and Add, or once added, Done alone. `addLabel` names the Add
 * button (Add to list unless given); null leaves it out, for a tab with nothing to add here.
 */
export function PickButtons({ done, canAdd, onClose, onAdd, addLabel = LIST_WORDS.addToListShort }: { done: boolean; canAdd: boolean; onClose: () => void; onAdd: () => void; addLabel?: string | null }) {
  return (
    <div className="flex justify-end gap-2">
      {done ? (
        <Button tone="primary" onClick={onClose}>
          {LIST_WORDS.done}
        </Button>
      ) : (
        <>
          <Button onClick={onClose}>{LIST_WORDS.cancel}</Button>
          {addLabel !== null ? (
            <Button tone="primary" disabled={!canAdd} onClick={onAdd}>
              {addLabel}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

export function PickListDialog({
  object,
  title,
  what,
  onClose,
  onAdded,
}: {
  object: RecordFieldObject;
  title: string;
  /** The ids ticked, or a source the server reads. */
  what: { recordIds: string[] } | { source: ListSource };
  onClose: () => void;
  onAdded?: () => void;
}) {
  const [lists, setLists] = useState<IndexList[] | null>(null);
  const [listId, setListId] = useState("");
  const [stage, setStage] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // Once added, the dialog shows what happened and a Done button: nothing to add twice.
  const [done, setDone] = useState(false);

  useEffect(() => {
    void loadIndex().then((r) => setLists(r.ok ? r.data.lists.filter((l) => l.object === object) : []));
  }, [object]);

  const list = lists?.find((l) => l.id === listId);
  async function add() {
    if (!list) return;
    setBusy(true);
    const r = await addEntries(list.id, { ...what, stage: stage || null });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
    setMsg({ tone: "ok", text: `${addedText(object, r.data.added, r.data.already)}${r.data.capped ? ` ${LIST_MESSAGES.addCap}` : ""}` });
    setDone(true);
    onAdded?.();
  }

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-3 text-sm">
        {lists === null ? (
          <p className="text-neutral-500">{LIST_WORDS.loading}</p>
        ) : lists.length ? (
          <>
            <select aria-label={LIST_WORDS.chooseList} value={listId} onChange={(e) => (setListId(e.target.value), setStage(""))} className={inputClass}>
              <option value="">{LIST_WORDS.chooseList}</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            {list ? (
              <select aria-label={LIST_WORDS.atStage} value={stage} onChange={(e) => setStage(e.target.value)} className={inputClass}>
                {list.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {LIST_WORDS.atStage}: {s.label}
                  </option>
                ))}
              </select>
            ) : null}
          </>
        ) : (
          <p className="text-neutral-500">{LIST_WORDS.empty}</p>
        )}
        {"source" in what ? <p className="text-xs text-neutral-500">{LIST_MESSAGES.addCap}</p> : null}
        <p className="text-xs text-neutral-500">{LIST_MESSAGES.consent}</p>
        {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
        <PickButtons done={done} canAdd={!!list && !busy} onClose={onClose} onAdd={() => void add()} />
      </div>
    </Modal>
  );
}
