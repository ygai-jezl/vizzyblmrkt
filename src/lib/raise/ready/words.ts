import { INVESTORS_TAB_HREF, PEOPLE_LIST_HREF, RAISE_SETUP_HREF } from "@/lib/raise/pipeline/paths";
import { personHref } from "@/lib/audience/paths";
import { raiseDocHref } from "@/lib/raise/docs/paths";
import { ROOM_HREF, ROOM_STORY_HREF } from "@/lib/raise/room/paths";
import type { RoomKit } from "@/lib/raise/room/types";
import type { RoomPath, RoomPathState, RoomPathStepKey } from "./path";

/**
 * Get your room ready's words (RAISE_ROOM_PATH_ENABLED), in house style: plain words, no dashes as
 * punctuation, none of the AI tells. The card, Vizzy's read and the help page all say these. Client
 * safe.
 */

const LABEL: Readonly<Record<RoomKit, Readonly<Record<RoomPathStepKey, string>>>> = {
  investor: {
    deck: "Make your pitch deck",
    story: "Write your story",
    files: "Add your files",
    person: "Add your first investor",
    link: "Make their private link",
  },
  funding: {
    deck: "Make your lender pack",
    story: "Write your story",
    files: "Add your files",
    person: "Add your first lender or funder",
    link: "Make their private link",
  },
};

export const ROOM_PATH_WORDS = {
  title: "Get your room ready",
  line: "What comes next, up to your first private link. Each step ticks itself.",
  done: (n: number, of: number) => `${n} of ${of} done`,
  doneMark: "(done)",
  nextMark: "(next)",
  unread: "Your data room can't be read just now. Reload the page to try again.",
  stepUnread: "Can't be read just now. Reload the page to try again.",
  deck: {
    done: (title: string, version: number) => `${title}, version ${version}`,
    todo: "New deck on Raise kit makes a first draft",
    other: {
      investor: "You have a lender pack, and your room's list is for an investor round. Switch the list on the Room tab, or make an investor deck.",
      funding: "You have an investor deck, and your room's list is for a loan or a grant. Switch the list on the Room tab, or make a lender pack.",
    } satisfies Record<RoomKit, string>,
  },
  story: {
    done: "Turned on, so it shows at the top of every room you share",
    written: "Written, and not turned on yet",
    todo: "A few lines at the top of the room, started from your deck",
  },
  files: {
    done: (ready: number, counted: number) => `${ready} of ${counted} ready`,
    todo: (ready: number, counted: number) => `${ready} of ${counted} ready. You can send with some missing: the page says those are on their way.`,
  },
  person: {
    done: "On your board",
    setUp: { investor: "Set up for raising first, then give someone a Stage", funding: "Set up for funding first, then give someone a Stage" } satisfies Record<RoomKit, string>,
    todo: "Give someone a Stage on their page, and they show up on your board",
  },
  link: {
    later: { investor: "Once an investor is on your board", funding: "Once a lender or funder is on your board" } satisfies Record<RoomKit, string>,
    todo: "On their page, under Data room",
  },
  open: { deck: "Open the deck", room: "Open the room", story: "Open your story", board: "Open the board", people: "Open People", setUp: "Set it up", person: "Open their page" },
} as const;

/** One step as the card, Vizzy and help say it. `href` is null when there is nothing to open. */
export interface RoomPathLine {
  key: RoomPathStepKey;
  state: RoomPathState;
  label: string;
  detail: string;
  href: string | null;
  action: string | null;
}

const W = ROOM_PATH_WORDS;

/** The steps in words, with where each opens. */
export function roomPathLines(p: RoomPath): RoomPathLine[] {
  const said: Record<RoomPathStepKey, () => Pick<RoomPathLine, "detail" | "href" | "action">> = {
    deck: () =>
      p.deck
        ? { detail: W.deck.done(p.deck.title, p.deck.version), href: raiseDocHref(p.deck.id), action: W.open.deck }
        : p.otherDeck
          ? { detail: W.deck.other[p.kit], href: ROOM_HREF, action: W.open.room }
          : { detail: W.deck.todo, href: null, action: null },
    story: () => ({ detail: p.storyWritten ? W.story.written : W.story.todo, href: ROOM_STORY_HREF, action: W.open.story }),
    files: () => ({ detail: W.files.todo(p.files.ready, p.files.counted), href: ROOM_HREF, action: W.open.room }),
    person: () => (p.boardToSetUp ? { detail: W.person.setUp[p.kit], href: RAISE_SETUP_HREF, action: W.open.setUp } : { detail: W.person.todo, href: PEOPLE_LIST_HREF, action: W.open.people }),
    link: () => (p.onlyPerson ? { detail: W.link.todo, href: `${personHref(p.onlyPerson)}#room`, action: W.open.person } : { detail: W.link.todo, href: INVESTORS_TAB_HREF, action: W.open.board }),
  };
  const finished: Record<RoomPathStepKey, () => string> = {
    deck: () => said.deck().detail,
    story: () => W.story.done,
    files: () => W.files.done(p.files.ready, p.files.counted),
    person: () => W.person.done,
    link: () => W.link.todo,
  };
  return p.steps.map(({ key, state }) => {
    const label = LABEL[p.kit][key];
    if (state === "unread") return { key, state, label, detail: W.stepUnread, href: null, action: null };
    if (state === "later") return { key, state, label, detail: W.link.later[p.kit], href: null, action: null };
    if (state === "done") return { key, state, label, detail: finished[key](), href: null, action: null };
    return { key, state, label, ...said[key]() };
  });
}

/** The steps as Vizzy reads them with the room: what each is, whether it is done (null when it couldn't be read), and its line. Never a link or anyone's name. */
export interface RoomPathForVizzy {
  steps: { step: string; done: boolean | null; detail: string | null }[];
  /** The step to do next, by its words; null when what is left couldn't be read. */
  next: string | null;
}

export function roomPathForVizzy(p: RoomPath): RoomPathForVizzy {
  const lines = roomPathLines(p);
  return { steps: lines.map((l) => (l.state === "unread" ? { step: l.label, done: null, detail: null } : { step: l.label, done: l.state === "done", detail: l.detail })), next: lines.find((l) => l.key === p.next)?.label ?? null };
}
