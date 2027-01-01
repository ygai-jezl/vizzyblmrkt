"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { useSignInAgain } from "@/components/admin/LogoutButton";
import type { KeysScreen } from "@/lib/work/keys/screen";
import { KEYS_PAGE_COPY, MAKE_KEY_AFTER_SIGN_IN, signInFresh } from "@/lib/work/keys/screenWords";
import { defaultPermissions, isBuilderKeyApp, isSessionApp, permissionsAllowed, WORK_KEY_ACCESS, WORK_KEY_ACCESS_LABEL, WORK_KEY_APP_LABEL, WORK_KEY_APPS, WORK_KEY_LIMITS, workKeyAppLabel, type WorkKeyAccess, type WorkKeyApp, type WorkKeyPermission } from "@/lib/work/keys/types";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import { TRANSCRIPT_COPY, transcriptTurnOnForWords } from "@/lib/work/sessions/transcriptWords";
import type { TranscriptsRow } from "@/lib/work/sessions/page";
import { workCall, workErrorText } from "../api";
import { WorkDialog } from "../WorkDialog";
import { KeyShownOnce } from "./KeyShownOnce";

/**
 * Make a Work key (K's Work slice, plan section 9, screens 1b, 1c, 1d and 10): its name, its app,
 * its access, when it expires and, for Claude Code that writes back, Record coding sessions; then
 * the key shown once with the lines that connect the app. Making
 * one needs a sign in in the last 10 minutes; older, the dialog asks the person to sign in again,
 * which signs them out and opens sign in, coming back to Work keys with this dialog open. Where the
 * organisation keeps no transcripts, the dialog says why, and an owner can turn them on from here,
 * because a key made before never keeps them. The brand is the one the person is in, worked out on
 * the server. The key lives only in this dialog's state, and goes when it closes.
 */

type Facts = Pick<KeysScreen["page"], "sees" | "waits" | "writeBack" | "readOnly" | "expiryDays" | "defaultExpiryDays"> & {
  /** Rules are suggested from recorded chats' summaries: said beside Record coding sessions. */
  learnsRules?: boolean;
  /** YouGrow's tools for your editor are on: the Sites tick and the Antigravity app show. */
  sites?: boolean;
  /** YouGrow inside Base44's AI is on: the Base44 app shows, with its Products tick. */
  base44?: boolean;
  /** YouGrow inside Lovable's AI is on: the Lovable app shows, with its Products tick. */
  lovable?: boolean;
  /** SITES_MORE_EDITORS_ENABLED is on: the VS Code app shows, and Cursor goes by its new name. */
  moreEditors?: boolean;
  /** The organisation's transcripts row: a key may keep them only while it keeps them, in a region with a bucket. */
  transcripts?: (Pick<TranscriptsRow, "keysMayKeep" | "keyHint"> & Partial<Pick<TranscriptsRow, "name" | "keyOff" | "turnOnHere">>) | null;
};

export interface MakeKeyForm {
  name: string;
  app: WorkKeyApp;
  access: WorkKeyAccess;
  expiresInDays: number;
  /** Record coding sessions: on unless the person turns it off. */
  sessions?: boolean;
  /** Keep full transcripts: on unless the person turns it off, where the organisation keeps them. */
  transcripts?: boolean;
  /** What the key opens, once the person changed it; until then it follows the app. */
  permissions?: WorkKeyPermission[];
}

/**
 * What a key opens while the Sites tools are on: what the person ticked of what its app may open,
 * else its app's default: Sites alone for an Antigravity key (building a page needs no more; Work is
 * a tick away), Sites and Products for an app builder's key, and Work alone for the rest. Null while they're
 * off, when keys open Work as before.
 */
export function permissionsFor(form: Pick<MakeKeyForm, "app" | "permissions">, sites: boolean | undefined): WorkKeyPermission[] | null {
  if (!sites) return null;
  if (form.permissions) return permissionsAllowed(form.app).filter((p) => form.permissions!.includes(p));
  return defaultPermissions(form.app);
}

/**
 * The apps a key can be made for: Antigravity only while the Sites tools are on, Base44 and Lovable
 * only while their own tools are, VS Code only while SITES_MORE_EDITORS_ENABLED is (website builder 8).
 */
