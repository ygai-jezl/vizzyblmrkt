"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import { NAME_MAX } from "@/lib/audience/newPerson";
import { personHref } from "@/lib/audience/paths";
import { withNobody } from "@/lib/raise/find/onBoard";
import { FIND_MESSAGES, FIND_WORDS, findErrorText, moreThere, nobodyLine, placedLine, showingFirms, startLine, worksThere } from "@/lib/raise/find/words";
import { Badge, Banner, Button, inputClass } from "../connect/ui";
import { addAtFirm, linkedinSearch, loadFoundFirms, takesFocus, type AtFirmAnswer, type FoundFirm, type FoundFirms } from "./findApi";

/**
 * A person at each firm you found, on the investor board (RAISE_FOUND_FIRMS_ENABLED, ADR-0051), for
 * admins. The board shows people, so a firm added from a search isn't on it until someone there is.
 * One line says how many still have nobody, and opens the list in its place: each firm with a short
 * form for one person, or whoever is in People there already, one press from the board. The line goes
 * once no firm waits. Nothing is looked up here: Look on LinkedIn is a link that opens a search in the
 * person's own browser. Words: src/lib/raise/find/words.ts.
 */

/** One firm's row since the list was opened. */
export interface FirmRowState {
  busy?: boolean;
  /** Someone else was asked for, where someone in People works there already. */
  other?: boolean;
  /** Someone is on the board there now. The firm stays listed with it until the list is closed. */
  done?: { firm: FoundFirm; answer: AtFirmAnswer };
  /** `personId`: someone already in People whose own page says more. */
  error?: { text: string; personId?: string };
}
type Rows = Readonly<Record<string, FirmRowState>>;
/** Someone new at a firm, or someone in People there, by their id. */
type Who = { firstName: string; lastName: string; reach: string } | { personId: string };

/** Firms shown at first, and added by each Show more. */
const PAGE = 10;
const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const link = "underline underline-offset-2";
const button = "rounded-md border border-neutral-300 bg-white px-3 py-1 font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-900";
/** While a firm's add is on its way its buttons do nothing, but keep focus, for a try that didn't work. */
const BUSY = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const introId = (companyId: string) => `firm-${companyId}-next`;
const rowId = (companyId: string) => `firm-${companyId}`;

/** The line on the board while firms wait. No hooks. */
export function FirmsLine({ n, onOpen, buttonRef }: { n: number; onOpen: () => void; buttonRef?: Ref<HTMLButtonElement> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900">
      <p className="min-w-0 flex-1 basis-64 text-neutral-700 dark:text-neutral-300">{nobodyLine(n)}</p>
      <button ref={buttonRef} type="button" onClick={onOpen} className={button}>
        {FIND_WORDS.addPeople}
      </button>
    </div>
  );
}

function Out({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`text-xs text-neutral-600 dark:text-neutral-400 ${link}`}>
      {children}
    </a>
  );
}

function Typed({ id, name, children, max, busy, wide = false, start = false }: { id: string; name: string; children: string; max: number; busy?: boolean; wide?: boolean; start?: boolean }) {
  return (
    <div className={`min-w-0 space-y-1 ${wide ? "flex-[2] basis-56" : "flex-1 basis-32"}`}>
      <label htmlFor={id} className={label}>
        {children}
      </label>
      <input id={id} name={name} maxLength={max} autoComplete="off" readOnly={busy} autoFocus={start} className={inputClass} />
    </div>
  );
}

