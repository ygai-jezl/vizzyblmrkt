"use client";

import { useState } from "react";
import type { DeckView } from "@/lib/raise/docs/adminApi";
import { dayInLanguage } from "@/lib/raise/docs/language";
import { scriptText, type ScriptView } from "@/lib/raise/docs/scriptView";
import { segmentsOf, talkTime } from "@/lib/raise/docs/text";
import { SCRIPT_MINUTES, type ScriptMinutes } from "@/lib/raise/docs/types";
import { SCRIPT_WORDS } from "@/lib/raise/docs/words";
import { scriptMessageFor, writeScript } from "./api";
import { NumberChip } from "./NumberChip";

const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

export interface PitchScriptsProps {
  docId: string;
  /** The deck's scripts, 1 minute first (DeckView.scripts). */
  scripts: ScriptView[];
  /** The deck's saved version, which a script is written from. */
  version: number;
  /** An admin on a plan with the Raise kit (DeckView.canScript). */
  canWrite: boolean;
  /** Unsaved changes on the deck: a script is written from the saved version, so save first. */
  dirty: boolean;
  language: string;
  dir: "ltr" | "rtl";
  now: Date;
  onWritten: (doc: DeckView) => void;
  onRehearse: (script: ScriptView) => void;
}

/**
 * Pitch scripts on the Talk track tab (RAISE_SCRIPTS_ENABLED): a row for each length with Open,
 * Rehearse and Write it, and the open script below. Admins write; everyone opens, copies and
 * rehearses.
 */
export function PitchScripts(props: PitchScriptsProps) {
  const [open, setOpen] = useState<ScriptMinutes | null>(null);
  const [busy, setBusy] = useState<ScriptMinutes | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function write(minutes: ScriptMinutes) {
    setBusy(minutes);
    setMessage(null);
    const r = await writeScript(props.docId, { minutes });
    setBusy(null);
    if (r.ok && r.data.doc) {
      props.onWritten(r.data.doc);
      setOpen(minutes);
      return;
    }
    setMessage(scriptMessageFor(r.data.error));
  }

  async function copy(script: ScriptView) {
    try {
      await navigator.clipboard.writeText(scriptText(script));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage(SCRIPT_WORDS.errors.failed);
    }
  }

  return (
    <ScriptsCard
      {...props}
      open={open}
      busy={busy}
      message={message}
      copied={copied}
      onOpen={(m) => {
        setOpen((o) => (o === m ? null : m));
        setCopied(false);
      }}
      onWrite={(m) => void write(m)}
      onCopy={(s) => void copy(s)}
    />
  );
}

export interface ScriptsCardProps extends Omit<PitchScriptsProps, "docId" | "onWritten"> {
  open: ScriptMinutes | null;
  busy: ScriptMinutes | null;
  message: string | null;
  copied: boolean;
  onOpen: (minutes: ScriptMinutes) => void;
  onWrite: (minutes: ScriptMinutes) => void;
  onCopy: (script: ScriptView) => void;
}

