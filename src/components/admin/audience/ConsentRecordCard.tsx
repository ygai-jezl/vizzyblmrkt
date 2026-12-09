"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import type { ConsentCard, ConsentCardRow, ConsentProof, ConsentTone } from "@/lib/consent/view";
import { CONSENT_WORDS, stopStandsText, WORDING_WORDS } from "@/lib/consent/words";
import { CONSENT_WAYS, NEW_PERSON_AS_IDEAS, NEW_PERSON_MESSAGES, NEW_PERSON_NOTES, newPersonErrorText, type ConsentWay } from "@/lib/audience/newPerson";
import { api } from "../connect/api";
import { Banner, Button, inputClass, Section } from "../connect/ui";
import { Dialog } from "../settings/Dialog";
import { useWords } from "../nav/WordsProvider";
import { day, dayTime } from "../people/format";

/**
 * The person page's Consent card while the consent record is on (CONSENT_RECORD_ENABLED): one row
 * per purpose and place (how, when, the last change and a Proof), the stops as they happened, the
 * footnote, and for admins Record that they agreed (for anyone). Proof opens a sheet with who, when,
 * how, where, the words they saw when known and the history, and for admins Withdraw where piece B
 * offers it. Members read it all. Vizzy has no way to record or withdraw. It is history: whether
 * someone can be emailed stays today's reach, on the page's header, until F2.
 */

const DOT: Record<ConsentTone, string> = {
  green: "bg-green-500",
  neutral: "bg-neutral-300 dark:bg-neutral-600",
  red: "bg-red-500",
  always: "bg-sky-500",
};
const STATE_TEXT: Record<ConsentTone, string> = {
  green: "text-green-700 dark:text-green-400",
  neutral: "text-neutral-500",
  red: "text-red-700 dark:text-red-400",
  always: "text-sky-700 dark:text-sky-400",
};

