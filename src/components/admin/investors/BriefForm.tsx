"use client";

import { X } from "lucide-react";
import { useState, type FormEvent, type ReactNode, type Ref } from "react";
import { ROUND_LABEL, SECTOR_LABEL } from "@/lib/raise/brief/labels";
import { BRIEF_FROM, BRIEF_WORDS, briefErrorText, ROUND_HINT, savedLine, STAGE_LABEL, takeOff, type BriefNeed } from "@/lib/raise/brief/words";
import { BRIEF_LIMITS, BRIEF_ROUNDS, BRIEF_STAGES, SECTOR_KEYS, type RaiseBriefAnswers, type SectorKey } from "@/lib/types/raiseBrief";
import { Banner, Button, inputClass } from "../connect/ui";
import { useFocusSwap } from "../work/useFocusSwap";
import { BUSY, link } from "./AtFirm";
import { amountOf, answersOf, countryIn, currenciesFor, draftOf, figure, needsOf, needWords, saveBrief, type BriefDraft, type BriefStart, type BriefState } from "./briefApi";
import { PanelCard } from "./PanelCard";
import { useLandOn } from "./useLandOn";

/**
 * What you're raising, on Find investors' own page (RAISE_BRIEF_ENABLED): five answers an admin gives
 * once, and one line with Change after that. Each opens at what YouGrow knows of it already and says
 * where that came from, apart from the amount, which is always typed. Nothing is kept before Save.
 * Words: src/lib/raise/brief/words.ts.
 */

/** Where focus goes when an answer is missing, and the ids its words hang on. */
const idOf = (q: BriefNeed) => `brief-${q}`;
const nameId = (q: BriefNeed) => `brief-${q}-name`;
const noteId = (q: BriefNeed) => `brief-${q}-note`;
const ADD_SECTOR = "brief-sector-add";
const sectorId = (s: SectorKey) => `brief-sector-${s}`;

const pill = "relative inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm";
const PILL = {
  on: "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900",
  off: "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900",
} as const;