export function appsFor(sites: boolean | undefined, base44?: boolean, moreEditors?: boolean, lovable?: boolean): WorkKeyApp[] {
  const needs: Partial<Record<WorkKeyApp, boolean>> = { antigravity: true, base44: base44 === true, lovable: lovable === true, vscode: moreEditors === true };
  return WORK_KEY_APPS.filter((a) => needs[a] === undefined || (sites === true && needs[a]));
}

/** What each tick says: Products names the app builder the key is for. */
const opensLabel = (app: WorkKeyApp, p: WorkKeyPermission): string =>
  p === "work" ? KEYS_PAGE_COPY.opensWork : p === "sites" ? KEYS_PAGE_COPY.opensSites : app === "lovable" ? KEYS_PAGE_COPY.opensProductsLovable : KEYS_PAGE_COPY.opensProducts;

/** A key keeps transcripts only when it records sessions, is Claude Code's, and the organisation keeps them (decision S15). */
export function transcriptsFor(form: Pick<MakeKeyForm, "app" | "access" | "sessions" | "transcripts" | "permissions">, facts: Pick<Facts, "writeBack" | "transcripts">): boolean | null {
  return form.app === "claude_code" && recordsFor(form, facts.writeBack) === true && facts.transcripts?.keysMayKeep ? form.transcripts !== false : null;
}

/**
 * Only a Claude Code or Antigravity key that opens Work and writes back records coding sessions
 * (decision S15). An Antigravity key opens Sites alone until Work is ticked.
 */
export function recordsFor(form: Pick<MakeKeyForm, "app" | "access" | "sessions" | "permissions">, writeBack: boolean): boolean | null {
  const opens = form.permissions ?? defaultPermissions(form.app);
  if (!opens.includes("work")) return null;
  return isSessionApp(form.app) && accessFor(form, writeBack).access === "read_write" ? form.sessions !== false : null;
}

/** The access a key gets: a script, and every key where the plan connects read only, reads only. */
export function accessFor(form: Pick<MakeKeyForm, "app" | "access">, writeBack: boolean): { access: WorkKeyAccess; fixed: boolean } {
  if (!writeBack || form.app === "script") return { access: "read", fixed: true };
  return { access: form.access, fixed: false };
}

