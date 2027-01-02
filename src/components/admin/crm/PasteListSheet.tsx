"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  PASTE_BOARD_WORDS,
  PASTE_KEEP_WORDS,
  PASTE_MESSAGES,
  PASTE_WORDS,
  addWords,
  fromReview,
  timelineDetail,
  toolAddedLine,
  toolAddedTitle,
  toolCardTitle,
} from "@/lib/crm/paste/words";
import { FIND_WORDS, NEXT_LINE, NEXT_LINE_HERE } from "@/lib/raise/find/words";
import type { BoardChoice } from "@/lib/crm/paste/board";
import { PasteKeepPreview } from "./PasteKeepPreview";
import { PasteWorking } from "./PasteWorking";
import { parseSheet } from "@/lib/crm/paste/parse";
import type { SheetPart } from "@/lib/crm/paste/sheet";
import { SHEET_WORDS, afterLine, nextWords, partLine } from "@/lib/crm/paste/sheetWords";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { LIST_MESSAGES, LIST_WORDS, pasteJoinsLine } from "@/lib/lists/words";
import { api } from "../connect/api";
import { Modal } from "../email/Modal";
import { Banner, Button, inputClass } from "../connect/ui";
import { PublicListCard } from "./PublicListCard";
import {
  addedLines,
  addList,
  boxMessage,
  checkBox,
  columnChip,
  dismissList,
  firmsOn,
  kindWord,
  noteLines,
  notAdded,
  openList,
  pasteError,
  readList,
  readSheet,
  sheetSource,
  skippedLines,
  viewSummary,
  choicesToSend,
  type AddAnswer,
  type KeepChoices,
  type PasteBatchView,
  type PickedSheet,
  type Skipped,
} from "./pasteApi";

/**
 * Paste a list (RAISE_PASTE_ENABLED), for admins on People: paste rows from a sheet with the
 * header row first, say where the list is from, and read it. The app's own code reads the rows
 * (no AI): a row with an email or a phone is a person, a row with only a firm's web address a
 * company, and every other row is left out with its reason. What will be added waits as one card
 * in Review for 7 days; Add adds everyone on it at Not yet for marketing emails.
 *
 * With `batchId` (Review's link or Vizzy's card, ?paste=) it opens on that waiting list, where the
 * rows left out aren't kept, so it says only how many there were. `openPublicList` opens Start
 * from a public list, as a board with no investors yet does. `onAdded` runs once people were
 * added, when the sheet closes, so the lists behind it reload: it is given the web addresses of the
 * firms on the list, which are in Companies now.
 *
 * A list a connected tool made (view.tool, src/lib/raise/find/) is the same card under its own title,
 * and its last screen says where the firms went and what comes next: `onNext` opens it.
 *
 * With `sheet`, a Google Sheet picked on Find investors (isPickSheetEnabled), its rows are read in
 * place of pasted ones: 50 at a time, each on a card of its own, the next once those are added or
 * have nothing to add.
 */

type Phase = "box" | "reading" | "loading" | "preview" | "nothing" | "adding" | "done";

const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const hint = "block text-xs text-neutral-500";
const chip = "rounded border border-neutral-200 px-1.5 py-0.5 text-xs dark:border-neutral-800";