function FirmRow({
  firm,
  row,
  onSend,
  onOther,
}: {
  firm: FoundFirm;
  row: FirmRowState;
  onSend: (firm: FoundFirm, who: Who) => void;
  onOther: (firm: FoundFirm) => void;
}) {
  const lines = [firm.place, firm.investsAt].filter(Boolean).join(" · ");
  const asks = !row.done && (!firm.people.length || !!row.other);
  const offers = !row.done && !asks;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const typed = new FormData(e.currentTarget);
    const text = (name: string) => String(typed.get(name) ?? "");
    onSend(firm, { firstName: text("firstName"), lastName: text("lastName"), reach: text("reach") });
  };
  const id = (part: string) => `firm-${firm.companyId}-${part}`;
  return (
    <li id={rowId(firm.companyId)} tabIndex={-1} className="space-y-2 border-t border-neutral-200 py-3 outline-none dark:border-neutral-800">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">{firm.name}</span>
        {lines ? <span className="text-xs text-neutral-500">{lines}</span> : null}
        {firm.profile && !row.done ? <Out href={firm.profile}>{FIND_WORDS.profile}</Out> : null}
        {asks ? <Out href={linkedinSearch(firm.name)}>{FIND_WORDS.lookOnLinkedIn}</Out> : null}
      </p>
      {asks ? (
        <form onSubmit={submit} aria-label={firm.name} className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <Typed id={id("first")} name="firstName" max={NAME_MAX} busy={row.busy} start={row.other}>
            {FIND_WORDS.firstName}
          </Typed>
          <Typed id={id("last")} name="lastName" max={NAME_MAX} busy={row.busy}>
            {FIND_WORDS.lastName}
          </Typed>
          <Typed id={id("reach")} name="reach" max={500} busy={row.busy} wide>
            {FIND_WORDS.reach}
          </Typed>
          <Button type="submit" aria-disabled={row.busy} className={BUSY}>
            {row.busy ? FIND_WORDS.adding : FIND_WORDS.addToBoard}
          </Button>
        </form>
      ) : null}
      {offers ? (
        <ul className="space-y-2">
          {firm.people.map((p, i) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span>{worksThere(p.name)}</span>
              <Button aria-disabled={row.busy} className={BUSY} onClick={() => onSend(firm, { personId: p.id })}>
                {FIND_WORDS.putOnBoard}
              </Button>
              {i === firm.people.length - 1 ? (
                <button type="button" aria-disabled={row.busy} onClick={() => onOther(firm)} className={`${link} ${BUSY}`}>
                  {FIND_WORDS.someoneElse}
                </button>
              ) : null}
            </li>
          ))}
          {firm.more ? <li className="text-xs text-neutral-500">{moreThere(firm.more)}</li> : null}
        </ul>
      ) : null}
      {/* Read out as it changes: that they are on the board, or why not. */}
      <div aria-live="polite">
        {row.done ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Badge tone="green">{FIND_WORDS.onBoard}</Badge>
            <span>{placedLine(row.done.answer.outcome, row.done.answer.person.name, row.done.answer.stage)}</span>
            <Link id={introId(firm.companyId)} href={`${personHref(row.done.answer.person.id)}${row.done.answer.intro ? "#intro" : ""}`} className={button}>
              {row.done.answer.intro ? FIND_WORDS.draftIntro : FIND_WORDS.openPage}
            </Link>
          </p>
        ) : row.error ? (
          <Banner tone="err">
            {row.error.text}
            {row.error.personId ? (
              <>
                {" "}
                <Link href={personHref(row.error.personId)} className={link}>
                  {FIND_WORDS.openPage}
                </Link>
              </>
            ) : null}
          </Banner>
        ) : null}
      </div>
    </li>
  );
}

