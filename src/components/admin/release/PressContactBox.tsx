"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, inputClass } from "@/components/admin/connect/ui";
import { useAskToStay } from "@/components/admin/saving/leaving";
import { contactLine } from "@/lib/pressReleases/copy";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { PRESS_CONTACT_LIMITS as L, PressContactSchema, type PressContact } from "@/lib/types/pressDetails";
import { AT, useGoOn } from "./keyboard";

const NOBODY: PressContact = { name: "", email: "", phone: "" };
const PARTS = ["name", "email", "phone"] as const;

/** The press contact as its page has it, and how a change here is told. The page is asked for again then, so that Back never brings back somebody who was taken out. */
export function usePressContact(named: PressContact | null): [contact: PressContact | null, changed: (contact: PressContact | null) => void] {
  const router = useRouter();
  const [contact, setContact] = useState(named);
  useEffect(() => setContact(named), [named]);
  return [contact, (now) => (setContact(now), router.refresh())];
}

/**
 * Who the press can reach. It is kept once for the brand and never in a release, so changing it here
 * changes every copy made from now on. Only an admin may, and taking it out is always open to them.
 */
export function PressContactBox({
  workspaceId,
  contact,
  admin,
  canChange = true,
  onChange,
}: {
  /** The programme this page is in, which says whose contact it is. */
  workspaceId: string;
  contact: PressContact | null;
  admin: boolean;
  /** False with press releases off: it can only be taken out. */
  canChange?: boolean;
  onChange: (contact: PressContact | null) => void;
}) {
  const [draft, setDraft] = useState<PressContact | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const goOn = useGoOn(busy);
  const unsaved = draft !== null && PARTS.some((part) => draft[part].trim() !== (contact ?? NOBODY)[part]);
  useAskToStay(unsaved, unsaved ? W.leaveContact : null);

  async function send(method: "PUT" | "DELETE", body?: { contact: PressContact }): Promise<void> {
    goOn(AT.contact, AT.contactSave, AT.contactIs);
    setBusy(true);
    setProblem(null);
    const res = await fetch(`/api/admin/press-details?workspace=${encodeURIComponent(workspaceId)}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
    setBusy(false);
    // In another brand now, they may be no admin there.
    if (!res?.ok) return setProblem(res?.status === 404 || res?.status === 403 ? W.contactNotYours : W.contactNotSaved);
    setDraft(null);
    onChange(body?.contact ?? null);
  }
  function save(): void {
    const read = PressContactSchema.safeParse(draft);
    if (read.success) return void send("PUT", { contact: read.data });
    setProblem(read.error.issues.some(({ path }) => path[0] === "email") ? W.contactEmailWrong : W.contactNeeds);
  }
  const field = (part: keyof PressContact, label: string, type: "text" | "email" | "tel") => (
    <Field label={label}>
      <input type={type} value={draft?.[part] ?? ""} maxLength={L[part]} disabled={busy} autoFocus={part === "name"} className={`${inputClass} disabled:opacity-60`} onChange={(e) => setDraft({ ...(draft ?? NOBODY), [part]: e.target.value })} />
    </Field>
  );

  return (
    // Kept apart from the words, so Undo in its fields is their own.
    <section aria-label={W.contact} data-own-undo className="space-y-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
      <h3 className="text-xs text-neutral-600 dark:text-neutral-400">{W.contact}</h3>
      {draft ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {field("name", W.contactName, "text")}
            {field("email", W.contactEmail, "email")}
            {field("phone", W.contactPhone, "tel")}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button id={AT.contactSave} disabled={busy} onClick={save}>
              {W.contactSave}
            </Button>
            <Button disabled={busy} onClick={() => (goOn(AT.contact), setDraft(null), setProblem(null))}>
              {W.contactCancel}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span id={AT.contactIs} tabIndex={-1} className="text-base outline-none sm:text-[15px]">
            {contact ? contactLine(contact) : W.contactNone}
          </span>
          {admin && canChange ? <Button id={AT.contact} onClick={() => setDraft(contact ?? NOBODY)}>{contact ? W.contactChange : W.contactAdd}</Button> : null}
          {admin && contact ? (
            <Button disabled={busy} onClick={() => void send("DELETE")}>
              {W.contactRemove}
            </Button>
          ) : null}
        </div>
      )}
      <div role="status" className="text-xs text-red-700 dark:text-red-400">
        {problem}
      </div>
      <p className="text-xs text-neutral-500">
        {W.contactHint}
        {admin ? null : ` ${W.contactAdmin}`}
      </p>
    </section>
  );
}