export function PasteListSheet({
  open,
  onClose,
  onAdded,
  onNext,
  atFirms = false,
  ownPage = false,
  notice = null,
  batchId = null,
  openPublicList = false,
  target = null,
  listsOn = false,
  keepAll = false,
  board = null,
  boardStart = null,
  investors = false,
  sheet = null,
}: {
  open: boolean;
  onClose: () => void;
  onAdded?: (firms: string[]) => void;
  /** After adding firms a tool found: what its last screen opens. Without it that screen has only Done. */
  onNext?: (next: ToolNext) => void;
  /** A person at each firm found is on (RAISE_FOUND_FIRMS_ENABLED): the last screen opens that, not Companies. */
  atFirms?: boolean;
  /** Find investors has a page of its own (RAISE_BRIEF_ENABLED): the last screen says what is there. */
  ownPage?: boolean;
  /** Said over the list it opens on: firms ticked that the tool no longer gives. */
  notice?: string | null;
  /** A waiting list to open on, by its id (?paste=). */
  batchId?: string | null;
  /** Open Start from a public list under the box. */
  openPublicList?: boolean;
  /** Opened from a list (LISTS_ENABLED): the rows join it too, at this stage. */
  target?: { listId: string; stage: string | null; name: string } | null;
  /** Lists are on (LISTS_ENABLED): the box offers Add them to a list. */
  listsOn?: boolean;
  /** Every column is kept (PASTE_KEEP_ALL_ENABLED): the box's lead says so. */
  keepAll?: boolean;
  /** Put them on the board (RAISE_REASONS_ENABLED): the board's stages, for a brand set up for it. */
  board?: BoardChoice | null;
  /** The stage the choice starts at: the board's first open stage when opened from the board, else none. */
  boardStart?: string | null;
  /** Opened from the investor board or Find investors (RAISE_BRIEF_ENABLED): the firms on the list show in Find investors. */
  investors?: boolean;
  /** A Google Sheet to read, in place of the box. */
  sheet?: PickedSheet | null;
}) {
  const [phase, setPhase] = useState<Phase>(batchId ? "loading" : "box");
  const [text, setText] = useState("");
  const [source, setSource] = useState(sheet ? sheetSource(sheet) : "");
  /** Of a picked sheet: the rows read last, and the row they are read on from, the last one added or with nothing to add. */
  const [part, setPart] = useState<SheetPart | null>(null);
  const [after, setAfter] = useState(0);
  const [view, setView] = useState<PasteBatchView | null>(null);
  /** The rows left out, by number and reason: only right after reading, never from Review. */
  const [skipped, setSkipped] = useState<Skipped[] | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [result, setResult] = useState<AddAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  /** Add them to a list (piece E): the list picked in the box, or the one the sheet was opened from. */
  const [lists, setLists] = useState<Array<{ id: string; name: string }> | null>(null);
  const [listId, setListId] = useState<string>(target?.listId ?? "");
  /** Put them on the board: the Stage option picked, or "" for not on the board. */
  const [boardStage, setBoardStage] = useState<string>(board && boardStart && board.stages.some((s) => s.optionId === boardStart) ? boardStart : "");
  /** Columns whose new field names are in use (name_taken): the sheet asks for a name of their own. */
  const [clash, setClash] = useState<string[]>([]);
  /** The rows being read, for the working line; counted in the browser with the same reader. */
  const [readingRows, setReadingRows] = useState<number | undefined>(undefined);
  /** Once added: the firms on the list, by web address, for onAdded. */
  const added = useRef<string[] | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  // Google's Picker has closed, or what was pressed has gone: the keyboard goes on in here.
  useEffect(() => {
    if (sheet && !screen.current?.closest('[role="dialog"]')?.contains(document.activeElement)) screen.current?.focus();
  }, [sheet, phase]);

  useEffect(() => {
    if (!open || !listsOn || target || lists) return;
    void api<{ lists?: Array<{ id: string; name: string }> }>("/api/admin/lists").then((r) => setLists(r.ok ? (r.data.lists ?? []) : []));
  }, [open, listsOn, target, lists]);

  useEffect(() => {
    if (!open || !batchId) return;
    let live = true;
    setPhase("loading");
    void openList(batchId).then((r) => {
      if (!live) return;
      if (!r.ok || !r.data.batch) {
        setError(pasteError(r));
        return setPhase("box");
      }
      setView(r.data.batch);
      setSkipped(null);
      setWarning(r.data.warning ?? null);
      setPhase("preview");
    });
    return () => {
      live = false;
    };
  }, [open, batchId]);

  const startAgain = () => {
    setPhase("box");
    setText("");
    setView(null);
    setSkipped(null);
    setWarning(null);
    setResult(null);
    setError(null);
  };

  const leave = (then: () => void) => {
    if (added.current) onAdded?.(added.current);
    added.current = null;
    startAgain();
    setSource("");
    then();
  };
  const close = () => leave(onClose);

  async function read() {
    const problem = checkBox(sheet?.fileId ?? text, source);
    if (problem) return setError(boxMessage(problem));
    setError(null);
    const parsed = sheet ? null : parseSheet(text);
    setReadingRows(parsed?.ok ? parsed.sheet.rows.length : undefined);
    setPhase("reading");
    const to = [listId ? { listId, stage: target?.listId === listId ? target.stage : null } : null, board && boardStage ? { stage: boardStage } : null, investors] as const;
    const r = sheet ? await readSheet(sheet, after, source, ...to) : await readList(text, source, ...to);
    if (r.ok) setPart(r.data.part ?? null);
    if (r.ok && r.data.batch) {
      setView(r.data.batch);
      setSkipped(r.data.skipped ?? []);
      setWarning(r.data.warning ?? null);
      // The rows are on the card now: the box doesn't hold on to them.
      setText("");
      return setPhase("preview");
    }
    if (r.ok && r.data.error === "nothing_to_add") {
      setSkipped(r.data.skipped ?? []);
      if (r.data.part) setAfter(r.data.part.last);
      return setPhase("nothing");
    }
    setError(r.data?.message ?? pasteError(r));
    setPhase("box");
  }

  async function add(choices?: KeepChoices) {
    if (!view) return;
    setError(null);
    setPhase("adding");
    const r = await addList(view.id, view.rev, choices && view.keep ? choicesToSend(view.keep, choices) : undefined);
    setClash(r.data?.error === "name_taken" ? (r.data.items ?? []) : []);
    if (r.ok && r.data.added) {
      added.current = [...(added.current ?? []), ...firmsOn(view)];
      if (part) setAfter(part.last);
      setResult(r.data);
      return setPhase("done");
    }
    setError(pasteError(r));
    if (r.data?.error === "paste_gone") {
      setView(null);
      return setPhase("box");
    }
    setPhase("preview");
  }

  async function dismiss() {
    if (!view) return;
    setError(null);
    setDismissing(true);
    const r = await dismissList(view.id, view.rev);
    setDismissing(false);
    // Of a picked sheet, only these rows are passed over: the ones after them can still be read.
    if (r.ok && part?.left) {
      setAfter(part.last);
      setView(null);
      return setPhase("box");
    }
    if (r.ok) return close();
    setError(pasteError(r));
    if (r.data?.error === "paste_gone") {
      setView(null);
      setPhase("box");
    }
  }

  const busy = phase === "reading" || phase === "adding" || dismissing;

  const title = sheet ? SHEET_WORDS.title : !view?.tool ? PASTE_WORDS.title : phase === "done" ? FIND_WORDS.button : toolCardTitle(view.counts.companies, view.source);
  /** The rows of a picked sheet after these, where there are more. */
  const next = part?.left ? { words: nextWords(part.left), read: () => void read() } : undefined;

  return (
    <Modal open={open} onClose={close} title={title} wide>
      <div ref={screen} tabIndex={sheet ? -1 : undefined} className="space-y-4 text-sm outline-none">
        {error ? <Banner tone="err">{error}</Banner> : null}
        {notice && phase === "preview" ? <Banner tone="info">{notice}</Banner> : null}
        {phase === "loading" ? (
          <p className="text-neutral-500">Loading…</p>
        ) : phase === "box" || phase === "reading" ? (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void read();
            }}
            className="space-y-4"
            aria-label={title}
            noValidate
          >
            {sheet ? (
              <div className="space-y-1">
                <p>{SHEET_WORDS.lead}</p>
                <p>
                  <span className={label}>{SHEET_WORDS.sheet}</span> <span className="font-medium">{sheet.name}</span>
                </p>
                {after ? <p>{afterLine(after)}</p> : null}
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <p>{keepAll ? PASTE_KEEP_WORDS.lead : PASTE_WORDS.lead}</p>
                  <p className="text-neutral-500">{PASTE_WORDS.anyList}</p>
                </div>
                <div className="space-y-1">
                  <label className={label} htmlFor="paste-rows">
                    {PASTE_WORDS.rowsLabel}
                  </label>
                  <textarea
                    id="paste-rows"
                    rows={10}
                    maxLength={200_000}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={PASTE_WORDS.rowsPlaceholder}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    className={`${inputClass} font-mono text-xs`}
                  />
                  <span className={hint}>{PASTE_WORDS.rowsHint}</span>
                </div>
              </>
            )}
            <div className="space-y-1">
              <label className={label} htmlFor="paste-source">
                {PASTE_WORDS.sourceLabel}
              </label>
              <input
                id="paste-source"
                type="text"
                required
                maxLength={80}
                autoComplete="off"
                placeholder={PASTE_WORDS.sourcePlaceholder}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className={inputClass}
              />
              <span className={hint}>{PASTE_WORDS.sourceHint}</span>
            </div>
            {target ? (
              <p className="text-neutral-600 dark:text-neutral-400">{pasteJoinsLine(target.name)}</p>
            ) : lists && lists.length ? (
              <div className="space-y-1">
                <label className={label} htmlFor="paste-list">
                  {LIST_WORDS.pasteIntoList}
                </label>
                <select id="paste-list" value={listId} onChange={(e) => setListId(e.target.value)} className={inputClass}>
                  <option value="">{LIST_WORDS.pasteNoList}</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <span className={hint}>{LIST_MESSAGES.consent}</span>
              </div>
            ) : null}
            {board && board.stages.length ? (
              <div className="space-y-1">
                <label className={label} htmlFor="paste-board">
                  {PASTE_BOARD_WORDS.label}
                </label>
                <select id="paste-board" value={boardStage} onChange={(e) => setBoardStage(e.target.value)} className={inputClass}>
                  <option value="">{PASTE_BOARD_WORDS.none}</option>
                  {board.stages.map((s) => (
                    <option key={s.optionId} value={s.optionId}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className={hint}>{PASTE_BOARD_WORDS.hint}</span>
              </div>
            ) : null}
            <div className="space-y-2">
              <Button type="submit" tone="primary" disabled={busy}>
                {phase === "reading" ? PASTE_WORDS.reading : PASTE_WORDS.read}
              </Button>
              {phase === "reading" ? <PasteWorking phase="reading" counts={{ rows: readingRows }} /> : null}
            </div>
            {sheet ? null : (
              <details open={openPublicList} className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
                <summary className="cursor-pointer font-medium">{PUBLIC_LIST.summary}</summary>
                <div className="mt-3">
                  <PublicListCard heading={false} />
                </div>
              </details>
            )}
          </form>
        ) : phase === "nothing" ? (
          <div className="space-y-3">
            <Banner tone="info">{PASTE_MESSAGES.nothing_to_add}</Banner>
            {part ? <p>{partLine(part)}</p> : null}
            <SkippedList skipped={skipped ?? []} keep={keepAll} />
            {sheet ? <NextOrDone next={next} onDone={close} /> : <Button onClick={startAgain}>{PASTE_WORDS.pasteAgain}</Button>}
          </div>
        ) : phase === "done" && result && view?.tool ? (
          <ToolDone result={result} source={view.source} atFirms={atFirms} ownPage={ownPage} onDone={close} onNext={onNext ? (next) => leave(() => onNext(next)) : undefined} />
        ) : phase === "done" && result ? (
          <PasteDone result={result} onDone={close} next={next} />
        ) : view?.keep ? (
          <>
            {part ? <p>{partLine(part)}</p> : null}
            <PasteKeepPreview
              view={view as PasteBatchView & { keep: NonNullable<PasteBatchView["keep"]> }}
              skipped={skipped}
              warning={warning}
              busy={busy}
              adding={phase === "adding"}
              clash={clash}
              onAdd={(c) => void add(c)}
              onDismiss={() => void dismiss()}
            />
          </>
        ) : view ? (
          <PastePreview view={view} skipped={skipped} warning={warning} busy={busy} adding={phase === "adding"} onAdd={() => void add()} onDismiss={() => void dismiss()} />
        ) : null}
      </div>
    </Modal>
  );
}

function SkippedList({ skipped, keep = false }: { skipped: readonly Skipped[]; keep?: boolean }) {
  if (!skipped.length) return null;
  return (
    <ul className="space-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
      {skippedLines(skipped, keep).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * A read list before it is added: how each column was read, each row it adds and as what, the rows
 * left out by number and why (or, opened from Review, how many there were), its notes and the
 * plan's people warning. Exported for its test.
 */
export function PastePreview({
  view,
  skipped,
  warning,
  busy,
  adding = false,
  onAdd,
  onDismiss,
}: {
  view: PasteBatchView;
  /** Null when opened from Review, where the rows left out aren't kept. */
  skipped: readonly Skipped[] | null;
  warning: string | null;
  busy: boolean;
  /** Add was pressed and hasn't answered yet. */
  adding?: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const left = notAdded(view);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        {view.tool ? null : (
          <>
            <p className="font-medium">{viewSummary(view)}</p>
            <p className="text-xs text-neutral-500">{timelineDetail(null, view.source)}</p>
          </>
        )}
        {view.list ? (
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {pasteJoinsLine(view.list.name ?? "the list", view.list.stageName, view.list.existing)} {LIST_MESSAGES.consent}
          </p>
        ) : null}
      </div>
      {view.columns.read.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={label}>{PASTE_WORDS.columnsRead}</span>
          {view.columns.read.map((c) => (
            <span key={`${c.header}:${c.as}`} className={chip}>
              {columnChip(c)}
            </span>
          ))}
        </div>
      ) : null}
      {view.columns.left.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={label}>{PASTE_WORDS.columnsLeft}</span>
          {view.columns.left.map((h) => (
            <span key={h} className={`${chip} text-neutral-500 line-through`}>
              {h}
            </span>
          ))}
        </div>
      ) : null}
      <div className="max-h-80 overflow-auto rounded-md border border-neutral-200 dark:border-neutral-800">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-neutral-200 bg-white text-neutral-500 dark:border-neutral-800 dark:bg-neutral-950">
            <tr>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableRow}</th>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableAdds}</th>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableName}</th>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableContact}</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r) => (
              <tr key={r.row} className="border-b border-neutral-100 last:border-0 dark:border-neutral-900">
                <td className="px-3 py-1.5 tabular-nums text-neutral-500">{r.row}</td>
                <td className="px-3 py-1.5">{kindWord(r.kind)}</td>
                <td className="px-3 py-1.5">{r.name ?? ""}</td>
                <td className="break-all px-3 py-1.5 text-neutral-600 dark:text-neutral-400">{r.contact}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {skipped ? <SkippedList skipped={skipped} /> : left ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{fromReview(left)}</p> : null}
      {noteLines(view).map((n) => (
        <p key={n} className="text-xs text-neutral-500">
          {n}
        </p>
      ))}
      {warning ? <Banner tone="info">{warning}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="primary" disabled={busy} onClick={onAdd}>
          {adding ? PASTE_WORDS.adding : view.list && !view.counts.people && !view.counts.companies ? LIST_WORDS.addToNamed(view.list.name ?? "the list") : addWords(view.counts)}
        </Button>
        <Button disabled={busy} onClick={onDismiss}>
          {PASTE_WORDS.dismiss}
        </Button>
        <span className="text-xs text-neutral-500">{PASTE_WORDS.waits}</span>
      </div>
      {adding ? <PasteWorking phase="adding" counts={{ people: view.counts.people, companies: view.counts.companies }} noun="company" /> : null}
    </div>
  );
}

