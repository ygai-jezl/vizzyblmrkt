"use client";

import { Check as Tick } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PASTE_WORDS } from "@/lib/crm/paste/words";
import { sortFirms, type FilterKey } from "@/lib/raise/brief/match";
import {
  BRIEF_MESSAGES,
  BRIEF_WORDS,
  filterLabel,
  firmsCount,
  GROUP_WORDS,
  listLines,
  newestOnly,
  seeAll,
} from "@/lib/raise/brief/words";
import type { FindChoice } from "@/lib/raise/find/find";
import { FIND_WORDS, showingFirms } from "@/lib/raise/find/words";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { Banner, Button } from "../connect/ui";
import { firstId, introId, rowId, thereId, useSendAtFirm, type FirmRowState, type FirmThere } from "./AtFirm";
import { countryIn, type FirmLine, type InvestorFirms } from "./briefApi";
import { addId, FirmRow, type Row } from "./FirmRow";
import { PanelCard } from "./PanelCard";

/**
 * From your lists, on Find investors' own page (RAISE_BRIEF_ENABLED): which of the brand's own
 * investors fit what it is raising, what each one's list says, and who to write to there. Pressing a
 * filter leaves it out, and See all shows the others in groups. There is no score, and nobody is best
 * (match.ts says how they are sorted). Words: src/lib/raise/brief/words.ts.
 *
 * A firm someone has gone to keeps what is typed there while the list loads again or is filtered.
 */

/** Firms shown at first, and added by each Show more. */
const PAGE = 20;

/** What the founder has pressed. */
export interface FirmsView {
  /** Filters left out. */
  left: ReadonlySet<FilterKey>;
  /** Every firm in groups, and not only the ones that fit. */
  all: boolean;
  /** Of all of them, only those with nobody on the board. */
  nobodyOnly: boolean;
  shown: number;
}
export const FIRST_VIEW: FirmsView = { left: new Set(), all: false, nobodyOnly: false, shown: PAGE };
/** See all, and what goes back from it: where focus lands once the other has gone. */
export const VIEW_IDS = { all: "firms-all", back: "firms-back" } as const;
const FILTERS_ID = "firms-filters";

