"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LIST_TEMPLATES } from "@/lib/lists/templates";
import { HOLDS, LIST_MESSAGES, LIST_PLAN, LIST_WORDS, TEMPLATE_HINT } from "@/lib/lists/words";
import { LIST_LIMITS, type ListTemplateKey } from "@/lib/types/list";
import type { RecordFieldObject } from "@/lib/types/recordField";
import { Banner, Button, inputClass } from "../connect/ui";
import { Modal } from "../email/Modal";
import { addHref, createList, dismissDraft, errorWords, listHref, type IndexAnswer, type ListDraft } from "./listsApi";

/**
 * New list (piece E): five starting points, and Investors, which opens Set up for raising so there
 * is never a second investor board. Blank asks what the list holds; a starting point holds its own.
 * When the brand has as many lists in use as its plan keeps, the plan's notice shows and Make list
 * waits: it guides and never locks, and adding people or moving cards never stops at a limit.
 */

const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";

export function NewListDialog({
  room,
  investors,
  onClose,
  draft = null,
}: {
  room: IndexAnswer["room"];
  /** The investor board: its tab when set up, else where Set up for raising is; null when raising is off. */
  investors: { href: string } | null;
  onClose: () => void;
  /** A list Vizzy filled in (LISTS_VIZZY_ENABLED): its name, purpose, what it holds, stages and fields. */
  draft?: ListDraft | null;
}) {
  const router = useRouter();
  const [template, setTemplate] = useState<ListTemplateKey>("blank");
  const [name, setName] = useState(draft?.name ?? "");
  const [purpose, setPurpose] = useState(draft?.description ?? "");
  const [object, setObject] = useState<RecordFieldObject>(draft?.object ?? "person");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Saved, with why no card followed (a shortlist whose firms have nobody left, or the Raise kit gone). */
  const [saved, setSaved] = useState<{ key: string; label: string; notice: string } | null>(null);
  const atLimit = room && !room.ok ? room : null;
  const picked = LIST_TEMPLATES.find((t) => t.key === template)!;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fromDraft = draft ? { stages: draft.stages ?? undefined, fields: draft.fields ?? undefined, draftId: draft.id, object } : null;
    const r = await createList({ template: draft ? "blank" : template, name: name.trim() || undefined, description: purpose.trim() || null, ...(fromDraft ?? (picked.object ? {} : { object })) });
    setBusy(false);
    if (!r.ok) return setError(errorWords(r.data));
    // Made, but no card followed: say why here, then open the list.
    if (r.data.notice && !r.data.addCard) return setSaved({ key: r.data.list.key, label: r.data.list.label, notice: r.data.notice });
    onClose();
    // A shortlist's card opens straight away on the new list as its Add box: no trip to Review.
    router.push(r.data.addCard ? addHref(r.data.list.key, r.data.addCard) : listHref(r.data.list.key));
  }

  const openSaved = () => {
    if (!saved) return;
    onClose();
    router.push(listHref(saved.key));
  };

  if (saved) {
    return (
      <Modal open onClose={openSaved} title={LIST_WORDS.newList}>
        <div className="space-y-4 text-sm">
          <Banner tone="info">{saved.notice}</Banner>
          <div className="flex justify-end">
            <Button tone="primary" onClick={openSaved}>
              {LIST_WORDS.openList(saved.label)}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title={LIST_WORDS.newList}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4 text-sm" aria-label={LIST_WORDS.newList} noValidate>
        {draft ? (
          <div className="space-y-2">
            <Banner tone="info">{LIST_WORDS.draftBanner}</Banner>
            {draft.stages?.length ? (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                {LIST_WORDS.stagesTitle}: {draft.stages.map((s) => s.label).join(", ")}
              </p>
            ) : null}
            {draft.fields?.length ? (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                {LIST_WORDS.fieldsTitle}: {draft.fields.map((f) => f.label).join(", ")}
              </p>
            ) : null}
            <Button onClick={() => void dismissDraft(draft.id).then(onClose)}>{LIST_WORDS.dismiss}</Button>
          </div>
        ) : null}
        {atLimit ? (
          <Banner tone="info">
            {atLimit.message}{" "}
            <Link href="/admin/account/billing" className="underline underline-offset-2">
              Plan and usage
            </Link>
          </Banner>
        ) : null}
        <fieldset className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${draft ? "hidden" : ""}`}>
          <legend className={`${label} mb-1`}>{LIST_WORDS.startFrom}</legend>
          {LIST_TEMPLATES.map((t) => (
            <label
              key={t.key}
              className={`flex cursor-pointer flex-col rounded-md border p-2.5 ${template === t.key ? "border-neutral-900 dark:border-white" : "border-neutral-200 dark:border-neutral-800"}`}
            >
              <span className="flex items-center gap-2">
                <input type="radio" name="template" value={t.key} checked={template === t.key} onChange={() => setTemplate(t.key)} />
                <span className="font-medium">{t.label}</span>
              </span>
              <span className="pl-5 text-xs text-neutral-500">{TEMPLATE_HINT[t.key]}</span>
            </label>
          ))}
          {investors ? (
            <Link href={investors.href} onClick={onClose} className="flex flex-col rounded-md border border-dashed border-neutral-300 p-2.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
              <span className="font-medium">{LIST_WORDS.investors}</span>
              <span className="text-xs text-neutral-500">{LIST_WORDS.investorsHint}</span>
            </Link>
          ) : null}
        </fieldset>
        <div className="space-y-1">
          <label className={label} htmlFor="nl-name">
            {LIST_WORDS.name}
          </label>
          <input id="nl-name" type="text" maxLength={LIST_LIMITS.nameChars} placeholder={picked.label} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </div>
        <div className="space-y-1">
          <label className={label} htmlFor="nl-purpose">
            {LIST_WORDS.purpose}
          </label>
          <textarea id="nl-purpose" rows={2} maxLength={LIST_LIMITS.descriptionChars} value={purpose} onChange={(e) => setPurpose(e.target.value)} className={inputClass} />
        </div>
        {picked.object && !draft ? (
          <p className="text-xs text-neutral-500">
            {LIST_WORDS.holds}: {HOLDS[picked.object]} · {LIST_WORDS.fixedOnceMade}
          </p>
        ) : (
          <fieldset className="space-y-1">
            <legend className={label}>
              {LIST_WORDS.holds} · {LIST_WORDS.fixedOnceMade}
            </legend>
            {(["person", "company"] as const).map((o) => (
              <label key={o} className="mr-4 inline-flex items-center gap-1.5">
                <input type="radio" name="object" checked={object === o} onChange={() => setObject(o)} /> {HOLDS[o]}
              </label>
            ))}
          </fieldset>
        )}
        <p className="text-xs text-neutral-500">{LIST_MESSAGES.consent}</p>
        <p className="text-xs text-neutral-500">{LIST_PLAN.freeLine}</p>
        {error ? <Banner tone="err">{error}</Banner> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{LIST_WORDS.cancel}</Button>
          <Button tone="primary" type="submit" disabled={busy || !!atLimit}>
            {LIST_WORDS.makeList}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
