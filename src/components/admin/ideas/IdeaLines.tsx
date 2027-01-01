"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { answerLabel } from "@/lib/onboarding/choices";
import { PROFILE_CHOICES, type ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type IdeaOffer } from "@/lib/types/campaign";
import type { OfferDraft } from "@/lib/ideas/draftOffer";
import type { OfferChange } from "@/lib/ideas/offer";
import { changeOf, inName, withClaims, withDraft, yesCountOf, yesNeedsNumber, type ClaimForm, type OfferForm } from "@/lib/ideas/offerForm";
import { OFFER_COPY, OFFER_LINES, readErrorText, startWords, thenLine, yesLine } from "@/lib/ideas/offerWords";
import { STEP_WORDS } from "@/lib/ideas/signalWords";
import type { StepChoices } from "@/lib/ideas/stepCounts";
import { saysAnything, stillSaid, wordsKey } from "@/lib/ideas/wordsKey";
import { api } from "../connect/api";
import { Banner, Button, inputClass } from "../connect/ui";
import { NoActions, StepPicker } from "./StepPicker";

/**
 * An idea's five lines (IDEA_OFFER_ENABLED, Work task 87): the boxes to fill in, with the question about
 * words that need proof, and the lines as they read once saved. New idea and the idea's card share it.
 */

/** Ask Vizzy to read a sentence, or the lines as they stand. */
export async function askToRead(body: { sentence: string; name?: string }): Promise<{ draft: OfferDraft } | { error: string }>;
export async function askToRead(body: { lines: Partial<Record<"what" | "audience" | "price", string>>; name?: string }): Promise<{ claims: string[] } | { error: string }>;
export async function askToRead(body: object): Promise<{ draft?: OfferDraft; claims?: string[] } | { error: string }> {
  const r = await api<{ draft?: OfferDraft; claims?: string[]; error?: string }>("/api/admin/ideas/draft", { method: "POST", body: JSON.stringify(body) });
  return r.ok && (r.data.draft || r.data.claims) ? r.data : { error: readErrorText(r.data.error, "lines" in body) };
}

/**
 * The change to save since the lines were opened (`was`), with the words looked at first when they
 * moved. When Vizzy can't look, the lines save all the same and say that nobody has.
 */
export async function readyToSave(form: OfferForm, name: string, was?: IdeaOffer | null): Promise<{ form: OfferForm; change: OfferChange; found: string[]; error: string | null }> {
  if (!saysAnything(form) || form.looked === wordsKey(form, name)) return { form, change: changeOf(form, name, was), found: [], error: null };
  const read = await askToRead({ lines: { what: form.what, audience: form.audience, price: form.price }, name });
  if ("error" in read) return { form, change: changeOf(form, name, was), found: [], error: read.error };
  const claims = withClaims(form.claims, read.claims);
  const next: OfferForm = { ...form, claims, looked: wordsKey(form, name) };
  return { form: next, change: changeOf(next, name, was), found: claims.slice(form.claims.length).map((c) => c.word), error: null };
}

/** One sentence sorted into the lines. When Vizzy can't read it nothing moves, and `error` says why. */
export function useReading(form: OfferForm, name: string, onForm: (form: OfferForm) => void) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function read(sentence: string) {
    setReading(true);
    setError(null);
    const r = await askToRead({ sentence, ...(name.trim() ? { name: name.trim() } : {}) });
    setReading(false);
    if ("error" in r) setError(r.error);
    else onForm(withDraft(form, r.draft, name));
  }
  return { reading, error, read, clear: () => setError(null) };
}

/** What went wrong, read out as it appears. */
export function Problem({ children }: { children: string | null }) {
  return children ? (
    <div role="alert">
      <Banner tone="err">{children}</Banner>
    </div>
  ) : null;
}

const labelClass = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const hintClass = "block text-xs text-neutral-500";

function Line({ label, hint, warn, children }: { label: string; hint?: string; warn?: string | null; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className={labelClass}>{label}</span>
      {children}
      {hint ? <span className={hintClass}>{hint}</span> : null}
      {warn ? <span className="block text-xs text-amber-700 dark:text-amber-400">{warn}</span> : null}
    </label>
  );
}

/** Only What it is says anything yet, so Vizzy can sort that sentence into the rest. */
const oneSentence = (form: OfferForm) => !!form.what.trim() && ![form.audience, form.price, form.yesCount, form.yesWords].some((l) => l.trim());

