"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { withNobody } from "@/lib/raise/find/onBoard";
import { FIND_MESSAGES, FIND_WORDS, nobodyLine, showingFirms, startLine } from "@/lib/raise/find/words";
import { Banner, Button } from "../connect/ui";
import { asksForNew, AtFirm, BUSY, button, firstId, introId, link, Out, rowId, useSendAtFirm, type AtFirmActions, type FirmRowState, type Rows } from "./AtFirm";
import { BOARD_IDS, linkedinSearch, loadFoundFirms, type FoundFirm, type FoundFirms } from "./findApi";
import { useLandOn } from "./useLandOn";

/**
 * A person at each firm you found, on the investor board (RAISE_FOUND_FIRMS_ENABLED, ADR-0051), for
 * admins. The board shows people, so a firm added from a search isn't on it until someone there is.
 * One line says how many still have nobody, and opens the list in its place: each firm with a short
 * form for one person, and whoever is in People there already, one press from the board. The line goes
 * once no firm waits. Nothing is looked up here: Look on LinkedIn is a link that opens a search in the
 * person's own browser. Words: src/lib/raise/find/words.ts.
 *
 * The list loads again while it is open, so a firm someone has gone to keeps its row, its place and
 * what is typed there until the list is closed, whatever a newer answer says.
 */

/** Firms shown at first, and added by each Show more. */
const PAGE = 10;
/** Ids to land focus on, once the button that was pressed has gone. */
const PANEL = "firms-list";
const LINE = "firms-line";
/** Once the list has closed, or its line has gone. */
const PAST = [LINE, BOARD_IDS.find, BOARD_IDS.paste] as const;
/** Where focus goes when what has it now goes with the next answer: past the line, or the row of the firm it is at. */
function nextTo(): readonly string[] | null {
  const at = document.activeElement;
  const row = at?.closest('li[id^="firm-"]');
  return at?.id === LINE ? PAST : row ? [row.id] : null;
}

/** The line on the board while firms wait, or while whether any do isn't known. */
function FirmsLine({ said, action, busy = false, onPress }: { said: string; action: string; busy?: boolean; onPress: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900">
      {/* Read out as it changes, after Try again. */}
      <p aria-live="polite" className="min-w-0 flex-1 basis-64 text-neutral-700 dark:text-neutral-300">
        {said}
      </p>
      <button id={LINE} type="button" aria-disabled={busy} onClick={onPress} className={`${button} ${BUSY}`}>
        {action}
      </button>
    </div>
  );
}

function FirmRow({ firm, row, ...actions }: { firm: FoundFirm; row: FirmRowState } & AtFirmActions<FoundFirm>) {
  const lines = [firm.place, firm.investsAt].filter(Boolean).join(" · ");
  return (
    <li id={rowId(firm.companyId)} tabIndex={-1} onFocus={() => actions.onUse(firm)} className="space-y-2 border-t border-neutral-200 py-3 outline-none dark:border-neutral-800">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="min-w-0 font-medium">{firm.name}</span>
        {lines ? <span className="min-w-0 text-xs text-neutral-500">{lines}</span> : null}
        {firm.profile && !row.done ? <Out href={firm.profile}>{FIND_WORDS.profile}</Out> : null}
        {asksForNew(firm, row) ? <Out href={linkedinSearch(firm.name)}>{FIND_WORDS.lookOnLinkedIn}</Out> : null}
      </p>
      <AtFirm firm={firm} row={row} {...actions} />
    </li>
  );
}

