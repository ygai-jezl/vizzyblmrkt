"use client";

import Link from "next/link";
import { useRef, type FormEvent } from "react";
import { NAME_MAX } from "@/lib/audience/newPerson";
import { personHref } from "@/lib/audience/paths";
import { FIND_WORDS, findErrorText, moreThere, placedLine, worksThere } from "@/lib/raise/find/words";
import { Badge, Banner, Button, inputClass } from "../connect/ui";
import { addAtFirm, type AtFirmAnswer } from "./findApi";

/**
 * Someone at one firm, for the investor board: whoever is in People there already, one press from it,
 * and a short form for someone new. A person at each firm you found draws it on the board
 * (FoundFirms.tsx), and Find investors at a firm on the brand's own lists (FirmMatches.tsx). The two are
 * never drawn together, so a firm's ids are the same on both. What each firm's row holds is kept by
 * whoever draws it. Words: src/lib/raise/find/words.ts.
 */

export type Words = { firstName: string; lastName: string; reach: string };
/** Someone new at a firm, or someone in People there, by their id. */
export type Who = Words | { personId: string };

/** A firm, as this needs it: the people there aren't on the board, and `more` of them aren't named. */
export interface FirmThere {
  companyId: string;
  name: string;
  people: ReadonlyArray<{ id: string; name: string }>;
  more: number;
}

/** One firm's row, from when someone first goes to it. */
export interface FirmRowState {
  /** An add is on its way: of someone new, or of someone there already. */
  busy?: "new" | "there";
  /** What was typed or sent, for a form drawn again. */
  sent?: Words;
  /** The form for someone new is wanted, or in use, where someone in People works there already. */
  other?: boolean;
  /** In People after an add that didn't reach the board, so offered first. */
  offer?: { id: string; name: string };
  /** Someone is on the board there now. */
  done?: AtFirmAnswer;
  /** `personId`: someone already in People whose own page says more. */
  error?: { text: string; personId?: string };
}
export type Rows = Readonly<Record<string, FirmRowState>>;

export const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
export const link = "underline underline-offset-2";
export const button = "rounded-md border border-neutral-300 bg-white px-3 py-1 font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-900";
/** While a firm's add is on its way its buttons do nothing, but keep focus, for a try that didn't work. */
export const BUSY = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Ids to land focus on, once the button that was pressed has gone. */
export const rowId = (companyId: string) => `firm-${companyId}`;
export const introId = (companyId: string) => `firm-${companyId}-next`;
export const firstId = (companyId: string) => `firm-${companyId}-first`;
export const thereId = (companyId: string, personId: string) => `firm-${companyId}-${personId}`;

/** A link out of YouGrow, in a tab of its own. */
export function Out({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`text-xs text-neutral-600 dark:text-neutral-400 ${link}`}>
      {children}
    </a>
  );
}

const peopleOf = (firm: FirmThere, { offer }: FirmRowState) => (offer ? [offer, ...firm.people.filter((p) => p.id !== offer.id)] : firm.people);
/** Whether the form for someone new is drawn. */
export const asksForNew = (firm: FirmThere, row: FirmRowState): boolean => !row.done && (!peopleOf(firm, row).length || !!row.other);

