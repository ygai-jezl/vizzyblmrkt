"use client";

import { ClipboardPaste } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BoardColumns, MoveMenu as SharedMoveMenu, type CardDrag } from "../boards/BoardView";
import { personHref } from "@/lib/audience/paths";
import { boardStageHint, PASTE_WORDS } from "@/lib/crm/paste/words";
import { dueReasons, dueTallies } from "@/lib/raise/pipeline/due";
import { BOARD_WORDS } from "@/lib/raise/pipeline/words";
import { HowToLink } from "@/components/help/HowToLink";
import { Banner } from "../connect/ui";
import { BOARD_IDS } from "./findApi";
import { FindButton, useFindInvestors } from "./FindInvestors";
import { useFoundFirms } from "./FoundFirms";
import { OldNumbersLine } from "./OldNumbersLine";
import { PassReasonDialog } from "./PassReasonDialog";
import { QuietAfter } from "./QuietAfter";
import { boardErrorText, loadBoard, moveCard, type BoardAnswer, type BoardCard, type BoardColumn } from "./investorsApi";

/**
 * People › Investors (or Funding), the board (RAISE_PIPELINE_ENABLED): one column per Stage in the
 * field's order, each with its count and its most recently active people, and a trailing "No longer
 * in use" column while archived stages still hold people. Everyone on the team reads it. Admins move
 * a card by dragging it onto a column or with its Move to menu (keyboard and touch): a disclosure
 * of one button a stage, so only a press moves a card, never an arrow key on a closed select (which
 * Windows browsers treat as a pick). Moving onto Passed asks why first. A move shows at once, then the card as the server saved it; a board that
 * changed meanwhile reloads. Words: src/lib/raise/pipeline/words.ts.
 */

/** "31 investors, 5 quiet for 14 days, 2 past their next step date". Pure. */
export function countsLine(b: Pick<BoardAnswer, "kind" | "totals" | "quietAfterDays">): string {
  return BOARD_WORDS.counts(b.kind, b.totals.people, b.totals.quiet, b.totals.nextStepPast, b.quietAfterDays);
}

export interface CardLines {
  title: string;
  firm: string | null;
  tier: string | null;
  /** "Next step 3 Dec 2026", or "Next step was 3 Dec 2026" once past; `warn` while it is due a follow-up. */
  nextStep: { text: string; warn: boolean } | null;
  quiet: string | null;
  followUp: boolean;
  passReason: string | null;
}

/** What one card says. Pure. */
export function cardLines(card: BoardCard, today: string): CardLines {
  const past = !!card.nextStepDate && card.nextStepDate < today;
  return {
    title: card.name ?? card.email ?? "Unnamed person",
    firm: card.firm,
    tier: card.tier ? BOARD_WORDS.tier(card.tier) : null,
    nextStep: card.nextStepDate
      ? { text: past ? BOARD_WORDS.nextStepWas(card.nextStepDate) : BOARD_WORDS.nextStep(card.nextStepDate), warn: card.due.includes("next_step") }
      : null,
    quiet: card.due.includes("quiet") && card.quietDays !== null ? BOARD_WORDS.quietFor(card.quietDays) : null,
    followUp: card.followUp,
    passReason: card.passReason?.label ?? null,
  };
}

const isLive = (c: Pick<BoardColumn, "role">) => c.role !== "archived";

/** Where a card can be moved: every stage in use but its own, in the field's order. Pure. */
export function moveTargets(columns: readonly BoardColumn[], card: Pick<BoardCard, "stageOptionId">): BoardColumn[] {
  return columns.filter((c) => isLive(c) && c.optionId !== card.stageOptionId);
}

/** Soonest Next step date first and none last, as the server sorts; a card placed among equals goes first. */
function insertCard(cards: readonly BoardCard[], card: BoardCard): BoardCard[] {
  const d = card.nextStepDate;
  const i = cards.findIndex((c) => (d ? !c.nextStepDate || c.nextStepDate >= d : !c.nextStepDate));
  return i < 0 ? [...cards, card] : [...cards.slice(0, i), card, ...cards.slice(i)];
}