function State({ tone, children }: { tone: ConsentTone; children: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${STATE_TEXT[tone]}`}>
      <i className={`inline-block h-1.5 w-1.5 rounded-full ${DOT[tone]}`} aria-hidden />
      {children}
    </span>
  );
}

function when(r: ConsentCardRow): string | null {
  if (!r.at) return null;
  return r.firstAt ? `${day(r.firstAt)} · again on ${day(r.at)}` : day(r.at);
}

export function ConsentRecordCard({ personId, card, canEdit, onChanged }: { personId: string; card: ConsentCard; canEdit: boolean; onChanged: () => void }) {
  const [recording, setRecording] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section
      title={CONSENT_WORDS.title}
      actions={
        canEdit && !recording ? (
          <Button onClick={() => setRecording(true)} className="text-xs">
            <Plus size={14} /> {CONSENT_WORDS.record}
          </Button>
        ) : null
      }
    >
      {recording ? (
        <RecordAgreed
          personId={personId}
          live={card.live === true}
          personStop={card.personStop ?? null}
          onDone={() => {
            setRecording(false);
            onChanged();
          }}
          onCancel={() => setRecording(false)}
        />
      ) : null}
      <ul className="divide-y divide-neutral-100 text-sm dark:divide-neutral-900">
        {card.rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto_3rem]">
            <span className="min-w-0">
              <span className="block font-medium">{r.purpose}</span>
              <span className="block truncate text-xs text-neutral-500">{r.place}</span>
            </span>
            <span className="order-3 col-span-2 min-w-0 text-xs text-neutral-600 sm:order-none sm:col-span-1 dark:text-neutral-400">
              {r.how}
              {when(r) ? <span className="block text-neutral-400">{when(r)}</span> : null}
            </span>
            <State tone={r.tone}>{r.state}</State>
            <span className="hidden text-right sm:block">
              {r.proof ? (
                <button type="button" className="text-xs underline underline-offset-2" onClick={() => setOpen(r.key)}>
                  {CONSENT_WORDS.proof}
                </button>
              ) : null}
            </span>
            {r.proof ? (
              <button type="button" className="order-4 text-left text-xs underline underline-offset-2 sm:hidden" onClick={() => setOpen(r.key)}>
                {CONSENT_WORDS.proof}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {card.stops.length ? (
        <div className="space-y-1 text-sm">
          <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{CONSENT_WORDS.stopsTitle}</p>
          <ol className="space-y-1">
            {card.stops.map((st, i) => (
              <li key={`${st.at}:${i}`} className="grid grid-cols-[4.5rem_auto_1fr] items-baseline gap-2">
                <time className="text-xs text-neutral-500">{day(st.at)}</time>
                <i className={`inline-block h-1.5 w-1.5 rounded-full ${DOT.red}`} aria-hidden />
                <span>
                  {st.text} <span className="text-xs text-neutral-500">· {st.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <p className="text-xs text-neutral-500">{card.footnote}</p>
      {open ? (
        <ProofSheet
          personId={personId}
          proofKey={open}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onWithdrawn={() => {
            setOpen(null);
            onChanged();
          }}
        />
      ) : null}
    </Section>
  );
}

/** Record how they agreed to all of the brand's marketing email. Admins only. */
function RecordAgreed({
  personId,
  live,
  personStop,
  onDone,
  onCancel,
}: {
  personId: string;
  live: boolean;
  /** A stop they made themselves that stands: the admin confirms before recording over it (F2). */
  personStop: { kind: "unsubscribed" | "spam"; at: string } | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { ideas } = useWords();
  const [how, setHow] = useState<ConsentWay>("in_person");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stop, setStop] = useState(personStop);
  const [told, setTold] = useState(false);
  const save = async () => {
    if (how === "other" && !note.trim()) return setError(NEW_PERSON_MESSAGES.note_needed);
    setBusy(true);
    setError(null);
    const r = await api(`/api/admin/audience/everyone/${encodeURIComponent(personId)}/consent`, {
      method: "PATCH",
      body: JSON.stringify({ how, ...(note.trim() ? { note: note.trim() } : {}), ...(stop && told ? { overrideStop: true } : {}) }),
    });
    setBusy(false);
    // Their own stop came in since the page loaded: show it, and ask.
    const d = r.data as { error?: string; stop?: { kind: "unsubscribed" | "spam"; at: string } } | undefined;
    if (!r.ok && d?.error === "person_stopped" && d.stop) return setStop(d.stop);
    if (!r.ok) return setError(newPersonErrorText(r.data, ideas));
    onDone();
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
      <legend className="px-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">{CONSENT_WORDS.howAsk}</legend>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {CONSENT_WAYS.map((w) => (
          <label key={w.how} className="flex items-center gap-1.5">
            <input type="radio" name={`consent-${personId}`} checked={how === w.how} onChange={() => setHow(w.how)} /> {w.label}
          </label>
        ))}
      </div>
      <input type="text" aria-label="Note" placeholder={CONSENT_WORDS.notePlaceholder} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      <p className="text-xs text-neutral-500">{live ? CONSENT_WORDS.recordHintLive : CONSENT_WORDS.recordHint}</p>
      {stop ? (
        <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <p>{stopStandsText(stop.kind, day(stop.at))}</p>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} /> {CONSENT_WORDS.overrideStopBox}
          </label>
        </div>
      ) : null}
      {error ? <Banner tone="err">{error}</Banner> : null}
      <div className="flex gap-2">
        <Button tone="primary" disabled={busy || (stop !== null && !told)} onClick={() => void save()}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
  );
}

type ProofState = { status: "loading" } | { status: "ok"; proof: ConsentProof } | { status: "error" };

/** One row's proof, in a sheet over the page. Withdraw (admins, marketing rows) after a short confirm. */
function ProofSheet({ personId, proofKey, canEdit, onClose, onWithdrawn }: { personId: string; proofKey: string; canEdit: boolean; onClose: () => void; onWithdrawn: () => void }) {
  const [state, setState] = useState<ProofState>({ status: "loading" });
  const load = useCallback(async () => {
    const r = await api<{ proof: ConsentProof }>(`/api/admin/audience/everyone/${encodeURIComponent(personId)}/consent?key=${encodeURIComponent(proofKey)}`);
    setState(r.ok ? { status: "ok", proof: r.data.proof } : { status: "error" });
  }, [personId, proofKey]);
  useEffect(() => {
    void load();
  }, [load]);
  if (state.status !== "ok") {
    return (
      <Dialog title={CONSENT_WORDS.proof} onClose={onClose}>
        {state.status === "loading" ? <p className="text-sm text-neutral-500">Loading…</p> : <Banner tone="err">{CONSENT_WORDS.loadFailed}</Banner>}
      </Dialog>
    );
  }
  const p = state.proof;
  return (
    <Dialog title={p.title} sub={<State tone={p.tone}>{p.since ? `${p.state} since ${day(p.since)}` : p.state}</State>} onClose={onClose}>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-neutral-500">Who</dt>
        <dd className="min-w-0 break-words">{p.who}</dd>
        {p.when ? (
          <>
            <dt className="text-neutral-500">When</dt>
            <dd>{dayTime(p.when)}</dd>
          </>
        ) : null}
        <dt className="text-neutral-500">How</dt>
        <dd>
          {p.how}
          {p.note ? ` (${p.note})` : ""}
          {p.by ? <span className="block text-xs text-neutral-500">Recorded by {p.by}</span> : null}
        </dd>
        {p.where ? (
          <>
            <dt className="text-neutral-500">Where</dt>
            <dd>{p.where}</dd>
          </>
        ) : null}
      </dl>
      <div className="space-y-1 text-sm">
        <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">What they were shown</p>
        {p.words ? (
          <blockquote className="rounded-md border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900">
            {p.words.text}
            <span className="mt-1 block text-xs text-neutral-500">
              Version {p.words.version}
              {p.words.since ? ` · in use since ${day(p.words.since)}` : ""}
            </span>
          </blockquote>
        ) : p.wordsMissing ? (
          <p className="text-neutral-500">{WORDING_WORDS.ownFormUnknown(p.wordsMissing)}</p>
        ) : (
          <p className="text-neutral-500">{CONSENT_WORDS.wordsUnknown}</p>
        )}
      </div>
      {p.ownForm ? (
        <div className="space-y-1 text-sm">
          <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{WORDING_WORDS.ownForm}</p>
          {p.ownForm.version === null ? (
            <p className="text-neutral-500">{WORDING_WORDS.ownFormNotSent}</p>
          ) : p.ownForm.text ? (
            <blockquote className="rounded-md border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900">
              {p.ownForm.text}
              <span className="mt-1 block text-xs text-neutral-500">Version {p.ownForm.version}</span>
            </blockquote>
          ) : (
            <p className="text-neutral-500">{WORDING_WORDS.ownFormUnknown(p.ownForm.version)}</p>
          )}
        </div>
      ) : null}
      <div className="space-y-1 text-sm">
        <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">History</p>
        {p.history.length ? (
          <ol className="space-y-1">
            {p.history.map((h) => (
              <li key={h.id} className="grid grid-cols-[4.5rem_auto_1fr] items-baseline gap-2">
                <time className="text-xs text-neutral-500">{day(h.at)}</time>
                <i className={`inline-block h-1.5 w-1.5 rounded-full ${DOT[h.tone]}`} aria-hidden />
                <span>{h.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-neutral-500">{CONSENT_WORDS.historyEmpty}</p>
        )}
      </div>
      {canEdit && p.withdraw ? <WithdrawMarketing personId={personId} elsewhere={p.elsewhere} stops={p.withdrawStops === true} onWithdrawn={onWithdrawn} /> : null}
    </Dialog>
  );
}

/**
 * Withdraw what the team recorded, where piece B offers it (someone added by hand), with B's words:
 * a launch or product they came from keeps its own agreement. With the consent check on (`stops`,
 * decision 5) it is for anyone and stops all of their marketing email, while product emails keep
 * going. Admins only.
 */
function WithdrawMarketing({ personId, elsewhere, stops, onWithdrawn }: { personId: string; elsewhere: boolean; stops: boolean; onWithdrawn: () => void }) {
  const { ideas } = useWords();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="danger" onClick={() => setOpen(true)}>
          {CONSENT_WORDS.withdraw}
        </Button>
      </div>
    );
  }
  const withdraw = async () => {
    setBusy(true);
    setError(null);
    const r = await api(`/api/admin/audience/everyone/${encodeURIComponent(personId)}/consent/withdraw`, {
      method: "POST",
      body: JSON.stringify(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) return setError(r.status === 403 ? NEW_PERSON_MESSAGES.withdraw_forbidden : newPersonErrorText(r.data, ideas));
    onWithdrawn();
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
      <legend className="px-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">{stops ? CONSENT_WORDS.withdrawAsk : NEW_PERSON_NOTES.withdrawAsk}</legend>
      <input type="text" aria-label="Note" placeholder={CONSENT_WORDS.notePlaceholder} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      {stops ? (
        <p className="text-xs text-neutral-500">
          {CONSENT_WORDS.withdrawHint} {CONSENT_WORDS.withdrawService}
        </p>
      ) : (
        <>
          <p className="text-xs text-neutral-500">{NEW_PERSON_NOTES.withdrawHint}</p>
          {elsewhere ? <p className="text-xs text-neutral-500">{ideas ? NEW_PERSON_AS_IDEAS.withdrawElsewhere : NEW_PERSON_NOTES.withdrawElsewhere}</p> : null}
        </>
      )}
      {error ? <Banner tone="err">{error}</Banner> : null}
      <div className="flex gap-2">
        <Button tone="danger" disabled={busy} onClick={() => void withdraw()}>
          {busy ? "Withdrawing…" : CONSENT_WORDS.withdraw}
        </Button>
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </fieldset>
  );
}
