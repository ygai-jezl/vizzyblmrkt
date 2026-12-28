import type { RaiseDocSummary } from "@/lib/raise/docs/types";
import { STORY_AUDIENCE } from "@/lib/raise/room/story/fill";
import type { RoomKit } from "@/lib/raise/room/types";

/**
 * Get your room ready (RAISE_ROOM_PATH_ENABLED): what comes next between a brand's first deck and its
 * first private room link. Worked out from what is there each time it shows, so nothing is ticked by
 * hand and nothing is stored. Pure and client safe; ./read.ts reads the facts.
 */

/** The steps, in order. The story's is there only on a copy that has Your story. */
export const ROOM_PATH_STEPS = ["deck", "story", "files", "person", "link"] as const;
export type RoomPathStepKey = (typeof ROOM_PATH_STEPS)[number];

/** `later`: it can't be started before another step. `unread`: it couldn't be read, so it isn't said to be done or not. */
export type RoomPathState = "done" | "todo" | "later" | "unread";

export interface RoomPathFacts {
  kit: RoomKit;
  /** The room's files as an investor sees them: how many count, and how many are ready. */
  files: { ready: number; counted: number };
  /** Your story: on every investor's page, written but not shown, or not written. Null on a copy without it. */
  story: "shown" | "written" | "none" | null;
  /** The brand's decks, newest first; null when they couldn't be read. */
  decks: readonly Pick<RaiseDocSummary, "id" | "title" | "version" | "audience" | "fund">[] | null;
  /** The board: whether it is set up, and who has a Stage that isn't Passed. Null when it couldn't be read. */
  board: { setUp: boolean; people: "none" | "one" | "more"; only: string | null } | null;
}

export interface RoomPath {
  kit: RoomKit;
  steps: { key: RoomPathStepKey; state: RoomPathState }[];
  /** The step to do next; null when every step left couldn't be read. */
  next: RoomPathStepKey | null;
  /** The newest deck for this kind of raise that isn't a fund's own copy. */
  deck: { id: string; title: string; version: number } | null;
  /** There is no deck for the room's list, but there is one for the other: a lender pack while the list is for a round, or the other way round. */
  otherDeck: boolean;
  files: { ready: number; counted: number };
  /** The story is written and not shown to investors yet. */
  storyWritten: boolean;
  /** The board isn't set up yet, so that comes before the first person. */
  boardToSetUp: boolean;
  /** The one person on the board, so the last step opens their page; null with none or several. */
  onlyPerson: string | null;
}

/** The newest deck for this kind of raise, never a fund's own copy: the one the path and Before you send read. */
export const ownDeck = <T extends Pick<RaiseDocSummary, "audience" | "fund">>(decks: readonly T[], kit: RoomKit): T | null => decks.find((d) => !d.fund && d.audience === STORY_AUDIENCE[kit]) ?? null;

/** The steps as they stand, for a brand with no private link yet. */
export function roomPath(f: RoomPathFacts): RoomPath {
  const own = f.decks?.filter((d) => !d.fund) ?? [];
  const deck = ownDeck(own, f.kit);
  const is = (done: boolean): RoomPathState => (done ? "done" : "todo");
  const onBoard = f.board !== null && f.board.people !== "none";
  const state: Record<RoomPathStepKey, RoomPathState> = {
    deck: f.decks === null ? "unread" : is(!!deck),
    story: is(f.story === "shown"),
    files: is(f.files.ready >= f.files.counted),
    person: f.board === null ? "unread" : is(onBoard),
    // Who is on the board decides whether a link can be made, so a board that can't be read leaves both unread.
    link: f.board === null ? "unread" : onBoard ? "todo" : "later",
  };
  const steps = ROOM_PATH_STEPS.filter((k) => k !== "story" || f.story !== null).map((key) => ({ key, state: state[key] }));
  // Files never hold up what comes after them: once one is ready, the next step is the one after.
  const todo = steps.filter((s) => s.state === "todo").map((s) => s.key);
  const next = todo.find((k) => k !== "files" || f.files.ready === 0) ?? todo[0] ?? null;
  return {
    kit: f.kit,
    steps,
    next,
    deck: deck ? { id: deck.id, title: deck.title, version: deck.version } : null,
    otherDeck: !deck && own.length > 0,
    files: { ready: f.files.ready, counted: f.files.counted },
    storyWritten: f.story === "written",
    boardToSetUp: f.board !== null && !f.board.setUp,
    onlyPerson: f.board?.people === "one" ? f.board.only : null,
  };
}
