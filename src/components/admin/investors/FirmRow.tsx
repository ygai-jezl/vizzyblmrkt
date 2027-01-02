"use client";

import { Check as Tick, HelpCircle, X } from "lucide-react";
import Link from "next/link";
import { companyHref, personHref } from "@/lib/audience/paths";
import { FILTERS, type FilterKey } from "@/lib/raise/brief/match";
import { atStage, BRIEF_WORDS, chipWords, firmLine, inPeople, notWritten, onBoardAt, VERDICT_WORDS } from "@/lib/raise/brief/words";
import { FIND_WORDS } from "@/lib/raise/find/words";
import { Button } from "../connect/ui";
import { asksForNew, AtFirm, BUSY, link, Out, rowId, type AtFirmActions, type FirmRowState, type FirmThere } from "./AtFirm";
import type { FirmLine } from "./briefApi";
import { linkedinSearch } from "./findApi";

/** One firm on Find investors' own page: what its list says beside each filter in use, who to write to there, and the form for someone new (FirmMatches.tsx draws the list). */

/** `open`: Add a person was pressed there. */
export type Row = FirmRowState & { open?: boolean };

export const addId = (companyId: string) => `firm-${companyId}-add`;
const nameId = (companyId: string) => `firm-${companyId}-name`;

const primary = "inline-flex rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200";

const MARKS = {
  fits: <Tick size={14} aria-hidden className="shrink-0 text-green-700 dark:text-green-400" />,
  out: <X size={14} aria-hidden className="shrink-0 text-red-700 dark:text-red-400" />,
  unknown: <HelpCircle size={14} aria-hidden className="shrink-0 text-neutral-500" />,
} as const;

/**
 * What a firm's list says beside each filter. `keys`: those in use, which say too that it isn't known.
 * One no firm's list can answer has no button, and still shows what a list says, such as a cheque in
 * another currency. `left`: those the founder left out, which say nothing. A mark never says it alone:
 * the words after it are read out.
 */
function Checks({ firm, keys, left }: { firm: FirmLine; keys: readonly FilterKey[]; left: ReadonlySet<FilterKey> }) {
  const said = FILTERS.filter((k) => !left.has(k)).flatMap((k) => {
    const words = chipWords(k, firm.checks[k], keys.includes(k));
    return words ? [{ k, words, verdict: firm.checks[k]?.verdict ?? "unknown", says: !!firm.checks[k]?.says }] : [];
  });
  if (!said.length) return null;
  return (
    <ul className="flex flex-wrap gap-x-3.5 gap-y-1">
      {said.map(({ k, words, verdict, says }) => (
        <li key={k} className={`inline-flex min-w-0 items-center gap-1 ${verdict === "unknown" ? "text-neutral-500" : ""}`}>
          {MARKS[verdict]}
          <span className="min-w-0">
            {words}
            {says ? <span className="sr-only">, {VERDICT_WORDS[verdict]}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Who to write to there, or how far someone has got. */
function standingLine(f: FirmLine): string {
  if (f.person) return f.stage === null ? notWritten(f.person.name) : atStage(f.person.name, f.stage);
  if (f.stage !== null) return onBoardAt(f.stage);
  return f.people.length ? inPeople(f.people.map((p) => p.name), f.more) : BRIEF_WORDS.nobodyThere;
}

export function FirmRow({
  firm,
  row,
  keys,
  left,
  now,
  kit,
  linked,
  onOpen,
  onClose,
  ...actions
}: {
  firm: FirmLine;
  row: Row;
  keys: readonly FilterKey[];
  left: ReadonlySet<FilterKey>;
  now: Date;
  kit: boolean;
  /** Its name opens its page in Companies. */
  linked: boolean;
  onOpen: (firm: FirmLine) => void;
  onClose: (firm: FirmLine) => void;
} & AtFirmActions<FirmThere>) {
  const { id, name, person, people, more } = firm;
  const there: FirmThere = { companyId: id, name, people, more };
  const open = !!row.open && !row.done;
  const drafts = kit && !!person?.intro;
  const line = firmLine(firm, now);
  return (
    <li id={rowId(id)} tabIndex={-1} className="space-y-2 border-t border-neutral-200 py-3 outline-none dark:border-neutral-800">
      <div className="grid items-start gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1">
          <p>
            <span id={nameId(id)} className="font-medium">
              {linked ? (
                <Link href={companyHref(id)} className="hover:underline">
                  {name}
                </Link>
              ) : (
                name
              )}
            </span>{" "}
            {line ? <span className="text-neutral-500">{line}</span> : null}
          </p>
          <Checks firm={firm} keys={keys} left={left} />
          {/* Once it is open, each of them is named below. */}
          {row.done || (open && people.length) ? null : <p className="text-neutral-600 dark:text-neutral-400">{standingLine(firm)}</p>}
        </div>
        {row.done || firm.written ? null : open ? (
          <button key="close" type="button" aria-describedby={nameId(id)} aria-disabled={!!row.busy} onClick={() => onClose(firm)} className={`justify-self-start ${link} ${BUSY}`}>
            {FIND_WORDS.close}
          </button>
        ) : person ? (
          <Link href={`${personHref(person.id)}${drafts ? "#intro" : ""}`} aria-describedby={nameId(id)} className={`justify-self-start ${primary}`}>
            {drafts ? FIND_WORDS.draftIntro : FIND_WORDS.openPage}
          </Link>
        ) : (
          <Button key="add" id={addId(id)} aria-describedby={nameId(id)} onClick={() => onOpen(firm)} className="justify-self-start">
            {BRIEF_WORDS.addPerson}
          </Button>
        )}
      </div>
      {open && asksForNew(there, row) ? <Out href={linkedinSearch(name)}>{FIND_WORDS.lookOnLinkedIn}</Out> : null}
      {open || row.done ? <AtFirm firm={there} row={row} intro={kit} {...actions} /> : null}
    </li>
  );
}
