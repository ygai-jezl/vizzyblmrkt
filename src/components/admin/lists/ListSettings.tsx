"use client";

import { useState } from "react";
import { STAGE_ROLE_LABEL, STAGE_ROLES, type StageRole } from "@/lib/lists/stages";
import { HOLDS, LIST_WORDS } from "@/lib/lists/words";
import { LIST_LIMITS, newListFieldId, newStageId, type ListDefinition, type ListStage } from "@/lib/types/list";
import { CURRENCY_CODE, FIELD_TYPE_LABEL, FIELD_TYPES, hasOptions, type FieldType, type RecordField } from "@/lib/types/recordField";
import { Banner, Button, inputClass } from "../connect/ui";
import { errorWords, saveList } from "./listsApi";

/**
 * List settings (piece E, admins): the name, what it is for, what it holds (fixed once made), who
 * sees it (everyone on the team until list access, piece M), the stages in board order each with
 * what it means, and the list's own fields from People's twelve types, a field's type fixed once
 * made. Stages, fields and options are archived, never deleted. Every save is a version in
 * Settings › History, from the version the form was opened at: a save made from an older copy
 * answers that the list changed.
 */

const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const row = "flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 px-2 py-1.5 dark:border-neutral-800";

type DraftField = RecordField & { optionText?: string };

/** The options typed for a new field, one a line or comma, as options with ids. Pure. */
export function optionsFrom(text: string, newId: () => string = newStageId): Array<{ id: string; label: string }> {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))].slice(0, 50).map((label) => ({ id: newId(), label: label.slice(0, 60) }));
}

/** A field's type tag, as on People's Data model (src/components/admin/audience/DataModel.tsx). */
const TYPE_TAG = "rounded border border-neutral-200 px-1.5 py-0.5 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400";

