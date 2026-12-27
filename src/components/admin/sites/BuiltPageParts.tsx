"use client";

import { useState, type ReactNode } from "react";
import { useHydrated } from "@/components/auth/parts";
import { addressError } from "@/lib/sites/built/cardState";
import type { BuiltHosting } from "@/lib/sites/built/card";
import { BUILT_CARD_WORDS as W, builtLine, filesWords, sizeWords } from "@/lib/sites/built/words";
import { cleanSiteAddress, SITE_ADDRESS_MAX, siteAddressProblem } from "@/lib/types/siteAddress";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { Badge, Banner, Button, CopyField, inputClass } from "../connect/ui";
import { savedWhen } from "./DraftSaved";

/** The parts of Page from your editor (BuiltPageCard.tsx) that go with being live: the address, the preview, the versions and the question before each change. */

/** What a change does, asked before it's made. */
export function Ask({ title, lines, yes, busy, busyWords, tone = "primary", onYes, onNo }: { title: string; lines: string[]; yes: string; busy: boolean; busyWords?: string; tone?: "primary" | "danger"; onYes: () => void; onNo: () => void }) {
  return (
    <div role="dialog" aria-label={title} className="space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <h4 className="text-sm font-semibold">{title}</h4>
      {lines.map((line) => (
        <p key={line} className="break-words text-sm">
          {line}
        </p>
      ))}
      <div className="flex gap-2 pt-1">
        <Button tone={tone} disabled={busy} onClick={onYes}>
          {busy ? (busyWords ?? yes) : yes}
        </Button>
        <Button disabled={busy} onClick={onNo}>
          {W.cancel}
        </Button>
      </div>
    </div>
  );
}

const link = "break-all text-sm underline";

/** A time in the person's own clock, once the browser runs the page; the server doesn't know it. */
export function LocalTime({ say, iso }: { say: string; iso: string }): ReactNode {
  return useHydrated() ? builtLine(say, { when: savedWhen(iso, Date.now()) }) : null;
}

/**
 * The brand's address: a name to pick once, with one offered, or the address it has and Change.
 * `onSave` answers with what went wrong, or null.
 */
export function AddressRow({ hosting, canEdit, busy, onSave }: { hosting: Pick<BuiltHosting, "host" | "address" | "suggested">; canEdit: boolean; busy: boolean; onSave: (name: string) => Promise<string | null> }) {
  const { host, address, suggested } = hosting;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(address?.name ?? suggested);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    const typed = cleanSiteAddress(name);
    const wrong = siteAddressProblem(typed);
    if (wrong) return setProblem(addressError(wrong));
    setSaving(true);
    const said = await onSave(typed);
    setSaving(false);
    setProblem(said);
    if (!said) setOpen(false);
  }

  if (address && !open)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-yge-built-address="">
        <span className="font-medium">{W.address}</span>
        <span className="break-all">{address.origin}</span>
        {canEdit ? (
          <button
            type="button"
            className="underline disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              setName(address.name);
              setProblem(null);
              setOpen(true);
            }}
          >
            {W.addressChange}
          </button>
        ) : null}
      </div>
    );
  if (!canEdit) return <p className="text-sm text-neutral-500">{W.addressMember}</p>;
  return (
    <form
      className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"
      data-yge-built-address=""
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="block space-y-1">
        <span className="text-sm font-medium">{W.address}</span>
        {address ? null : <span className="block text-sm text-neutral-500">{W.addressPick}</span>}
        <span className="flex flex-wrap items-center gap-1 text-sm">
          <span className="text-neutral-500">https://</span>
          <input
            className={`${inputClass} max-w-56`}
            name="address"
            value={name}
            maxLength={SITE_ADDRESS_MAX}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={problem ? true : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
          />
          <span className="break-all text-neutral-500">.{host}</span>
        </span>
      </label>
      {problem ? <Banner tone="err">{problem}</Banner> : null}
      <p className="text-xs text-neutral-500">{W.addressKept}</p>
      <div className="flex gap-2">
        <Button type="submit" tone="primary" disabled={busy || saving}>
          {saving ? W.addressSaving : W.addressSave}
        </Button>
        {address ? (
          <Button disabled={saving} onClick={() => setOpen(false)}>
            {W.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** The open preview: its link, how long it works, and Close. */
export function PreviewRow({ preview, canEdit, busy, onClose }: { preview: NonNullable<BuiltHosting["preview"]>; canEdit: boolean; busy: boolean; onClose: () => void }) {
  return (
    <div className="space-y-2" data-yge-built-preview="">
      <CopyField label={W.previewLabel} value={preview.url} />
      <p className="text-sm text-neutral-500">
        <LocalTime say={W.previewLine} iso={preview.expiresAt} />
      </p>
      {preview.ofDraft ? null : <p className="text-sm">{W.previewOld}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <a href={preview.url} target="_blank" rel="noopener noreferrer" className={link}>
          {W.previewOpen}
        </a>
        {canEdit ? (
          <button type="button" className="text-sm underline disabled:opacity-50" disabled={busy} onClick={onClose}>
            {W.previewClose}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Every version published, newest first, with the live one marked and Restore on the others. */
export function VersionList({ versions, live, canRestore, busy, onRestore }: { versions: BuiltHosting["versions"]; live: number | null; canRestore: boolean; busy: boolean; onRestore: (n: number) => void }) {
  return (
    <div className="space-y-1">
      <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {versions.map((v) => {
          const facts = [filesWords(v.files), sizeWords(v.bytes), v.editor && builtLine(W.versionFrom, { editor: v.editor }), v.restoredFrom && builtLine(W.versionRestored, { n: String(v.restoredFrom) })];
          return (
            <li key={v.number} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-words">
                <span className="font-medium">{builtLine(W.version, { n: String(v.number) })}</span>
                <span className="text-neutral-500">
                  <LocalTime say=" · {when}" iso={v.publishedAt} />
                  {facts.filter(Boolean).map((f) => ` · ${f}`)}
                </span>
              </span>
              {v.number === live ? (
                <Badge tone="green">{W.liveBadge}</Badge>
              ) : canRestore ? (
                <Button disabled={busy} aria-label={`${W.restore} ${builtLine(W.version, { n: String(v.number) })}`} onClick={() => onRestore(v.number)}>
                  {W.restore}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-neutral-500">{builtLine(W.versionsKept, { most: String(BUILT_PAGE_LIMITS.versions) })}</p>
    </div>
  );
}