/** One question: its name beside what answers it, and under that where the answer came from, or what it needs. */
function Question({ q, name, field = false, note, need, children }: { q: BriefNeed; name: string; field?: boolean; note?: string; need?: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1.5 border-t border-neutral-200 pt-3 dark:border-neutral-800 sm:grid-cols-[9rem_minmax(0,1fr)]">
      {field ? (
        <label htmlFor={idOf(q)} className="font-medium sm:pt-1">
          {name}
        </label>
      ) : (
        <span id={nameId(q)} className="font-medium sm:pt-1">
          {name}
        </span>
      )}
      <div className="min-w-0 space-y-1.5">
        {children}
        {need || note ? (
          <p id={noteId(q)} className={`text-xs ${need ? "text-red-700 dark:text-red-400" : "text-neutral-500"}`}>
            {need ?? note}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** One answer of a few, as pills. Radio buttons, so the arrow keys move between them. */
function OneOf<T extends string>({ q, options, value, label, hint, need, described, first, onChange }: {
  q: BriefNeed;
  options: readonly T[];
  value: T | null;
  label: Readonly<Record<T, string>>;
  hint?: Readonly<Record<T, string | null>>;
  need: boolean;
  described: boolean;
  /** The one to land on as the form opens. */
  first?: Ref<HTMLInputElement>;
  onChange: (v: T) => void;
}) {
  const at = value ?? options[0];
  return (
    <div role="radiogroup" aria-labelledby={nameId(q)} aria-describedby={described ? noteId(q) : undefined} aria-invalid={need || undefined} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <label
          key={o}
          className={`${pill} cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sky-600 ${value === o ? PILL.on : PILL.off}`}
        >
          {/* `at` holds the question's own id: the one picked, else the first. */}
          <input id={o === at ? idOf(q) : undefined} ref={o === at ? first : undefined} type="radio" name={idOf(q)} value={o} checked={value === o} onChange={() => onChange(o)} className="sr-only" />
          {label[o]}
          {hint?.[o] ? <span className="text-xs opacity-75">{hint[o]}</span> : null}
        </label>
      ))}
    </div>
  );
}

function Sectors({ sectors, onChange }: { sectors: readonly SectorKey[]; onChange: (next: readonly SectorKey[]) => void }) {
  const [picking, setPicking] = useState(false);
  const setLandOn = useLandOn();
  const close = (landOn: readonly string[]) => {
    setPicking(false);
    setLandOn(landOn);
  };
  const add = (s: SectorKey) => {
    onChange([...sectors, s]);
    // At the last one allowed there is no Add another to go back to.
    close([ADD_SECTOR, sectorId(s)]);
  };
  const room = sectors.length < BRIEF_LIMITS.sectors;
  return (
    <div
      role="group"
      aria-labelledby={nameId("sectors")}
      onKeyDown={(e) => {
        if (!picking || e.key !== "Escape") return;
        document.getElementById(ADD_SECTOR)?.focus();
        setPicking(false);
      }}
      className="space-y-1.5"
    >
      <div className="flex flex-wrap gap-1.5">
        {sectors.map((s) => (
          <button
            key={s}
            id={sectorId(s)}
            type="button"
            aria-label={takeOff(SECTOR_LABEL[s])}
            onClick={() => {
              onChange(sectors.filter((x) => x !== s));
              setLandOn([ADD_SECTOR]);
            }}
            className={`${pill} ${PILL.on}`}
          >
            {SECTOR_LABEL[s]} <X size={13} aria-hidden />
          </button>
        ))}
        {room ? (
          <button id={ADD_SECTOR} type="button" aria-expanded={picking} aria-describedby={noteId("sectors")} onClick={() => setPicking((p) => !p)} className={`${pill} ${PILL.off}`}>
            {sectors.length ? BRIEF_WORDS.anotherSector : BRIEF_WORDS.firstSector}
          </button>
        ) : null}
      </div>
      {picking && room ? (
        <ul className="flex flex-wrap gap-1.5 rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
          {SECTOR_KEYS.filter((s) => !sectors.includes(s)).map((s) => (
            <li key={s}>
              <button type="button" onClick={() => add(s)} className={`${pill} ${PILL.off}`}>
                {SECTOR_LABEL[s]}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Whether what an answer opened at is still its answer. */
const asFilled = (d: BriefDraft, start: BriefStart | null) => ({
  round: !!start?.round && d.round === start.round,
  sectors: !!start?.sectors.length && d.sectors.join() === start.sectors.join(),
  country: !!start?.country && d.country === start.country,
  stage: !!start?.stage && d.stage === start.stage,
});

function BriefForm({ brief, first, onSaved, onCancel }: { brief: Extract<BriefState, { show: true }>; first: Ref<HTMLInputElement>; onSaved: (answers: RaiseBriefAnswers) => void; onCancel: () => void }) {
  const { saved, start, countries } = brief;
  const [draft, setDraft] = useState(() => draftOf(saved, start));
  /** Save was pressed with an answer missing: each one says what it needs until it has it. */
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What is on its way to be saved stays as it was sent. */
  const change = (next: Partial<BriefDraft>) => saving || setDraft((d) => ({ ...d, ...next }));
  const filled = asFilled(draft, start);
  const needs = tried ? needsOf(draft) : [];
  const about = (q: BriefNeed, note = "") => ({ q, need: needs.includes(q) ? needWords(q, draft) : undefined, note });
  const said = (q: BriefNeed, note = "") => ({ need: needs.includes(q), described: needs.includes(q) || !!note });
  const from = (q: keyof typeof filled) => (filled[q] ? BRIEF_FROM[q] : "");
  const sectorsNote = [from("sectors"), BRIEF_WORDS.upTo].filter(Boolean).join(". ");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const answers = answersOf(draft);
    if (!answers) {
      setTried(true);
      const [missing] = needsOf(draft);
      return document.getElementById(missing === "sectors" ? ADD_SECTOR : idOf(missing!))?.focus();
    }
    setSaving(true);
    setError(null);
    const r = await saveBrief(answers);
    setSaving(false);
    if (r.ok && r.data.saved) onSaved(r.data.saved);
    else setError(briefErrorText(r.data));
  };
  const typed = () => {
    const read = amountOf(draft);
    if (read) change({ amount: figure(read.amount), currency: read.currency });
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <Question {...about("round", from("round"))} name={BRIEF_WORDS.round}>
        <OneOf q="round" options={BRIEF_ROUNDS} value={draft.round} label={ROUND_LABEL} hint={ROUND_HINT} {...said("round", from("round"))} first={first} onChange={(round) => change({ round })} />
      </Question>
      <Question {...about("amount")} name={BRIEF_WORDS.amount} field>
        <div className="flex gap-1.5">
          <select aria-label={BRIEF_WORDS.currency} value={draft.currency} onChange={(e) => change({ currency: e.target.value })} className={`${inputClass} max-w-24`}>
            {currenciesFor(draft.currency).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input
            id={idOf("amount")}
            value={draft.amount}
            maxLength={40}
            autoComplete="off"
            aria-invalid={said("amount").need || undefined}
            aria-describedby={said("amount").described ? noteId("amount") : undefined}
            onChange={(e) => change({ amount: e.target.value })}
            onBlur={typed}
            className={`${inputClass} max-w-40`}
          />
        </div>
      </Question>
      <Question {...about("sectors", sectorsNote)} name={BRIEF_WORDS.sectors}>
        <Sectors sectors={draft.sectors} onChange={(sectors) => change({ sectors })} />
      </Question>
      <Question {...about("country", from("country"))} name={BRIEF_WORDS.country} field>
        <select
          id={idOf("country")}
          value={draft.country}
          aria-invalid={said("country").need || undefined}
          aria-describedby={said("country", from("country")).described ? noteId("country") : undefined}
          onChange={(e) => change({ country: e.target.value })}
          className={`${inputClass} max-w-64`}
        >
          <option value="">{BRIEF_WORDS.pickCountry}</option>
          {countries.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Question>
      <Question {...about("stage", from("stage"))} name={BRIEF_WORDS.stage}>
        <OneOf q="stage" options={BRIEF_STAGES} value={draft.stage} label={STAGE_LABEL} {...said("stage", from("stage"))} onChange={(stage) => change({ stage })} />
      </Question>
      <div aria-live="polite">{error ? <Banner tone="err">{error}</Banner> : null}</div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" tone="primary" aria-disabled={saving} className={BUSY}>
          {saving ? BRIEF_WORDS.saving : BRIEF_WORDS.save}
        </Button>
        {saved ? (
          <button type="button" aria-disabled={saving} onClick={() => saving || onCancel()} className={`${link} ${BUSY}`}>
            {BRIEF_WORDS.cancel}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** The card: the form until the brand has saved its answers, then their line. `onSaved`: new answers are saved. */
export function BriefCard({ brief, onSaved }: { brief: Extract<BriefState, { show: true }>; onSaved: (answers: RaiseBriefAnswers) => void }) {
  const { saved, countries } = brief;
  const [changing, setChanging] = useState(false);
  const open = changing || !saved;
  const focus = useFocusSwap(open);
  return (
    <PanelCard
      title={BRIEF_WORDS.raising}
      action={
        open ? undefined : (
          <button ref={focus.opener} type="button" onClick={() => setChanging(true)} className={link}>
            {BRIEF_WORDS.change}
          </button>
        )
      }
    >
      {open ? (
        <BriefForm
          brief={brief}
          first={focus.form}
          onSaved={(answers) => {
            setChanging(false);
            onSaved(answers);
          }}
          onCancel={() => setChanging(false)}
        />
      ) : (
        <p>{savedLine(saved, countryIn(countries, saved.country))}</p>
      )}
    </PanelCard>
  );
}