export function ListSettings({
  list,
  onSaved,
  onArchived,
  initial,
  draftId = null,
  justSaved = false,
}: {
  list: ListDefinition;
  /** This version was just saved here: the form opens again on it saying "Saved.", as Settings does. */
  justSaved?: boolean;
  onSaved: (list: ListDefinition) => void;
  onArchived: () => void;
  /** What a Vizzy draft filled in, over the list as it is (group 8). */
  initial?: { name?: string; description?: string | null; stages?: ListStage[]; fields?: RecordField[] } | null;
  /** The Vizzy draft the form was filled in from: closed once saved. */
  draftId?: string | null;
}) {
  const [name, setName] = useState(initial?.name ?? list.label);
  const [purpose, setPurpose] = useState(initial?.description ?? list.description ?? "");
  const [stages, setStages] = useState<ListStage[]>(initial?.stages ?? list.stage.options);
  const [fields, setFields] = useState<DraftField[]>(initial?.fields ?? list.fields);
  const [newStage, setNewStage] = useState("");
  const [nf, setNf] = useState<{ label: string; type: FieldType; options: string; currency: string }>({ label: "", type: "text", options: "", currency: "GBP" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const now = () => new Date().toISOString();

  const setStage = (id: string, patch: Partial<ListStage>) => setStages((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const moveStage = (i: number, by: -1 | 1) =>
    setStages((ss) => {
      const j = i + by;
      if (j < 0 || j >= ss.length) return ss;
      const next = [...ss];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const setField = (key: string, patch: Partial<DraftField>) => setFields((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f)));

  function addStage() {
    const text = newStage.trim().slice(0, LIST_LIMITS.nameChars);
    if (!text) return;
    setStages((ss) => [...ss, { id: newStageId(), label: text, role: "active", archivedAt: null }]);
    setNewStage("");
  }

  function addField() {
    const text = nf.label.trim().slice(0, 60);
    if (!text) return;
    const field: RecordField = {
      key: newListFieldId(),
      label: text,
      type: nf.type,
      object: list.object,
      ...(hasOptions(nf.type) ? { options: optionsFrom(nf.options) } : {}),
      ...(nf.type === "currency" ? { currency: CURRENCY_CODE.test(nf.currency) ? nf.currency : "GBP" } : {}),
      archivedAt: null,
      createdAt: now(),
      createdBy: null,
    };
    setFields((fs) => [...fs, field]);
    setNf({ label: "", type: "text", options: "", currency: nf.currency });
  }

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await saveList(list.key, {
      version: list.version,
      name,
      description: purpose.trim() || null,
      stages: stages.map((s) => ({ id: s.id, label: s.label, role: s.role, archivedAt: s.archivedAt ?? null })),
      fields: fields.map(({ optionText: _t, ...f }) => f),
      ...(draftId ? { draftId } : {}),
    });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
    // The page opens the form again on the saved version, with justSaved: it says "Saved." there.
    onSaved(r.data.list);
  }

  async function archive() {
    if (!window.confirm(LIST_WORDS.archiveConfirm(list.label))) return;
    setBusy(true);
    const r = await saveList(list.key, { version: list.version, archived: true });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorWords(r.data) });
    onArchived();
  }

  return (
    <div className="max-w-3xl space-y-5 text-sm">
      {draftId ? <Banner tone="info">{LIST_WORDS.draftBanner}</Banner> : null}
      <div className="space-y-1">
        <label className={label} htmlFor="ls-name">
          {LIST_WORDS.name}
        </label>
        <input id="ls-name" type="text" maxLength={LIST_LIMITS.nameChars} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </div>
      <div className="space-y-1">
        <label className={label} htmlFor="ls-purpose">
          {LIST_WORDS.purpose}
        </label>
        <textarea id="ls-purpose" rows={2} maxLength={LIST_LIMITS.descriptionChars} value={purpose} onChange={(e) => setPurpose(e.target.value)} className={inputClass} />
      </div>
      <p>
        <span className={label}>{LIST_WORDS.holds}</span> {HOLDS[list.object]} · <span className="text-neutral-500">{LIST_WORDS.fixedOnceMade}</span>
      </p>
      <fieldset className="space-y-1">
        <legend className={label}>{LIST_WORDS.whoSees}</legend>
        <label className="mr-4 inline-flex items-center gap-1.5">
          <input type="radio" checked readOnly /> {LIST_WORDS.everyoneOnTeam}
        </label>
        <label className="inline-flex items-center gap-1.5 text-neutral-400">
          <input type="radio" disabled /> {LIST_WORDS.onlySome} <span className="text-xs">· {LIST_WORDS.onlySomeHint}</span>
        </label>
      </fieldset>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          {LIST_WORDS.stagesTitle} <span className="font-normal text-neutral-500">· {LIST_WORDS.stagesHint}</span>
        </h3>
        <ul className="space-y-1.5">
          {stages.map((s, i) => (
            <li key={s.id} className={`${row} ${s.archivedAt ? "opacity-60" : ""}`}>
              <span className="flex flex-col">
                <button type="button" aria-label={`Move ${s.label} up`} onClick={() => moveStage(i, -1)} className="text-xs leading-none text-neutral-500">
                  ▲
                </button>
                <button type="button" aria-label={`Move ${s.label} down`} onClick={() => moveStage(i, 1)} className="text-xs leading-none text-neutral-500">
                  ▼
                </button>
              </span>
              <input aria-label="Stage name" value={s.label} maxLength={LIST_LIMITS.nameChars} onChange={(e) => setStage(s.id, { label: e.target.value })} className={`${inputClass} w-48`} />
              <select aria-label={`What ${s.label} means`} value={s.role} onChange={(e) => setStage(s.id, { role: e.target.value as StageRole })} className={`${inputClass} w-36`}>
                {STAGE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {STAGE_ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              <Button className="ml-auto" onClick={() => setStage(s.id, { archivedAt: s.archivedAt ? null : now() })}>
                {s.archivedAt ? LIST_WORDS.restoreItem : LIST_WORDS.archiveItem}
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <input aria-label={LIST_WORDS.addStage} placeholder={LIST_WORDS.addStage} value={newStage} maxLength={LIST_LIMITS.nameChars} onChange={(e) => setNewStage(e.target.value)} className={`${inputClass} w-64`} />
          <Button onClick={addStage}>+ {LIST_WORDS.addStage}</Button>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          {LIST_WORDS.fieldsTitle} <span className="font-normal text-neutral-500">· {LIST_WORDS.fieldsHint}</span>
        </h3>
        <ul className="space-y-1.5">
          {fields.map((f) => (
            <li key={f.key} className={`${row} ${f.archivedAt ? "opacity-60" : ""}`}>
              <input aria-label="Field name" value={f.label} maxLength={60} onChange={(e) => setField(f.key, { label: e.target.value })} className={`${inputClass} w-48`} />
              {/* The type as People's Data model shows it: its label in a tag, then its currency or options. */}
              <span className={TYPE_TAG}>{FIELD_TYPE_LABEL[f.type]}</span>
              {f.currency ? <span className="text-xs text-neutral-500">{f.currency}</span> : null}
              {f.options ? <span className="text-xs text-neutral-500">{LIST_WORDS.optionCount(f.options.filter((o) => !o.archivedAt).length)}</span> : null}
              <Button className="ml-auto" onClick={() => setField(f.key, { archivedAt: f.archivedAt ? null : now() })}>
                {f.archivedAt ? LIST_WORDS.restoreItem : LIST_WORDS.archiveItem}
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-2 rounded-md border border-dashed border-neutral-300 p-2 dark:border-neutral-700">
          <input aria-label="New field's name" placeholder="Field name" value={nf.label} maxLength={60} onChange={(e) => setNf({ ...nf, label: e.target.value })} className={`${inputClass} w-44`} />
          <select aria-label="New field's type" value={nf.type} onChange={(e) => setNf({ ...nf, type: e.target.value as FieldType })} className={`${inputClass} w-36`}>
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {FIELD_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
          {hasOptions(nf.type) ? (
            <input aria-label="Options" placeholder="Options, comma between" value={nf.options} onChange={(e) => setNf({ ...nf, options: e.target.value })} className={`${inputClass} w-56`} />
          ) : null}
          {nf.type === "currency" ? (
            <input aria-label="Currency" value={nf.currency} maxLength={3} onChange={(e) => setNf({ ...nf, currency: e.target.value.toUpperCase() })} className={`${inputClass} w-20`} />
          ) : null}
          <Button onClick={addField}>+ {LIST_WORDS.addField}</Button>
        </div>
        <p className="text-xs text-neutral-500">{LIST_WORDS.settingsFoot}</p>
      </section>

      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <div className="flex flex-wrap justify-between gap-2">
        <Button tone="danger" onClick={() => void archive()} disabled={busy}>
          {LIST_WORDS.archive}
        </Button>
        <span className="flex items-center gap-2">
          {justSaved && !busy ? <span className="text-xs text-green-600 dark:text-green-400">{LIST_WORDS.saved}</span> : null}
          <Button tone="primary" onClick={() => void save()} disabled={busy}>
            {LIST_WORDS.save}
          </Button>
        </span>
      </div>
    </div>
  );
}