/** The list as it is drawn, in place of the line. */
function FirmsPanel({
  firms,
  of,
  rows,
  stage,
  loading,
  problem,
  onMore,
  onAgain,
  onClose,
  ...actions
}: {
  /** The firms shown, and how many there are. */
  firms: readonly FoundFirm[];
  of: number;
  rows: Rows;
  stage: string;
  loading: boolean;
  /** Why the newest answer has no firms, in words. */
  problem: string | null;
  /** More of them can be shown. */
  onMore?: () => void;
  onAgain: () => void;
  onClose: () => void;
} & AtFirmActions<FoundFirm>) {
  return (
    <section
      id={PANEL}
      tabIndex={-1}
      aria-label={FIND_WORDS.atEach}
      className="space-y-3 break-words rounded-lg border border-neutral-200 p-4 text-sm outline-none dark:border-neutral-800"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{FIND_WORDS.atEach}</h3>
        <button type="button" onClick={onClose} className={`ml-auto ${link}`}>
          {FIND_WORDS.close}
        </button>
      </div>
      {/* Read out as it changes: that the firms came, that none waits, or why they didn't load. */}
      <div aria-live="polite">
        {problem ? (
          <Banner tone="err">{problem}</Banner>
        ) : firms.length && stage ? (
          <p className="text-xs text-neutral-500">{startLine(stage)}</p>
        ) : loading ? (
          <p className="text-neutral-600 dark:text-neutral-400">{FIND_WORDS.loading}</p>
        ) : of ? null : (
          <p className="text-neutral-600 dark:text-neutral-400">{FIND_WORDS.allDone}</p>
        )}
      </div>
      {problem ? <Button onClick={onAgain}>{FIND_WORDS.tryAgain}</Button> : null}
      {firms.length ? (
        <ul>
          {firms.map((f) => (
            <FirmRow key={f.companyId} firm={f} row={rows[f.companyId] ?? {}} {...actions} />
          ))}
        </ul>
      ) : null}
      {of > firms.length ? (
        <div className="flex flex-wrap items-center gap-3">
          {onMore ? <Button onClick={onMore}>{FIND_WORDS.showMore}</Button> : null}
          <span className="min-w-0 text-xs text-neutral-500">
            {showingFirms(firms.length, of)}
            {!onMore && firms.length ? ` ${FIND_WORDS.restLater}` : ""}
          </span>
        </div>
      ) : null}
    </section>
  );
}

type Found = Extract<FoundFirms, { show: true }>;
interface FirmsState {
  /** The newest answer, less the firms done since it was asked for: who still waits. Null until one comes. */
  found: Found | null;
  /** The open list, in the order it is drawn; null while it is closed. */
  listed: readonly FoundFirm[] | null;
  shown: number;
  rows: Rows;
}

const rowsWhere = (rows: Rows, keep: (row: FirmRowState) => boolean): Rows => Object.fromEntries(Object.entries(rows).filter(([, row]) => keep(row)));

/** The open list with a newer answer: firms new to it come first, and the others keep their places. */
function inPlace(listed: readonly FoundFirm[], firms: readonly FoundFirm[]): FoundFirm[] {
  const now = new Map(firms.map((f) => [f.companyId, f]));
  const had = new Set(listed.map((f) => f.companyId));
  return [...firms.filter((f) => !had.has(f.companyId)), ...listed.map((f) => now.get(f.companyId) ?? f)];
}

const without = (found: Found | null, companyId: string): Found | null =>
  found?.firms.some((f) => f.companyId === companyId) ? { ...found, firms: found.firms.filter((f) => f.companyId !== companyId), total: found.total - 1 } : found;

/**
 * What the board draws for the firms that wait: the line, or the list while it is open. When they
 * can't be read and none is known of, the line says that instead. Nothing loads while `on` is false.
 * `drawn`: the board has loaded, so what this gives is on the page. `opens`: open the list now, told
 * back with `onOpened`. `addedFirms`: a new array once a list was added, so the firms on it are read.
 * `onBoard`: the Firm of everyone on the board. `onPlaced`: someone new is on it, so it loads again.
 */