/** What the last screen of a tool's list opens: Companies, an empty box to paste into, or a person at each firm. */
export type ToolNext = "companies" | "paste" | "people";

/**
 * After adding firms a tool found: where they went, and that the board shows people, so a person at
 * each firm comes next. Without it the board would look as if nothing happened. Exported for its test.
 */
export function ToolDone({
  result,
  source,
  atFirms = false,
  ownPage = false,
  onDone,
  onNext,
}: {
  result: Pick<AddAnswer, "added" | "already" | "fieldsNotSaved" | "keep">;
  source: string;
  atFirms?: boolean;
  ownPage?: boolean;
  onDone: () => void;
  onNext?: (next: ToolNext) => void;
}) {
  const n = result.added.companies;
  // With none added there may be no firm to name anyone at, so Companies is still where they are.
  const first: ToolNext = atFirms && n ? "people" : "companies";
  const [, ...rest] = addedLines(result);
  return (
    <div className="space-y-3">
      <Banner tone="ok">{n ? `${toolAddedTitle(n)} ${toolAddedLine(n, source)}` : toolAddedTitle(n)}</Banner>
      {rest.map((line) => (
        <p key={line} className="text-xs text-neutral-600 dark:text-neutral-400">
          {line}
        </p>
      ))}
      <p>{ownPage ? NEXT_LINE_HERE : NEXT_LINE}</p>
      <div className="flex flex-wrap items-center gap-2">
        {onNext ? (
          <>
            <Button tone="primary" onClick={() => onNext(first)}>
              {first === "people" ? FIND_WORDS.addPeople : FIND_WORDS.openCompanies}
            </Button>
            <Button onClick={() => onNext("paste")}>{FIND_WORDS.pasteAList}</Button>
          </>
        ) : (
          <Button tone="primary" onClick={onDone}>
            {PASTE_WORDS.done}
          </Button>
        )}
      </div>
    </div>
  );
}

/** The way on: the next rows of a picked sheet, or done. */
function NextOrDone({ next, onDone }: { next?: { words: string; read: () => void }; onDone: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {next ? (
        <Button tone="primary" onClick={next.read}>
          {next.words}
        </Button>
      ) : null}
      <Button tone={next ? "secondary" : "primary"} onClick={onDone}>
        {PASTE_WORDS.done}
      </Button>
    </div>
  );
}

/** After the add: who was added and who was already here. `next`: a picked sheet has more rows. Exported for its test. */
export function PasteDone({ result, onDone, next }: { result: Pick<AddAnswer, "added" | "already" | "fieldsNotSaved" | "keep">; onDone: () => void; next?: { words: string; read: () => void } }) {
  const [first, ...rest] = addedLines(result);
  return (
    <div className="space-y-3">
      <Banner tone="ok">{first}</Banner>
      {rest.map((line) => (
        <p key={line} className="text-xs text-neutral-600 dark:text-neutral-400">
          {line}
        </p>
      ))}
      <NextOrDone next={next} onDone={onDone} />
    </div>
  );
}