export function IdeaLines({
  form,
  name,
  disabled = false,
  reading,
  counting = null,
  onChange,
}: {
  form: OfferForm;
  name: string;
  disabled?: boolean;
  reading: ReturnType<typeof useReading>;
  /** What each step can count (IDEA_SIGNALS_ENABLED). "later": the idea isn't made yet. Null: off. */
  counting?: StepChoices | "later" | null;
  onChange: (form: OfferForm) => void;
}) {
  const eg = startWords(form.run);
  const set = (patch: Partial<OfferForm>) => onChange({ ...form, ...patch });
  const setStep = (at: number, patch: Partial<OfferForm["then"][number]>) => set({ then: form.then.map((s, i) => (i === at ? { ...s, ...patch } : s)) });
  const choices = counting === "later" ? null : counting;
  // None is marked until somebody picks, as the card says too. With no yes, or one step, there is nothing to pick.
  const yesAt = form.then.findIndex((s) => s.isYes);
  const picksYes = form.then.length > 1 && yesCountOf(form) !== null;
  const setYes = (at: number) => set({ then: form.then.map(({ isYes: _was, ...s }, i) => (i === at ? { ...s, isYes: true as const } : s)) });
  const yesGroup = useId();
  const setClaim = (at: number, claim: Partial<ClaimForm>) => set({ claims: form.claims.map((c, i) => (i === at ? { ...c, ...claim } : c)) });
  const start = () => eg.steps.map((label) => ({ label }));
  // Whatever was pressed to open the lines is gone, so the keyboard goes on from here.
  const all = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) all.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={all} className="space-y-3">
      <Line label={OFFER_COPY.run} hint={OFFER_COPY.runHint}>
        <select value={form.run === undefined ? "" : (form.run ?? "none")} disabled={disabled} onChange={(e) => set({ run: e.target.value === "none" ? null : (e.target.value as ProfileRun) })} className={inputClass}>
          {form.run === undefined ? <option value="">{OFFER_COPY.runNotSaid}</option> : null}
          {PROFILE_CHOICES.run.map((r) => (
            <option key={r} value={r}>
              {answerLabel("run", r)}
            </option>
          ))}
          <option value="none">{OFFER_COPY.runNone}</option>
        </select>
      </Line>
      <Line label={OFFER_LINES.what}>
        <textarea rows={2} maxLength={OFFER_LIMITS.what} value={form.what} placeholder={eg.what} disabled={disabled} onChange={(e) => set({ what: e.target.value })} className={inputClass} />
      </Line>
      {oneSentence(form) ? (
        <>
          <Button disabled={disabled} onClick={() => void reading.read(form.what)}>
            {reading.reading ? OFFER_COPY.reading : OFFER_COPY.read}
          </Button>
          <Problem>{reading.error}</Problem>
        </>
      ) : null}
      <Line label={OFFER_LINES.audience}>
        <input maxLength={OFFER_LIMITS.audience} value={form.audience} placeholder={eg.audience} disabled={disabled} onChange={(e) => set({ audience: e.target.value })} className={inputClass} />
      </Line>
      <Line label={OFFER_LINES.price}>
        <input maxLength={OFFER_LIMITS.price} value={form.price} placeholder={eg.price} disabled={disabled} onChange={(e) => set({ price: e.target.value })} className={inputClass} />
      </Line>

      <fieldset className="space-y-1">
        <legend className={labelClass}>{OFFER_LINES.yes}</legend>
        <div className="flex gap-2">
          {/* The width is the box's own: `inputClass` fills whatever it stands in. */}
          <div className="w-24 shrink-0">
            <input
              aria-label="How many"
              inputMode="numeric"
              maxLength={9}
              value={form.yesCount}
              placeholder={String(eg.yes.count)}
              disabled={disabled}
              onChange={(e) => set({ yesCount: e.target.value })}
              className={inputClass}
            />
          </div>
          <input aria-label="Do what" maxLength={OFFER_LIMITS.yesWords} value={form.yesWords} placeholder={eg.yes.words} disabled={disabled} onChange={(e) => set({ yesWords: e.target.value })} className={inputClass} />
        </div>
        <span className={hintClass}>{OFFER_COPY.teamOnly}</span>
        {yesNeedsNumber(form) ? <span className="block text-xs text-amber-700 dark:text-amber-400">{OFFER_COPY.yesNeedsNumber}</span> : null}
      </fieldset>

      <fieldset className="space-y-1.5">
        <legend className={labelClass}>{OFFER_LINES.then}</legend>
        {form.then.map((s, i) => (
          <div key={s.id ?? `new-${i}`} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input aria-label={`Step ${i + 1}`} maxLength={OFFER_LIMITS.stepLabel} value={s.label} placeholder={eg.steps[i] ?? ""} disabled={disabled} onChange={(e) => setStep(i, { label: e.target.value })} className={inputClass} />
              <button
                type="button"
                aria-label={`Remove step ${i + 1}`}
                disabled={disabled}
                onClick={() => set({ then: form.then.filter((_, at) => at !== i) })}
                className="rounded p-1 text-neutral-500 hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {choices && s.label.trim() ? (
              <StepPicker step={s} n={i + 1} run={form.run} choices={choices} disabled={disabled} yes={picksYes ? { on: i === yesAt, name: yesGroup, onPick: () => setYes(i) } : null} before={form.then.slice(0, i).map((b) => b.counts)} onCounts={(counts) => setStep(i, { counts })} />
            ) : null}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {form.then.length === 0 && eg.steps.length ? (
            <Button disabled={disabled} onClick={() => set({ then: start() })}>
              Start with {eg.steps.join(", then ")}
            </Button>
          ) : null}
          {form.then.length < OFFER_LIMITS.steps ? (
            <Button disabled={disabled} onClick={() => set({ then: [...form.then, { label: "" }] })}>
              {OFFER_COPY.addStep}
            </Button>
          ) : null}
        </div>
        {choices && form.then.length ? <NoActions choices={choices} /> : null}
        <span className={hintClass}>{!counting ? OFFER_COPY.thenHint : counting === "later" ? STEP_WORDS.later : counting.state === "none" ? STEP_WORDS.plain : STEP_WORDS.hint}</span>
      </fieldset>

      {form.claims.length ? (
        <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50/60 px-3 py-3 dark:border-amber-900 dark:bg-amber-950/20">
          {form.claims.map((c, i) => (
            <ClaimQuestion key={c.word} claim={c} said={stillSaid(c.word, form, name)} named={inName(c.word, name)} disabled={disabled} onChange={(next) => setClaim(i, next)} onTakeOff={() => set({ claims: form.claims.filter((_, at) => at !== i), looked: null })} />
          ))}
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{OFFER_COPY.proofWhy}</p>
        </div>
      ) : null}
    </div>
  );
}