export function useFoundFirms({
  on,
  drawn,
  opens,
  onOpened,
  addedFirms,
  onBoard,
  onPlaced,
}: {
  on: boolean;
  drawn: boolean;
  opens: boolean;
  onOpened: () => void;
  addedFirms?: readonly string[];
  onBoard: ReadonlyArray<string | null>;
  onPlaced: () => void;
}): ReactNode {
  const [{ found, listed, shown, rows }, setFirms] = useState<FirmsState>({ found: null, listed: null, shown: PAGE, rows: {} });
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const setLandOn = useLandOn(drawn);
  const loads = useRef(0);
  /** The newest load there was when each firm was done: one asked for by then can still list it. */
  const doneAt = useRef(new Map<string, number>());

  const load = useCallback(async () => {
    const mine = ++loads.current;
    setLoading(true);
    const r = await loadFoundFirms();
    // Only the newest answer counts: an older one can still list a firm that has someone now.
    if (mine !== loads.current) return;
    setLoading(false);
    if (!r.ok) return setProblem(FIND_MESSAGES.firms_not_loaded);
    setProblem(r.data.show ? null : FIND_MESSAGES.not_set_up);
    const near = nextTo();
    setLandOn((was) => was ?? near);
    const answer = r.data.show ? r.data : null;
    const firms = answer?.firms.filter((f) => (doneAt.current.get(f.companyId) ?? 0) < mine) ?? [];
    const next = answer && { ...answer, firms, total: answer.total - answer.firms.length + firms.length };
    setFirms((s) => ({ ...s, found: next, listed: s.listed && inPlace(s.listed, firms) }));
  }, [setLandOn]);

  useEffect(() => {
    if (on) void load();
  }, [on, load, addedFirms]);

  /** One that is open already stays as it is. */
  const open = useCallback(() => {
    setFirms((s) => (s.listed ? s : { ...s, listed: s.found?.firms ?? [], shown: PAGE, rows: rowsWhere(s.rows, (row) => !row.done) }));
    setLandOn([PANEL]);
  }, [setLandOn]);

  useEffect(() => {
    if (!on || !opens) return;
    open();
    onOpened();
  }, [on, opens, open, onOpened]);

  /** `next`: what changes in a firm's row. A firm with a row stays listed. */
  const change = (companyId: string, next: FirmRowState) => setFirms((s) => ({ ...s, rows: { ...s.rows, [companyId]: { ...s.rows[companyId], ...next } } }));
  const send = useSendAtFirm({
    change,
    landOn: setLandOn,
    onDone: (id, done) => {
      doneAt.current.set(id, loads.current);
      setFirms((s) => ({ ...s, found: without(s.found, id), rows: { ...s.rows, [id]: { done } } }));
      setLandOn(document.activeElement?.id === LINE ? PAST : [introId(id)]);
      onPlaced();
    },
    onGone: () => void load(),
  });

  if (!on) return null;

  const waiting = withNobody(found?.firms ?? [], onBoard);
  /** Firms that wait and were too many to send. */
  const unsent = found ? found.total - found.firms.length : 0;

  if (!listed) {
    const n = waiting.length + unsent;
    const start = () => {
      open();
      void load();
    };
    if (n) return <FirmsLine said={nobodyLine(n)} action={FIND_WORDS.addPeople} onPress={start} />;
    // Saying nothing here would say that none waits, and that isn't known.
    if (problem !== FIND_MESSAGES.firms_not_loaded) return null;
    return <FirmsLine said={loading ? FIND_WORDS.loading : problem} action={FIND_WORDS.tryAgain} busy={loading} onPress={() => void (loading || load())} />;
  }

  const waits = new Set(waiting.map((f) => f.companyId));
  const all = listed.filter((f) => rows[f.companyId] || waits.has(f.companyId));
  const firms = all.filter((f, i) => i < shown || rows[f.companyId]);
  const next = all.find((f) => !firms.includes(f));
  return (
    <FirmsPanel
      firms={firms}
      of={all.length + unsent}
      rows={rows}
      stage={found?.stage ?? ""}
      loading={loading}
      problem={loading ? null : problem}
      onSend={(firm, who, name) => void send(firm, who, name)}
      onUse={({ companyId: id }, typed) => {
        if (!rows[id] || (typed && !rows[id].other)) change(id, typed ? { other: true } : {});
      }}
      onOther={({ companyId: id }) => {
        if (rows[id]?.busy) return;
        change(id, { other: true, error: undefined });
        setLandOn([firstId(id)]);
      }}
      onMore={
        next &&
        (() => {
          setFirms((s) => ({ ...s, shown: all.indexOf(next) + PAGE }));
          setLandOn([rowId(next.companyId)]);
        })
      }
      onAgain={() => {
        void load();
        setLandOn([PANEL]);
      }}
      onClose={() => {
        // One whose add is on its way keeps its row, so its answer has somewhere to go.
        setFirms((s) => ({ ...s, listed: null, rows: rowsWhere(s.rows, (row) => !!row.busy) }));
        setLandOn(PAST);
      }}
    />
  );
}