/**
 * The board with one card in its place: taken out of whichever column held it and put in the
 * column for its stage (the trailing one for a stage no longer in use; none when it has no stage),
 * with the counts and the header's totals worked out again. Pure.
 */
export function placeCard(board: BoardAnswer, card: BoardCard): BoardAnswer {
  const target =
    board.columns.find((c) => isLive(c) && c.optionId === card.stageOptionId) ?? (card.stageOptionId ? board.columns.find((c) => !isLive(c)) : undefined);
  const columns = board.columns.map((c) => {
    const had = c.cards.some((x) => x.id === card.id);
    const rest = had ? c.cards.filter((x) => x.id !== card.id) : c.cards;
    const count = Math.max(0, c.count - (had ? 1 : 0));
    if (c === target) return { ...c, count: count + 1, cards: insertCard(rest, card) };
    return had ? { ...c, count, cards: rest } : c;
  });
  const tallies = dueTallies(columns.flatMap((c) => c.cards));
  return {
    ...board,
    columns,
    totals: { ...board.totals, people: columns.reduce((n, c) => n + c.count, 0), quiet: tallies.quiet, nextStepPast: tallies.nextStepPast },
  };
}

/**
 * The card as a move would leave it, before the server answers: its new stage, its reason (set
 * onto Passed, cleared on leaving it) and what it is due under the new stage. Pure.
 */
export function movedCard(board: BoardAnswer, card: BoardCard, to: string, reason?: string | null): BoardCard {
  const target = board.columns.find((c) => isLive(c) && c.optionId === to);
  const was = board.columns.find((c) => c.cards.some((x) => x.id === card.id));
  const role = target && isLive(target) ? target.role : null;
  let passReason = card.passReason;
  if (role === "passed") {
    const o = reason ? board.reasonOptions.find((r) => r.optionId === reason) : undefined;
    passReason = o ? { optionId: o.optionId, key: o.key, label: o.label } : null;
  } else if (was?.role === "passed") passReason = null;
  return { ...card, stageOptionId: to, passReason, due: role && role !== "archived" ? dueReasons(card, role, board.today, board.quietAfterDays) : [] };
}

/**
 * A card's Move to menu (the shared board's, src/components/admin/boards/BoardView.tsx): a
 * disclosure that opens a list of its stages, each a real button, so only pressing one moves the
 * card. No hooks, so a test can call it and press its buttons.
 */
export function MoveMenu({ card, title, targets, onMove }: { card: BoardCard; title: string; targets: readonly BoardColumn[]; onMove: (card: BoardCard, to: string) => void }) {
  return SharedMoveMenu({ card, title, targets, onMove, word: BOARD_WORDS.moveTo });
}

function CardView({
  card,
  today,
  targets,
  canMove,
  dragging,
  drag,
  onMove,
}: {
  card: BoardCard;
  today: string;
  targets: BoardColumn[];
  canMove: boolean;
  dragging: boolean;
  drag: CardDrag;
  onMove?: (card: BoardCard, to: string) => void;
}) {
  const lines = cardLines(card, today);
  return (
    <li
      {...drag}
      className={`rounded-md border border-neutral-200 bg-white p-2.5 text-sm shadow-sm dark:border-neutral-800 dark:bg-neutral-950 ${canMove ? "cursor-grab active:cursor-grabbing" : ""} ${dragging ? "opacity-50" : ""}`}
    >
      <Link href={personHref(card.id)} draggable={false} className="block truncate font-medium hover:underline">
        {lines.title}
      </Link>
      {lines.firm ? <p className="truncate text-xs text-neutral-600 dark:text-neutral-400">{lines.firm}</p> : null}
      {lines.tier || lines.followUp ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {lines.tier ? <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">{lines.tier}</span> : null}
          {lines.followUp ? (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">{BOARD_WORDS.followUpChip}</span>
          ) : null}
        </p>
      ) : null}
      {lines.nextStep ? (
        <p className={`mt-1 text-xs ${lines.nextStep.warn ? "font-medium text-amber-700 dark:text-amber-400" : "text-neutral-500"}`}>{lines.nextStep.text}</p>
      ) : null}
      {lines.quiet ? <p className="text-xs text-amber-700 dark:text-amber-400">{lines.quiet}</p> : null}
      {lines.passReason ? <p className="text-xs text-neutral-500">{lines.passReason}</p> : null}
      {canMove && onMove && targets.length ? <MoveMenu card={card} title={lines.title} targets={targets} onMove={onMove} /> : null}
    </li>
  );
}