function Filters({ keys, left, brief, country, onPress }: { keys: readonly FilterKey[]; left: ReadonlySet<FilterKey>; brief: RaiseBriefAnswers; country: string; onPress: (key: FilterKey) => void }) {
  return (
    <div role="group" aria-labelledby={FILTERS_ID} className="flex flex-wrap items-center gap-1.5">
      {keys.map((k) => {
        const on = !left.has(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onPress(k)}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 ${
              on
                ? "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100"
                : "border-dashed border-neutral-400 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-600 dark:text-neutral-400 dark:hover:bg-neutral-900"
            }`}
          >
            {on ? <Tick size={13} aria-hidden /> : null} {filterLabel(k, brief, country)}
          </button>
        );
      })}
      <span id={FILTERS_ID} className="ml-1 text-neutral-500">
        {BRIEF_WORDS.leaveOut}
      </span>
    </div>
  );
}

const nobodyThere = (f: FirmLine) => !f.person && !f.written;

/**
 * The card. `firms`: the newest answer, null until one comes, and when it was asked for. `onAgain`: ask
 * once more. `onBoard`: go back to the board, where the people written to are.
 */
export function FirmMatches({
  firms: { data, at, state },
  countries,
  kit,
  linked,
  view,
  onView,
  landOn,
  onPaste,
  onAgain,
  onBoard,
}: {
  firms: { data: Extract<InvestorFirms, { show: true }> | null; at: number; state: "loading" | "failed" | "ready" };
  countries: readonly FindChoice[];
  /** Intros are in the brand's plan, and on. */
  kit: boolean;
  linked: boolean;
  view: FirmsView;
  onView: (next: FirmsView) => void;
  landOn: (ids: readonly string[]) => void;
  onPaste: () => void;
  onAgain: () => void;
  onBoard: () => void;
}) {
  const [rows, setRows] = useState<Readonly<Record<string, Row>>>({});
  /** When someone was added at each firm, to tell which answers have them. */
  const doneAt = useRef(new Map<string, number>());
  const change = (id: string, next: Row) => setRows((r) => ({ ...r, [id]: { ...r[id], ...next } }));
  const send = useSendAtFirm({
    change,
    landOn,
    onDone: (id, done) => {
      doneAt.current.set(id, performance.now());
      setRows((r) => ({ ...r, [id]: { done } }));
      landOn([introId(id)]);
    },
    // A firm that is gone stays until the next answer, saying so.
    onGone: (what) => void (what === "person" && onAgain()),
  });
  // An answer asked for after an add has it, so that firm's row goes back to what its line says.
  useEffect(() => setRows((r) => Object.fromEntries(Object.entries(r).filter(([id, row]) => !row.done || (doneAt.current.get(id) ?? 0) >= at))), [at]);

  const sorted = useMemo(() => sortFirms(data?.firms ?? [], view.left), [data, view.left]);
  const card = (children: ReactNode) => (
    <PanelCard title={BRIEF_WORDS.lists} note={data ? firmsCount(data.total) : undefined} action={<Button onClick={onPaste}>{PASTE_WORDS.button}</Button>}>
      {/* The firms that came before stay, and it says when a newer answer didn't come. */}
      <div aria-live="polite" className="empty:hidden">
        {state === "failed" ? <Banner tone="err">{BRIEF_MESSAGES.firms_not_loaded}</Banner> : data ? null : <p className="text-neutral-600 dark:text-neutral-400">{FIND_WORDS.loading}</p>}
      </div>
      {state === "failed" ? <Button onClick={onAgain}>{FIND_WORDS.tryAgain}</Button> : null}
      {children}
    </PanelCard>
  );
  if (!data) return card(null);

  const { brief, firms, total, complete } = data;
  const country = brief ? countryIn(countries, brief.country) : "";
  const { matches, written, silent, shown } = sorted;
  const keys = silent ? [] : shown;
  const on = keys.filter((k) => !view.left.has(k));
  const { said, rest } = brief ? listLines(sorted, brief, country, on) : { said: BRIEF_WORDS.saveFirst, rest: "" };

  const groups = !view.all ? [{ title: "", firms: brief ? matches : [] }] : !brief ? [{ title: "", firms }] : (["matches", "written", "unsaid", "out"] as const).map((k) => ({ title: GROUP_WORDS[k], firms: sorted[k] }));
  const wanted = (f: FirmLine) => !(view.all && view.nobodyOnly) || nobodyThere(f) || rows[f.id]?.open;
  const listed = groups.flatMap((g) => g.firms.filter(wanted));
  const drawn = new Set(listed.filter((f, i) => i < view.shown || rows[f.id]?.open));
  const next = listed.find((f) => !drawn.has(f));
  const now = new Date();
  const actions = {
    kit,
    linked,
    onOpen: (f: FirmLine) => {
      change(f.id, { open: true });
      landOn([f.people[0] ? thereId(f.id, f.people[0].id) : firstId(f.id)]);
    },
    onClose: (f: FirmLine) => {
      if (rows[f.id]?.busy) return;
      change(f.id, { open: false, error: undefined });
      landOn([addId(f.id), rowId(f.id)]);
    },
    onSend: (firm: FirmThere, who: Parameters<typeof send>[1], name: string) => void send(firm, who, name),
    onUse: ({ companyId: id }: FirmThere, typed?: FirmRowState["sent"]) => typed && !rows[id]?.busy && change(id, { other: true, sent: typed }),
    onOther: ({ companyId: id }: FirmThere) => {
      if (rows[id]?.busy) return;
      change(id, { other: true, error: undefined });
      landOn([firstId(id)]);
    },
  };

  return card(
    <>
      {brief && keys.length ? (
        <Filters
          keys={keys}
          left={view.left}
          brief={brief}
          country={country}
          onPress={(k) => {
            const left = new Set(view.left);
            if (!left.delete(k)) left.add(k);
            onView({ ...view, left });
          }}
        />
      ) : null}
      {/* Read out as it changes: how many fit, or why none does. */}
      <p aria-live="polite" className={matches.length && brief ? "font-semibold" : ""}>
        {said}
      </p>
      {brief && !silent && !matches.length && written.length ? <Button onClick={onBoard}>{BRIEF_WORDS.seeBoard}</Button> : null}
      {view.all ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              id={VIEW_IDS.back}
              onClick={() => {
                onView({ ...view, all: false, nobodyOnly: false, shown: PAGE });
                landOn([VIEW_IDS.all]);
              }}
            >
              {brief ? BRIEF_WORDS.onlyFits : FIND_WORDS.close}
            </Button>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={view.nobodyOnly} onChange={(e) => onView({ ...view, nobodyOnly: e.target.checked, shown: PAGE })} />
              {BRIEF_WORDS.nobodyOnly}
            </label>
          </div>
          {rest ? <p className="text-neutral-500">{rest}</p> : null}
          {listed.length ? null : <p>{BRIEF_WORDS.everyoneHas}</p>}
        </div>
      ) : null}
      {groups.map(({ title, firms: inGroup }) => {
        const some = inGroup.filter((f) => drawn.has(f));
        if (!some.length) return null;
        return (
          <div key={title}>
            {title ? <h4 className="pb-1 font-semibold">{title}</h4> : null}
            <ul>
              {some.map((f) => (
                <FirmRow key={f.id} firm={f} row={rows[f.id] ?? {}} keys={on} left={view.left} now={now} {...actions} />
              ))}
            </ul>
          </div>
        );
      })}
      {next ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => {
              onView({ ...view, shown: listed.indexOf(next) + PAGE });
              landOn([rowId(next.id)]);
            }}
          >
            {FIND_WORDS.showMore}
          </Button>
          <span className="text-neutral-500">{showingFirms(drawn.size, listed.length)}</span>
        </div>
      ) : null}
      {view.all ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            id={VIEW_IDS.all}
            onClick={() => {
              onView({ ...view, all: true, shown: PAGE });
              landOn([VIEW_IDS.back]);
            }}
          >
            {seeAll(firms.length)}
          </Button>
          {rest ? <span className="min-w-0 text-neutral-500">{rest}</span> : null}
        </div>
      )}
      {complete ? null : <p className="text-neutral-500">{BRIEF_WORDS.partial}</p>}
      {total > firms.length ? <p className="text-neutral-500">{newestOnly(total, firms.length)}</p> : null}
    </>,
  );
}