/** The card and the open script. No hooks. */
export function ScriptsCard({ scripts, version, canWrite, dirty, language, dir, now, open, busy, message, copied, onOpen, onWrite, onCopy, onRehearse }: ScriptsCardProps) {
  const of = (m: ScriptMinutes) => scripts.find((s) => s.minutes === m) ?? null;
  const shown = open ? of(open) : null;
  const writeOff = dirty || busy !== null;
  return (
    <section data-scripts className="space-y-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="space-y-0.5">
        <h3 className="text-sm font-semibold">{SCRIPT_WORDS.card}</h3>
        <p className="text-xs text-neutral-500">{SCRIPT_WORDS.cardLine}</p>
      </div>
      <ul className="space-y-2">
        {SCRIPT_MINUTES.map((m) => {
          const s = of(m);
          return (
            <li key={m} data-script-row={m} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{SCRIPT_WORDS.length(m)}</span>
              <span className="text-neutral-500">{s ? SCRIPT_WORDS.rowLine(s.words, s.fromVersion) : SCRIPT_WORDS.notWritten}</span>
              <span className="ml-auto flex gap-1.5">
                {s ? (
                  <>
                    <button type="button" className={BUTTON} aria-expanded={open === m} onClick={() => onOpen(m)}>
                      {open === m ? SCRIPT_WORDS.close : SCRIPT_WORDS.open}
                    </button>
                    <button type="button" className={BUTTON} onClick={() => onRehearse(s)}>
                      {SCRIPT_WORDS.rehearse}
                    </button>
                  </>
                ) : canWrite ? (
                  <button type="button" className={BUTTON} disabled={writeOff} onClick={() => onWrite(m)}>
                    {SCRIPT_WORDS.writeIt}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {busy ? (
        <p role="status" className="text-xs text-neutral-500">
          {SCRIPT_WORDS.writing(busy)}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {message}
        </p>
      ) : null}
      {canWrite && dirty ? <p className="text-xs text-neutral-500">{SCRIPT_WORDS.saveFirst}</p> : null}
      {!canWrite ? <p className="text-xs text-neutral-500">{SCRIPT_WORDS.onlyAdmins}</p> : null}
      {shown ? <ScriptBody script={shown} version={version} canWrite={canWrite} writeOff={writeOff} language={language} dir={dir} now={now} copied={copied} onWrite={onWrite} onCopy={onCopy} onRehearse={onRehearse} /> : null}
    </section>
  );
}

function ScriptBody({
  script,
  version,
  canWrite,
  writeOff,
  language,
  dir,
  now,
  copied,
  onWrite,
  onCopy,
  onRehearse,
}: Pick<ScriptsCardProps, "version" | "canWrite" | "language" | "dir" | "now" | "copied" | "onWrite" | "onCopy" | "onRehearse"> & { script: ScriptView; writeOff: boolean }) {
  const inLanguage = language === "en" ? {} : { lang: language, dir };
  return (
    <div data-script={script.minutes} className="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <div className="space-y-0.5">
        <h4 className="text-sm font-semibold">{SCRIPT_WORDS.title(script.minutes)}</h4>
        <p className="text-xs text-neutral-500">{SCRIPT_WORDS.wordsLine(script.words, talkTime(script.seconds))}</p>
      </div>
      {script.stale ? (
        <p data-stale className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {SCRIPT_WORDS.stale(script.fromVersion, version)}
        </p>
      ) : null}
      <ol className="space-y-3">
        {script.parts.map((p, i) => (
          <li key={`${p.key}${i}`} className="space-y-1">
            <span className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">{p.label}</span>
            <p {...inLanguage} className="whitespace-pre-wrap text-sm leading-relaxed">
              {segmentsOf(p.text).map((seg, k) =>
                seg.kind === "text" ? <span key={k}>{seg.text}</span> : <NumberChip key={k} block={script.blocks.find((b) => b.id === seg.id)} part={seg.part} now={now} canEdit={false} />,
              )}
            </p>
            {p.from ? <span className="block text-xs text-neutral-500">{p.from}</span> : null}
          </li>
        ))}
      </ol>
      {script.checks.length ? (
        <ul className="space-y-2">
          {script.checks.map((c) => (
            <li key={c} className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              {c}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-neutral-500">{SCRIPT_WORDS.noChecks}</p>
      )}
      {script.leftOut ? <p className="text-xs text-neutral-500">{SCRIPT_WORDS.leftOut(script.leftOut)}</p> : null}
      <p className="text-xs text-neutral-500">{SCRIPT_WORDS.byLine(script.by, dayInLanguage(script.at, "en-GB", now))}</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={BUTTON} onClick={() => onCopy(script)}>
          {copied ? SCRIPT_WORDS.copied : SCRIPT_WORDS.copy}
        </button>
        <button type="button" className={BUTTON} onClick={() => onRehearse(script)}>
          {SCRIPT_WORDS.rehearse}
        </button>
        {canWrite ? (
          <button type="button" className={BUTTON} disabled={writeOff} onClick={() => onWrite(script.minutes)}>
            {SCRIPT_WORDS.writeAgain}
          </button>
        ) : null}
      </div>
    </div>
  );
}