/**
 * Whether Paste a list opens Start from a public list: on an Investors board with no one on it yet.
 * That card lists investor directories, so a Funding board (loans, grants) never opens it. Pure.
 */
export function opensPublicList(b: Pick<BoardAnswer, "kind" | "totals">): boolean {
  return b.kind === "raising" && b.totals.people === 0;
}

/**
 * Paste a list beside How the board works, for admins while Paste a list is on (S2b), told whether
 * to open Start from a public list too. No hooks, so a test can press it.
 */
export function PasteButton({ openPublicList, onPaste }: { openPublicList: boolean; onPaste: (openPublicList: boolean) => void }) {
  return (
    <button
      id={BOARD_IDS.paste}
      type="button"
      onClick={() => onPaste(openPublicList)}
      data-public-list={openPublicList ? "open" : undefined}
      className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
    >
      <ClipboardPaste size={14} aria-hidden /> {PASTE_WORDS.button}
    </button>
  );
}

/** The board header's Paste a list, for this board. No hooks: BoardView draws exactly this. */
export function boardPasteButton(board: Pick<BoardAnswer, "kind" | "totals">, onPaste: (openPublicList: boolean) => void) {
  return <PasteButton openPublicList={opensPublicList(board)} onPaste={onPaste} />;
}

/**
 * The board as it is drawn, from one board answer. Read only without `onMove`, or when the board
 * says this user can't move people.
 */
export function BoardView({
  board,
  actions,
  quiet,
  below,
  error = null,
  onMove,
  onPaste,
}: {
  board: BoardAnswer;
  /** Buttons beside How the board works. */
  actions?: ReactNode;
  /** Under the counts, for admins: Quiet after. */
  quiet?: ReactNode;
  /** Under the header, over the columns: finding investors, and the firms found that have nobody here. */
  below?: ReactNode;
  error?: string | null;
  onMove?: (card: BoardCard, to: string) => void;
  /** Paste a list is on for this admin: its button, told whether the board is empty. */
  onPaste?: (openPublicList: boolean) => void;
}) {
  const empty = board.totals.people === 0;
  const canMove = board.canMove && !!onMove;
  const byId = new Map(board.columns.map((c) => [c.optionId, c]));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* With Quiet after, whose offer is a long line, this side shrinks before the buttons wrap below it. */}
        <div className={board.quietChoices ? "min-w-0 flex-1 basis-72" : "min-w-0"}>
          <p className="text-sm font-medium">{BOARD_WORDS.guidance}</p>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">{countsLine(board)}</p>
          {quiet}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <HowToLink path={BOARD_WORDS.helpHref} className="text-sm underline underline-offset-2">
            {BOARD_WORDS.howItWorks}
          </HowToLink>
          {actions}
          {onPaste ? boardPasteButton(board, onPaste) : null}
        </div>
      </div>
      <OldNumbersLine board={board} titleOf={(card) => cardLines(card, board.today).title} />
      {below}
      {error ? <Banner tone="err">{error}</Banner> : null}
      {board.canMove ? null : <p className="text-xs text-neutral-500">{BOARD_WORDS.membersOnly}</p>}
      {board.totals.capped ? <p className="text-xs text-neutral-500">{BOARD_WORDS.capped}</p> : null}
      {empty ? (
        <div className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500 dark:border-neutral-700">
          <p>{BOARD_WORDS.emptyBoard}</p>
          {onPaste ? <p className="mt-1">{boardStageHint(board.fields.stage?.label ?? "Stage")}</p> : null}
        </div>
      ) : null}
      <BoardColumns
        columns={board.columns.map((c) => ({ ...c, live: isLive(c) }))}
        canMove={canMove}
        stageOf={(card) => card.stageOptionId}
        onMove={onMove}
        emptyText={BOARD_WORDS.emptyColumn}
        renderCard={(card, o) => (
          <CardView
            key={card.id}
            card={card}
            today={board.today}
            targets={o.targets.map((t) => byId.get(t.optionId)!).filter(Boolean)}
            canMove={canMove}
            dragging={o.dragging}
            drag={o.drag}
            onMove={onMove}
          />
        )}
      />
    </div>
  );
}