function Choice<T extends string | number>({ legend, value, options, onChange, disabled = false }: { legend: string; value: T; options: Array<{ id: T; label: ReactNode }>; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label
            key={String(o.id)}
            className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm ${value === o.id ? "border-neutral-900 font-medium dark:border-white" : "border-neutral-300 dark:border-neutral-700"} ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <input type="radio" className="sr-only" checked={value === o.id} onChange={() => onChange(o.id)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The form's fields and lines. Exported for its test. */
export function MakeKeyFields({
  facts,
  form,
  onChange,
  onTurnOn,
  turning = false,
}: {
  facts: Facts;
  form: MakeKeyForm;
  onChange: (f: MakeKeyForm) => void;
  /** An owner turns transcripts on for the organisation from here (only offered where turnOnHere). */
  onTurnOn?: () => void;
  turning?: boolean;
}) {
  const { access, fixed } = accessFor(form, facts.writeBack);
  const records = recordsFor(form, facts.writeBack);
  const keeps = transcriptsFor(form, facts);
  const opens = permissionsFor(form, facts.sites);
  // What it sees and where its asks wait are both about Work, so a key that doesn't open Work says neither.
  const lines: ReactNode[] = opens === null || opens.includes("work") ? [facts.sees, ...(access === "read_write" ? [facts.waits] : [])] : [];
  return (
    <div className="space-y-4">
      <label className="block space-y-1">
        <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{KEYS_PAGE_COPY.name}</span>
        <input
          type="text"
          required
          maxLength={WORK_KEY_LIMITS.name}
          placeholder={KEYS_PAGE_COPY.namePlaceholder}
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          className={inputClass}
        />
      </label>
      <Choice legend={KEYS_PAGE_COPY.app} value={form.app} options={appsFor(facts.sites, facts.base44, facts.moreEditors, facts.lovable).map((a) => ({ id: a, label: a === "script" ? KEYS_PAGE_COPY.scriptApp : isBuilderKeyApp(a) ? <>{WORK_KEY_APP_LABEL[a]} <BetaTag /></> : workKeyAppLabel(a, facts.moreEditors === true) }))} onChange={(app) => onChange({ ...form, app, permissions: undefined })} />
      <Choice
        legend={KEYS_PAGE_COPY.access}
        value={access}
        disabled={fixed}
        options={[...WORK_KEY_ACCESS].reverse().map((a) => ({ id: a, label: WORK_KEY_ACCESS_LABEL[a] }))}
        onChange={(a) => onChange({ ...form, access: a })}
      />
      {opens !== null ? (
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{KEYS_PAGE_COPY.opens}</legend>
          {permissionsAllowed(form.app).map((p) => (
            <label key={p} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={opens.includes(p)}
                onChange={(e) => onChange({ ...form, permissions: e.target.checked ? [...opens, p] : opens.filter((x) => x !== p) })}
              />
              <span>{opensLabel(form.app, p)}</span>
            </label>
          ))}
          {opens.length === 0 ? <p className="text-xs text-red-700 dark:text-red-400">{KEYS_PAGE_COPY.opensNone}</p> : null}
        </fieldset>
      ) : null}
      {fixed ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{!facts.writeBack && facts.readOnly ? facts.readOnly.dialog : KEYS_PAGE_COPY.scriptReadOnly}</p> : null}
      <Choice legend={KEYS_PAGE_COPY.expires} value={form.expiresInDays} options={facts.expiryDays.map((d) => ({ id: d, label: `${d} days` }))} onChange={(d) => onChange({ ...form, expiresInDays: d })} />
      {records !== null ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={records} onChange={(e) => onChange({ ...form, sessions: e.target.checked })} />
          <span>
            <span className="font-medium">{SESSION_COPY.record}</span>
            <span className="block text-xs text-neutral-500 dark:text-neutral-400">{form.app === "antigravity" ? SESSION_COPY.recordHintAntigravity : `${SESSION_COPY.recordHint}${facts.learnsRules ? ` ${SESSION_COPY.recordRules}` : ""}`}</span>
          </span>
        </label>
      ) : null}
      {records === true && keeps === null && facts.transcripts?.keyOff ? (
        <div className="space-y-2 rounded-md border border-neutral-200 px-3 py-2.5 text-sm dark:border-neutral-800">
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{facts.transcripts.keyOff}</p>
          {facts.transcripts.turnOnHere && onTurnOn && facts.transcripts.name ? (
            <Button disabled={turning} onClick={onTurnOn}>
              {turning ? TRANSCRIPT_COPY.saving : transcriptTurnOnForWords(facts.transcripts.name)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {keeps !== null ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={keeps} onChange={(e) => onChange({ ...form, transcripts: e.target.checked })} />
          <span>
            <span className="font-medium">{TRANSCRIPT_COPY.keyTick}</span>
            <span className="block text-xs text-neutral-500 dark:text-neutral-400">{facts.transcripts?.keyHint}</span>
          </span>
        </label>
      ) : null}
      {lines.length > 0 ? (
        <ul className="space-y-1 text-sm text-neutral-600 dark:text-neutral-400">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type Step = { kind: "form" } | { kind: "sign_in" } | { kind: "shown"; token: string; app: WorkKeyApp; records: boolean; opens: WorkKeyPermission[] };

export function MakeKeyDialog({ open, onClose, facts: given, freshUntil, urls }: { open: boolean; onClose: (made: boolean) => void; facts: Facts; freshUntil: string | null; urls: KeysScreen["urls"] }) {
  const router = useRouter();
  const signInAgain = useSignInAgain(MAKE_KEY_AFTER_SIGN_IN);
  // The transcripts row as an owner just turned it on here, until the page's own refresh lands.
  const [row, setRow] = useState<TranscriptsRow | null>(null);
  const [turning, setTurning] = useState(false);
  const facts: Facts = row ? { ...given, transcripts: row } : given;
  // The page mounts a new dialog each time it opens, so a sign in that went stale is seen at once.
  const [step, setStep] = useState<Step>(() => (signInFresh(freshUntil, new Date()) ? { kind: "form" } : { kind: "sign_in" }));
  const [form, setForm] = useState<MakeKeyForm>({ name: "", app: "claude_code", access: facts.writeBack ? "read_write" : "read", expiresInDays: facts.defaultExpiryDays });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    const { access } = accessFor(form, facts.writeBack);
    const r = await workCall<{ key: string; record: { app: WorkKeyApp; records?: boolean; opens?: WorkKeyPermission[] } }>("/keys", "POST", {
      name: form.name.trim(),
      app: form.app,
      access,
      expiresInDays: form.expiresInDays,
      sessions: recordsFor(form, facts.writeBack) === true,
      transcripts: transcriptsFor(form, facts) === true,
      ...(permissionsFor(form, facts.sites) ? { permissions: permissionsFor(form, facts.sites) } : {}),
    });
    setBusy(false);
    // The hook's line shows only when the server kept recording on: the plan may have changed since the page loaded.
    // The lines add the servers the key opens, as the server kept them (website builder 8).
    if (r.ok && typeof r.data.key === "string") return setStep({ kind: "shown", token: r.data.key, app: r.data.record?.app ?? form.app, records: typeof r.data.record?.records === "boolean" ? r.data.record.records : recordsFor(form, facts.writeBack) === true, opens: Array.isArray(r.data.record?.opens) ? r.data.record.opens : (permissionsFor(form, facts.sites) ?? ["work"]) });
    if (r.data?.error === "sign_in_again") return setStep({ kind: "sign_in" });
    setError(workErrorText(r.data));
  };

  const turnOn = async () => {
    setTurning(true);
    setError(null);
    const r = await workCall<{ on: boolean; row: TranscriptsRow | null }>("/transcripts", "PUT", { on: true });
    setTurning(false);
    if (!r.ok) return setError(workErrorText(r.data));
    if (r.data.row) setRow(r.data.row);
    router.refresh();
  };

  const close = () => onClose(step.kind === "shown");

  if (step.kind === "sign_in") {
    return (
      <WorkDialog
        open={open}
        onClose={close}
        title={KEYS_PAGE_COPY.signInTitle}
        about={WORK_KEY_MESSAGES.sign_in_again}
        footer={
          <>
            <Button onClick={close}>{KEYS_PAGE_COPY.cancel}</Button>
            <Button tone="primary" onClick={() => void signInAgain()}>
              {KEYS_PAGE_COPY.signIn}
            </Button>
          </>
        }
      >
        <p className="text-neutral-600 dark:text-neutral-400">{KEYS_PAGE_COPY.signInThen}</p>
      </WorkDialog>
    );
  }
  if (step.kind === "shown") {
    return (
      <WorkDialog
        open={open}
        onClose={close}
        wide
        title={KEYS_PAGE_COPY.shownTitle}
        about={KEYS_PAGE_COPY.shownAbout}
        footer={
          <Button tone="primary" onClick={close}>
            {KEYS_PAGE_COPY.done}
          </Button>
        }
      >
        <KeyShownOnce token={step.token} app={step.app} urls={urls} records={step.records} opens={step.opens} />
      </WorkDialog>
    );
  }
  return (
    <WorkDialog
      open={open}
      onClose={close}
      title={KEYS_PAGE_COPY.make}
      about={KEYS_PAGE_COPY.makeAbout}
      error={error}
      onDismissError={() => setError(null)}
      footer={
        <>
          <Button onClick={close}>{KEYS_PAGE_COPY.cancel}</Button>
          <Button tone="primary" disabled={busy || !form.name.trim() || permissionsFor(form, facts.sites)?.length === 0} onClick={() => void make()}>
            {busy ? KEYS_PAGE_COPY.making : KEYS_PAGE_COPY.makeIt}
          </Button>
        </>
      }
    >
      <MakeKeyFields facts={facts} form={form} onChange={setForm} onTurnOn={() => void turnOn()} turning={turning} />
    </WorkDialog>
  );
}
