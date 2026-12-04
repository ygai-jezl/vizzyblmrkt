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
import { createList, errorWords, listHref, type IndexAnswer } from "./listsApi";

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
}: {
  room: IndexAnswer["room"];
  /** The investor board: its tab when set up, else where Set up for raising is; null when raising is off. */
  investors: { href: string } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [template, setTemplate] = useState<ListTemplateKey>("blank");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [object, setObject] = useState<RecordFieldObject>("person");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const atLimit = room && !room.ok ? room : null;
  const picked = LIST_TEMPLATES.find((t) => t.key === template)!;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await createList({ template, name: name.trim() || undefined, description: purpose.trim() || null, ...(picked.object ? {} : { object }) });
    setBusy(false);
    if (!r.ok) return setError(errorWords(r.data));
    onClose();
    router.push(listHref(r.data.list.key));
  }

  return (
    <Modal open onClose={onClose} title={LIST_WORDS.newList}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4 text-sm" aria-label={LIST_WORDS.newList} noValidate>
        {atLimit ? (
          <Banner tone="info">
            {atLimit.message}{" "}
            <Link href="/admin/account/billing" className="underline underline-offset-2">
              Plan and usage
            </Link>
          </Banner>
        ) : null}
        <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
        {picked.object ? (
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