/** What the board can be opened with: the search for investors, or a person at each firm found. */
export type BoardOpens = "find" | "people";
const nothing = () => undefined;

type Loaded = { state: "loading" } | { state: "failed" } | { state: "not_set_up" } | { state: "ready"; board: BoardAnswer };
const LOAD_FAILED = BOARD_WORDS.errors.load_failed;

/** One card's moves that aren't answered yet: how many, how many were sent, and the card as it was last saved, by which of them. */
interface CardMoves {
  waiting: number;
  sent: number;
  saved: BoardCard;
  by: number;
}

/**
 * The board on People: loads it, moves cards and asks why on Passed. `onFound`: finding investors is
 * on for this admin (isFindInvestorsEnabled), told the card a review made, by its id, to open.
 * `addedFirms`: a new array each time a list was added, with its firms' web addresses. The board loads
 * again and keeps an open search, where those firms are in Companies now. `atFirms`: a person at each
 * firm found is on for this admin (isFoundFirmsEnabled). `opens`: open one of the two now, told back
 * with `onOpened` (the same function each time), so it opens once. A board on screen stays when it
 * can't load again, and says so: what is open over it, and typed there, stays with it.
 * `onFind`: finding investors has a page of its own for this admin (RAISE_BRIEF_ENABLED), so the board
 * keeps only the button that opens it, and `onFound` and `atFirms` are left out.
 */
