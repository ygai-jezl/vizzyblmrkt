"use client";

import { useEffect, useState } from "react";
import { addedText, LIST_MESSAGES, LIST_WORDS } from "@/lib/lists/words";
import { liveStages, type ListDefinition } from "@/lib/types/list";
import type { RecordFieldObject } from "@/lib/types/recordField";
import { api } from "../connect/api";
import { Banner, Button, inputClass } from "../connect/ui";
import { Modal } from "../email/Modal";
import { addEntries, errorWords, findCandidates, loadIndex, type Candidate, type IndexList, type ListSource } from "./listsApi";
import { PickButtons } from "./PickListDialog";
import { useDebounced } from "./useDebounced";

/**
 * Add to a list (piece E, admins): three ways in. Find by name; everyone in a team view, an idea's
 * sign-ups, a product's people or another list's stage, up to 2,000, resolved on the server; or
 * paste rows (the existing Paste a list, now with a list and a stage). Adding is safe to repeat:
 * someone already in the list is never added twice. Joining a list never adds marketing consent,
 * and no email goes to a list. Once it adds, it says what it added and shows Done alone, as the
 * Add to list dialog on People does.
 */

type Tab = "find" | "source" | "paste";

/**
 * The sheet's buttons, the Add to list dialog's own (PickButtons): Cancel and Add 2 people (or Add
 * people from a view or group, nothing to add on Paste rows), or once added, Done alone.
 */
export function AddSheetButtons({ object, tab, picked, canAdd, done, onClose, onAdd }: { object: RecordFieldObject; tab: Tab; picked: number; canAdd: boolean; done: boolean; onClose: () => void; onAdd: () => void }) {
  const addLabel = tab === "paste" ? null : tab === "find" ? LIST_WORDS.addN(object, picked) : LIST_WORDS.addSome(object);
  return <PickButtons done={done} canAdd={canAdd} addLabel={addLabel} onClose={onClose} onAdd={onAdd} />;
}
const tabClass = (active: boolean) => `rounded-md px-2.5 py-1 text-sm ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "hover:bg-neutral-100 dark:hover:bg-neutral-900"}`;
const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";

interface SourceChoice {
  key: string;
  label: string;
  hint: string;
  source: ListSource;
}

/** The sources a list can add from: team views, ideas and products for a people list; another list's stage for either. */
async function loadSources(list: ListDefinition): Promise<SourceChoice[]> {
  const out: SourceChoice[] = [];
  const [views, filters, index] = await Promise.all([
    list.object === "person" ? api<{ team?: Array<{ id: string; name: string }> }>("/api/admin/views") : null,
    list.object === "person" ? api<{ launches?: Array<{ id: string; name: string; count: number }>; products?: Array<{ id: string; name: string; count: number }> }>("/api/admin/audience/list/filters") : null,
    loadIndex(),
  ]);
  for (const v of (views?.ok ? views.data.team : null) ?? []) out.push({ key: `view:${v.id}`, label: `${LIST_WORDS.teamView}: ${v.name}`, hint: "", source: { kind: "view", viewId: v.id } });
  for (const l of (filters?.ok ? filters.data.launches : null) ?? []) out.push({ key: `idea:${l.id}`, label: `${LIST_WORDS.group}: ${l.name}`, hint: `${l.count.toLocaleString("en-GB")} people`, source: { kind: "idea", campaignId: l.id } });
  for (const p of (filters?.ok ? filters.data.products : null) ?? []) out.push({ key: `product:${p.id}`, label: p.name, hint: `${p.count.toLocaleString("en-GB")} people`, source: { kind: "group", tag: `product:${p.id}` } });
  const others: IndexList[] = index.ok ? index.data.lists.filter((l) => l.id !== list.key && l.object === list.object) : [];
  for (const l of others)
    for (const s of l.stages)
      out.push({ key: `stage:${l.id}:${s.id}`, label: `${LIST_WORDS.otherListStage}: ${s.label} in ${l.name}`, hint: `${s.count.toLocaleString("en-GB")}`, source: { kind: "list_stage", listId: l.id, stage: s.id } });
  return out;
}