/** The list as it is drawn, in place of the line. No hooks. */
export function FirmsPanel({
  firms,
  of,
  rows,
  stage,
  state,
  onSend,
  onOther,
  onMore,
  onClose,
}: {
  /** The firms shown, and how many there are. */
  firms: readonly FoundFirm[];
  of: number;
  rows: Rows;
  stage: string;
  state: "ready" | "loading" | "failed";
  onSend: (firm: FoundFirm, who: Who) => void;
  onOther: (firm: FoundFirm) => void;
  /** More of them can be shown. */
  onMore?: () => void;
  onClose: () => void;
}) {
  return (
    <section ref={takesFocus} tabIndex={-1} aria-label={FIND_WORDS.atEach} className="space-y-3 rounded-lg border border-neutral-200 p-4 text-sm outline-none dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{FIND_WORDS.atEach}</h3>
        <button type="button" onClick={onClose} className={`ml-auto ${link}`}>
          {FIND_WORDS.close}
        </button>
      </div>
      {state === "failed" ? (
        <Banner tone="err">{FIND_MESSAGES.firms_not_loaded}</Banner>
      ) : !firms.length ? (
        <p className="text-neutral-600 dark:text-neutral-400">{state === "loading" ? FIND_WORDS.loading : FIND_WORDS.allDone}</p>
      ) : (
        <>
          <p className="text-xs text-neutral-500">{startLine(stage)}</p>
          <ul>
            {firms.map((f) => (
              <FirmRow key={f.companyId} firm={f} row={rows[f.companyId] ?? {}} onSend={onSend} onOther={onOther} />
            ))}
          </ul>
          {of > firms.length ? (
            <div className="flex flex-wrap items-center gap-3">
              {onMore ? <Button onClick={onMore}>{FIND_WORDS.showMore}</Button> : null}
              <span className="text-xs text-neutral-500">{showingFirms(firms.length, of)}</span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * What the board draws for the firms that wait: the line, or the list while it is open. Nothing loads
 * while `on` is false. `opens`: open the list now, told back with `onOpened`. `addedFirms`: a new array
 * once a list was added, so the firms on it are read. `onBoard`: the Firm of everyone on the board.
 * `onPlaced`: someone new is on it, so it loads again.
 */
export function useFoundFirms({
  on,
  opens,
  onOpened,
  addedFirms,
  onBoard,
  onPlaced,
}: {
  on: boolean;
  opens: boolean;
  onOpened: () => void;
  addedFirms?: readonly string[];
  onBoard: ReadonlyArray<string | null>;
  onPlaced: () => void;
}): ReactNode {
  const [found, setFound] = useState<Extract<FoundFirms, { show: true }> | null>(null);
  const [state, setState] = useState<"ready" | "loading" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Rows>({});
  const [shown, setShown] = useState(PAGE);
  /** What to land on, by its id, once the button that was pressed has gone. */
  const [landOn, setLandOn] = useState<string | null>(null);
  const loads = useRef(0);
  /** Firms whose add is on its way. A second press can come before the row is drawn busy. */
  const sending = useRef(new Set<string>());
  const opener = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);

  const load = useCallback(async () => {
    const mine = ++loads.current;
    setState("loading");
    const r = await loadFoundFirms();
    // Only the newest answer counts: an older one can still list a firm that has someone now.
    if (mine !== loads.current) return;
    setState(r.ok ? "ready" : "failed");
    if (r.ok) setFound(r.data.show ? r.data : null);
  }, []);

  useEffect(() => {
    if (on) void load();
  }, [on, load, addedFirms]);

  useEffect(() => {
    if (!on || !opens) return;
    setShown(PAGE);
    setOpen(true);
    onOpened();
  }, [on, opens, onOpened]);

  // Close hands focus back to the line's button, where the line is still there.
  useEffect(() => {
    if (open || !closed.current) return;
    closed.current = false;
    opener.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!landOn) return;
    // Someone already typing at another firm stays there.
    if (!document.activeElement || document.activeElement === document.body) document.getElementById(landOn)?.focus();
    setLandOn(null);
  }, [landOn]);

  if (!on) return null;

  const firms = found?.firms ?? [];
  const isDone = (f: FoundFirm) => !!rows[f.companyId]?.done;
  const waiting = withNobody(firms, onBoard).filter((f) => !isDone(f));
  /** Firms that wait and were too many to send. */
  const unsent = (found?.total ?? 0) - firms.length;

  if (!open) {
    const n = waiting.length + unsent;
    const start = () => {
      setShown(PAGE);
      setOpen(true);
      void load();
    };
    return n ? <FirmsLine n={n} onOpen={start} buttonRef={opener} /> : null;
  }

  const row = (firm: FoundFirm, next: FirmRowState) => setRows((all) => ({ ...all, [firm.companyId]: { ...all[firm.companyId], ...next } }));
  const send = async (firm: FoundFirm, who: Who) => {
    if (sending.current.has(firm.companyId)) return;
    sending.current.add(firm.companyId);
    row(firm, { busy: true, error: undefined });
    const r = await addAtFirm({ companyId: firm.companyId, ...who });
    sending.current.delete(firm.companyId);
    if (r.ok) {
      row(firm, { busy: false, done: { firm, answer: r.data } });
      setLandOn(introId(firm.companyId));
      return onPlaced();
    }
    const { error, personId } = r.data;
    const theirs = error === "elsewhere" || error === "not_in_everyone";
    // In People now, though not on the board: the list offers them, by one press.
    const offer = error === "not_placed";
    row(firm, { busy: false, error: { text: findErrorText(r.data), ...(theirs && personId ? { personId } : {}) }, ...(offer ? { other: false } : {}) });
    if (offer) void load();
  };
  const close = () => {
    setFound((f) => f && { ...f, firms: f.firms.filter((x) => !isDone(x)), total: f.total - f.firms.filter(isDone).length });
    setRows({});
    setOpen(false);
    closed.current = true;
  };

  // Those done since it was opened stay, though a newer answer leaves them out.
  const kept = Object.values(rows).flatMap((r) => (r.done && !firms.some((f) => f.companyId === r.done!.firm.companyId) ? [r.done.firm] : []));
  const listed = [...kept, ...firms.filter((f) => isDone(f) || waiting.includes(f))];
  const more = () => {
    setLandOn(rowId(listed[shown]!.companyId));
    setShown((n) => n + PAGE);
  };
  return (
    <FirmsPanel
      firms={listed.slice(0, shown)}
      of={listed.length + unsent}
      rows={rows}
      stage={found?.stage ?? ""}
      state={state}
      onSend={(firm, who) => void send(firm, who)}
      onOther={(firm) => !rows[firm.companyId]?.busy && row(firm, { other: true, error: undefined })}
      onMore={listed.length > shown ? more : undefined}
      onClose={close}
    />
  );
}