function ClaimQuestion({ claim, said, named, disabled, onChange, onTakeOff }: { claim: ClaimForm; said: boolean; named: boolean; disabled: boolean; onChange: (c: Partial<ClaimForm>) => void; onTakeOff: () => void }) {
  const id = useId();
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="font-medium">
        You say “{claim.word}”. {OFFER_COPY.proofAsk}
      </legend>
      <label className="flex items-center gap-2">
        <input type="radio" name={id} checked={claim.has} disabled={disabled} onChange={() => onChange({ has: true })} />
        {OFFER_COPY.proofHave}
      </label>
      {claim.has ? (
        <div className="pl-6">
          <input aria-label={`What proves ${claim.word}`} maxLength={OFFER_LIMITS.claimProof} value={claim.proof} placeholder={OFFER_COPY.proofEg} disabled={disabled} onChange={(e) => onChange({ proof: e.target.value })} className={inputClass} />
          {claim.proof.trim() ? null : <span className="block pt-1 text-xs text-amber-700 dark:text-amber-400">{OFFER_COPY.proofBlank}</span>}
        </div>
      ) : null}
      <label className="flex items-center gap-2">
        <input type="radio" name={id} checked={!claim.has} disabled={disabled} onChange={() => onChange({ has: false })} />
        {OFFER_COPY.proofNone}
      </label>
      {named && !(claim.has && claim.proof.trim()) ? <p className="pl-6 text-xs text-neutral-600 dark:text-neutral-400">{OFFER_COPY.proofInName}</p> : null}
      {said ? null : (
        <button type="button" disabled={disabled} onClick={onTakeOff} className="text-xs underline underline-offset-2 disabled:opacity-50">
          {OFFER_COPY.takeOff}
        </button>
      )}
    </fieldset>
  );
}

/** The lines as everyone on the team reads them. `standIn` is what we use for Who it's for until someone says. */
export function LinesRead({ offer, name, standIn }: { offer: IdeaOffer | null | undefined; name: string; standIn: string | null }) {
  const rows: Array<[string, ReactNode]> = [
    ...(offer?.run !== undefined ? ([[OFFER_COPY.run, offer.run ? answerLabel("run", offer.run) : OFFER_COPY.runNone]] as Array<[string, ReactNode]>) : []),
    [OFFER_LINES.what, offer?.what],
    [OFFER_LINES.audience, offer?.audience || (standIn ? <span className="text-neutral-500">{`${OFFER_COPY.notSaid} ${standIn}`}</span> : null)],
    [OFFER_LINES.price, offer?.price],
    [OFFER_LINES.yes, offer?.yes ? yesLine(offer.yes) : null],
    [OFFER_LINES.then, offer?.then?.length ? thenLine(offer.then) : null],
  ];
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-xs font-medium leading-5 text-neutral-600 dark:text-neutral-400">{label}</dt>
            <dd>{value || <span className="text-neutral-500">{OFFER_COPY.notSaid}</span>}</dd>
          </div>
        ))}
      </dl>
      {offer?.claims?.map((c) => (
        <p key={c.word} className={`text-xs ${c.proof ? "text-neutral-600 dark:text-neutral-400" : "text-amber-700 dark:text-amber-400"}`}>
          <span className="font-medium">“{c.word}”</span>: {c.proof ?? OFFER_COPY.leftOut}
          {!c.proof && inName(c.word, name) ? ` ${OFFER_COPY.proofInName}` : ""}
        </p>
      ))}
    </div>
  );
}