export function AddToListSheet({ list, onClose, onAdded, onPaste }: { list: ListDefinition; onClose: () => void; onAdded: () => void; onPaste?: (stage: string | null) => void }) {
  const stages = liveStages(list);
  const [tab, setTab] = useState<Tab>("find");
  const [stage, setStage] = useState<string>(stages[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sources, setSources] = useState<SourceChoice[] | null>(null);
  const [source, setSource] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // Once added, the sheet shows what happened and a Done button: nothing to add twice.
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (tab === "source" && sources === null) void loadSources(list).then(setSources);
  }, [tab, sources, list]);

  // Find searches as you type, a moment after the last key, as People's search does.
  const typed = useDebounced(q.trim());
  useEffect(() => {
    if (!typed) {
      setFound(null);
      return;
    }
    let current = true;
    void findCandidates(list.key, typed).then((r) => {
      if (!current) return;
      if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
      setFound(r.data.candidates);
      setPicked(new Set());
    });
    return () => {
      current = false;
    };
  }, [typed, list.key]);

  async function add() {
    setBusy(true);
    setMsg(null);
    const chosen = sources?.find((s) => s.key === source);
    const r = await addEntries(list.key, tab === "find" ? { recordIds: [...picked], stage } : { source: chosen!.source, stage });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
    setMsg({ tone: "ok", text: `${addedText(list.object, r.data.added, r.data.already)}${r.data.capped ? ` ${LIST_MESSAGES.addCap}` : ""}` });
    setPicked(new Set());
    setFound((f) => (f ? f.map((c) => (picked.has(c.recordId) ? { ...c, alreadyIn: true } : c)) : f));
    setDone(true);
    onAdded();
  }

  const count = tab === "find" ? picked.size : source ? 1 : 0;
  return (
    <Modal open onClose={onClose} title={`Add to ${list.label}`}>
      <div className="space-y-4 text-sm">
        <div className="flex gap-1" role="tablist">
          {(
            [
              ["find", LIST_WORDS.findTab],
              ["source", LIST_WORDS.sourceTab],
              ...(onPaste ? [["paste", LIST_WORDS.pasteTab] as const] : []),
            ] as Array<readonly [Tab, string]>
          ).map(([t, text]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tabClass(tab === t)} onClick={() => setTab(t)}>
              {text}
            </button>
          ))}
        </div>

        {tab === "find" ? (
          <div className="space-y-2">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={LIST_WORDS.findHint} aria-label={LIST_WORDS.findTab} className={inputClass} />
            {found ? (
              <ul className="max-h-64 divide-y divide-neutral-100 overflow-y-auto rounded-md border border-neutral-200 dark:divide-neutral-900 dark:border-neutral-800">
                {found.length ? (
                  found.map((c) => (
                    <li key={c.recordId}>
                      <label className="flex items-center gap-2 px-2 py-1.5">
                        <input
                          type="checkbox"
                          disabled={c.alreadyIn}
                          checked={picked.has(c.recordId)}
                          onChange={(e) =>
                            setPicked((s) => {
                              const n = new Set(s);
                              if (e.target.checked) n.add(c.recordId);
                              else n.delete(c.recordId);
                              return n;
                            })
                          }
                        />
                        <span className="font-medium">{c.name ?? c.sub}</span>
                        <span className="text-xs text-neutral-500">{c.alreadyIn ? LIST_WORDS.alreadyIn : c.name ? c.sub : ""}</span>
                      </label>
                    </li>
                  ))
                ) : (
                  <li className="px-2 py-2 text-neutral-500">{LIST_WORDS.nobodyFound}</li>
                )}
              </ul>
            ) : null}
          </div>
        ) : tab === "source" ? (
          <div className="space-y-2">
            {sources === null ? (
              <p className="text-neutral-500">{LIST_WORDS.loading}</p>
            ) : (
              <select aria-label={LIST_WORDS.sourceTab} value={source} onChange={(e) => setSource(e.target.value)} className={inputClass}>
                <option value="">{LIST_WORDS.pickOne}</option>
                {sources.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                    {s.hint ? ` · ${s.hint}` : ""}
                  </option>
                ))}
              </select>
            )}
            <p className="text-xs text-neutral-500">{LIST_MESSAGES.addCap}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-neutral-600 dark:text-neutral-400">{LIST_WORDS.pasteHint}</p>
            <Button onClick={() => onPaste?.(stage || null)}>{LIST_WORDS.pasteTab}</Button>
          </div>
        )}

        <div className="space-y-1">
          <label className={label} htmlFor="add-stage">
            {LIST_WORDS.atStage}
          </label>
          <select id="add-stage" value={stage} onChange={(e) => setStage(e.target.value)} className={inputClass}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-neutral-500">{LIST_MESSAGES.consent}</p>
        {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
        <AddSheetButtons object={list.object} tab={tab} picked={picked.size} canAdd={!busy && !!count} done={done} onClose={onClose} onAdd={() => void add()} />
      </div>
    </Modal>
  );
}