function Typed({ id, name, children, max, busy, value, wide = false }: { id: string; name: keyof Words; children: string; max: number; busy: boolean; value?: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 space-y-1 ${wide ? "flex-[2] basis-56" : "flex-1 basis-32"}`}>
      <label htmlFor={id} className={label}>
        {children}
      </label>
      <input id={id} name={name} maxLength={max} autoComplete="off" readOnly={busy} defaultValue={value} className={inputClass} />
    </div>
  );
}

function wordsIn(form: HTMLFormElement): Words {
  const typed = new FormData(form);
  const text = (name: keyof Words) => String(typed.get(name) ?? "");
  return { firstName: text("firstName"), lastName: text("lastName"), reach: text("reach") };
}

export interface AtFirmActions<F extends FirmThere> {
  /** `name`: theirs, as it is typed or in People. */
  onSend: (firm: F, who: Who, name: string) => void;
  /** Someone went to this firm, or into its form, which holds `typed`. */
  onUse: (firm: F, typed?: Words) => void;
  onOther: (firm: F) => void;
}

/** `intro`: false on a plan with no intros to draft, so someone added there leads to their page. */
export function AtFirm<F extends FirmThere>({ firm, row, intro = true, onSend, onUse, onOther }: { firm: F; row: FirmRowState; intro?: boolean } & AtFirmActions<F>) {
  const { done, error } = row;
  const busy = !!row.busy;
  const people = peopleOf(firm, row);
  const asks = asksForNew(firm, row);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const who = wordsIn(e.currentTarget);
    onSend(firm, who, `${who.firstName} ${who.lastName}`.trim());
  };
  const drafts = intro && !!done?.intro;
  return (
    <>
      {!done && people.length ? (
        <ul className="space-y-2">
          {people.map((p, i) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="min-w-0">{worksThere(p.name)}</span>
              <Button id={thereId(firm.companyId, p.id)} aria-disabled={busy} className={BUSY} onClick={() => onSend(firm, { personId: p.id }, p.name)}>
                {FIND_WORDS.putOnBoard}
              </Button>
              {!asks && i === people.length - 1 ? (
                <button type="button" aria-disabled={busy} onClick={() => onOther(firm)} className={`${link} ${BUSY}`}>
                  {FIND_WORDS.someoneElse}
                </button>
              ) : null}
            </li>
          ))}
          {firm.more ? <li className="text-xs text-neutral-500">{moreThere(firm.more)}</li> : null}
        </ul>
      ) : null}
      {asks ? (
        <form
          onSubmit={submit}
          onFocus={(e) => onUse(firm, wordsIn(e.currentTarget))}
          onChange={(e) => onUse(firm, wordsIn(e.currentTarget))}
          aria-label={firm.name}
          className="flex flex-wrap items-end gap-x-3 gap-y-2"
        >
          <Typed id={firstId(firm.companyId)} name="firstName" max={NAME_MAX} busy={busy} value={row.sent?.firstName}>
            {FIND_WORDS.firstName}
          </Typed>
          <Typed id={`firm-${firm.companyId}-last`} name="lastName" max={NAME_MAX} busy={busy} value={row.sent?.lastName}>
            {FIND_WORDS.lastName}
          </Typed>
          <Typed id={`firm-${firm.companyId}-reach`} name="reach" max={500} busy={busy} value={row.sent?.reach} wide>
            {FIND_WORDS.reach}
          </Typed>
          <Button type="submit" aria-disabled={busy} className={BUSY}>
            {row.busy === "new" ? FIND_WORDS.adding : FIND_WORDS.addToBoard}
          </Button>
        </form>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* Read out as it changes: that they are on the board, or why not. */}
        <div aria-live="polite" className={done ? "min-w-0" : "w-full"}>
          {done ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Badge tone="green">{FIND_WORDS.onBoard}</Badge>
              <span className="min-w-0">{placedLine(done.outcome, done.person.name, done.stage)}</span>
            </p>
          ) : error ? (
            <Banner tone="err">
              {error.text}
              {error.personId ? (
                <>
                  {" "}
                  <Link href={personHref(error.personId)} className={link}>
                    {FIND_WORDS.openPage}
                  </Link>
                </>
              ) : null}
            </Banner>
          ) : null}
        </div>
        {done ? (
          <Link id={introId(firm.companyId)} href={`${personHref(done.person.id)}${drafts ? "#intro" : ""}`} className={button}>
            {drafts ? FIND_WORDS.draftIntro : FIND_WORDS.openPage}
          </Link>
        ) : null}
      </div>
    </>
  );
}

/**
 * Sends an add, one at a time for each firm, and says what its row holds then. `change` adds to a firm's
 * row, and `landOn` moves focus once that is drawn. `onDone`: someone is on the board there. `onGone`:
 * the firm, or someone at it, isn't there any more, so what the list says of it is old.
 */
export function useSendAtFirm({
  change,
  landOn,
  onDone,
  onGone,
}: {
  change: (companyId: string, next: FirmRowState) => void;
  landOn: (ids: readonly string[]) => void;
  onDone: (companyId: string, answer: AtFirmAnswer) => void;
  onGone: (what: "firm" | "person") => void;
}): (firm: FirmThere, who: Who, name: string) => Promise<void> {
  /** Firms whose add is on its way. A second press can come before the row is drawn busy. */
  const sending = useRef(new Set<string>());
  return async (firm, who, name) => {
    const id = firm.companyId;
    if (sending.current.has(id)) return;
    sending.current.add(id);
    const typed = "personId" in who ? null : who;
    change(id, { busy: typed ? "new" : "there", error: undefined, ...(typed ? { sent: typed } : {}) });
    const r = await addAtFirm({ companyId: id, ...who });
    sending.current.delete(id);
    if (r.ok) return onDone(id, r.data);
    const { error, personId } = r.data;
    const theirs = error === "elsewhere" || error === "not_in_everyone";
    // In People now, though not on the board: offered by one press, in place of the form they were typed in.
    const offer = error === "not_placed" && personId ? { id: personId, name } : null;
    change(id, {
      busy: undefined,
      error: { text: findErrorText(r.data), ...(theirs && personId ? { personId } : {}) },
      ...(offer ? { offer, ...(typed ? { other: false, sent: undefined } : {}) } : {}),
      ...(error === "person_gone" ? { offer: undefined } : {}),
    });
    if (offer) landOn([thereId(id, offer.id)]);
    if (error === "person_gone" || error === "firm_gone") onGone(error === "firm_gone" ? "firm" : "person");
  };
}