export function InvestorBoard({
  onPaste,
  onFound,
  addedFirms,
  atFirms = false,
  opens = null,
  onOpened = nothing,
  onFind,
}: {
  onPaste?: (openPublicList: boolean) => void;
  onFound?: (batchId: string, notice: string | null) => void;
  addedFirms?: readonly string[];
  atFirms?: boolean;
  opens?: BoardOpens | null;
  onOpened?: () => void;
  onFind?: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [passing, setPassing] = useState<{ card: BoardCard; to: string } | null>(null);
  const find = useFindInvestors({ on: !!onFound, onReview: (batchId, notice) => onFound?.(batchId, notice), addedFirms, opens: opens === "find", onOpened });

  /** `behind`: the newest load hasn't come yet, or didn't, so the board on screen can be an old one. */
  const loads = useRef({ newest: 0, behind: false });
  /** The cards with a move on its way, by id, and whether the board is to load once they are all answered. */
  const moves = useRef({ cards: new Map<string, CardMoves>(), thenLoad: false });
  const reload = useCallback(() => {
    // Read now, it could still hold a card where it was before a move that isn't saved yet.
    moves.current.thenLoad = moves.current.cards.size > 0;
    if (moves.current.thenLoad) return;
    const mine = ++loads.current.newest;
    loads.current.behind = true;
    void loadBoard().then((r) => {
      // Only the newest answer counts.
      if (mine !== loads.current.newest) return;
      loads.current.behind = !r.ok;
      setError((e) => (r.ok ? (e === LOAD_FAILED ? null : e) : LOAD_FAILED));
      if (!r.ok) return setLoaded((l) => (l.state === "ready" ? l : { state: "failed" }));
      setLoaded(r.data.setUp ? { state: "ready", board: r.data as BoardAnswer } : { state: "not_set_up" });
    });
  }, []);
  useEffect(() => reload(), [reload, addedFirms]);
  const firms = useFoundFirms({
    on: atFirms,
    drawn: loaded.state === "ready",
    opens: opens === "people",
    onOpened,
    addedFirms,
    onBoard: loaded.state === "ready" ? loaded.board.columns.flatMap((c) => c.cards.map((card) => card.firm)) : [],
    onPlaced: reload,
  });

  const ownPage = onFind ? <FindButton onPress={onFind} /> : null;
  // Paste a list stays on the tab while the board loads, can't load or isn't set up: the tab row's
  // own button steps aside on this tab. So does Find investors, where it has its own page.
  const pasteAside = (line: ReactNode) =>
    onPaste ? (
      <div className="space-y-3">
        <div className="flex justify-end gap-3">
          {ownPage}
          <PasteButton openPublicList={false} onPaste={onPaste} />
        </div>
        {line}
      </div>
    ) : (
      line
    );
  if (loaded.state === "loading") return pasteAside(<p className="text-sm text-neutral-500">{BOARD_WORDS.loading}</p>);
  if (loaded.state === "failed") return pasteAside(<Banner tone="err">{LOAD_FAILED}</Banner>);
  if (loaded.state === "not_set_up") return pasteAside(<Banner tone="info">{BOARD_WORDS.errors.not_set_up}</Banner>);
  const board = loaded.board;

  const setBoard = (next: (b: BoardAnswer) => BoardAnswer) => setLoaded((l) => (l.state === "ready" ? { state: "ready", board: next(l.board) } : l));

  async function move(card: BoardCard, to: string, reason?: string | null) {
    // That the board is an old one stays said until it has loaded.
    setError((e) => (e === LOAD_FAILED ? e : null));
    // It loads after this move. A load on its way was asked for before it, so that answer is left out.
    if (loads.current.behind) {
      loads.current.newest += 1;
      moves.current.thenLoad = true;
    }
    const { cards } = moves.current;
    const drawn = board.columns.flatMap((c) => c.cards).find((c) => c.id === card.id) ?? card;
    const mine = cards.get(card.id) ?? { waiting: 0, sent: 0, saved: drawn, by: 0 };
    cards.set(card.id, mine);
    mine.waiting += 1;
    const nth = ++mine.sent;
    setBoard((b) => placeCard(b, movedCard(b, card, to, reason)));
    const r = await moveCard({ personId: card.id, to, from: card.stageOptionId, ...(reason !== undefined ? { reason } : {}) });
    const saved = r.ok ? r.data.card : undefined;
    // The answers can come in another order than the moves were made in.
    if (saved && nth > mine.by) Object.assign(mine, { saved, by: nth });
    mine.waiting -= 1;
    // Moved again meanwhile, it stays where that move put it until that one is answered.
    if (!mine.waiting) {
      cards.delete(card.id);
      setBoard((b) => placeCard(b, mine.saved));
    }
    if (!saved) setError(boardErrorText(r.data));
    // Someone changed them meanwhile, or they are gone: show the board as it is now.
    if (!saved && (r.data.error === "stale" || r.data.error === "not_found")) moves.current.thenLoad = true;
    if (moves.current.thenLoad) reload();
  }

  function requestMove(card: BoardCard, to: string) {
    if (to === card.stageOptionId) return;
    const target = board.columns.find((c) => isLive(c) && c.optionId === to);
    if (!target) return;
    // Onto Passed asks why first, while the brand has a Pass reason to pick.
    if (target.role === "passed" && board.fields.passReason && board.reasonOptions.length) setPassing({ card, to });
    else void move(card, to);
  }

  return (
    <>
      <BoardView
        board={board}
        actions={board.kind === "raising" ? (ownPage ?? find.button) : null}
        quiet={<QuietAfter board={board} onChanged={reload} />}
        below={
          board.kind === "raising" ? (
            <>
              {firms}
              {find.below}
            </>
          ) : null
        }
        error={error}
        onMove={requestMove}
        onPaste={onPaste}
      />
      {passing ? (
        <PassReasonDialog
          options={board.reasonOptions}
          funding={board.kind === "funding"}
          onCancel={() => setPassing(null)}
          onSave={(reason) => {
            const { card, to } = passing;
            setPassing(null);
            void move(card, to, reason);
          }}
        />
      ) : null}
    </>
  );
}
