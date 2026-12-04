import { LOOP_RULES } from "@/lib/loops/registry";
import { isCardSignal, RETRO_CARD_SIGNALS, RETRO_SOURCES, type RetroEntry, type RetroLine, type RetroOutcomeRow } from "@/lib/loops/retro/types";
import {
  addWeeks,
  declineShareWords,
  editedTitleWords,
  entryTitle,
  readCaseWords,
  readLineWords,
  regionMissingWords,
  restWords,
  RETRO_COPY,
  RETRO_INTENT_LABEL,
  stillOpenWords,
  tookWords,
  weeksBetween,
  type RestTally,
} from "@/lib/loops/retro/words";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";
import type { DeclineWhy } from "@/lib/types/agentAction";
import type { RetroCardState, RetroLogView } from "./retro";
import { dayIn } from "./schedule";
import { dayTitle, DECLINE_WHY_LABEL, whoWords } from "./screenWords";
import type { WorkWho } from "./types";
import { timeOf } from "./words";

/**
 * The weekly retro's entry as Work's Log draws it (LOOPS_RETRO_ENABLED, learning loops step 6), for
 * the people who run the copy only: the header, the Read line and what it couldn't read, the cards
 * it suggested with their state now, what waits for a slot, what is in another region, Did it
 * work, How the team took them, Also seen and Resting. Every line's words were worked out (and
 * floored) when the entry was written; here they are only placed, and people are named from ids.
 *
 * Pure: plain data in, plain data out, so the Log's client component draws it and tests read it.
 */

/** Where the retro points for counts across brands: Settings › Loops, which only operators open. */
export const LOOPS_SECTION_HREF = "/admin/account/loops";

/** The Log's words around the entry, beside RETRO_COPY and RETRO_SECTIONS (src/lib/loops/retro/words.ts). */
export const RETRO_LOG_COPY = {
  openInReview: "Open in Review",
  openLoops: "Open the Loops section",
  openSettings: "Open Settings › Loops",
  waiting: "Waiting",
  expired: "Expired",
  dismissed: "Dismissed",
  stillOpen: "Still in Review",
  /** Also seen shows this many lines, then Show all. */
  seenShown: 5,
} as const;

/** "Show all 16". */
export const showAllWords = (n: number): string => `Show all ${n}`;

/** Follow ups past the 10 the entry keeps: "And 3 more, due later." */
export const followUpsMoreWords = (n: number): string => `And ${n} more, due later.`;

/** One of the entry's lines, as drawn. */
export interface RetroLineRow {
  key: string;
  words: string;
  /** The people and keys it names, named now: "Nina", "Vizzy". */
  who: string | null;
  /** Its state where it says more than the words: still in Review, or dismissed while it holds. */
  tag: string | null;
  /** The Loops section's week in words opens under this line. */
  loops: boolean;
}

/** A card the entry suggested, with its state now. */
export interface RetroCardRow {
  actionId: string;
  title: string;
  intent: "fix" | "enhance";
  intentLabel: string;
  /** What the retro saw, when it says more than the title. */
  sub: string | null;
  loopsHref: string | null;
  /** "Waiting", "Added as #131", "Dismissed: Not now"; null when the card couldn't be read. */
  state: string | null;
  /** While it waits: its row in Review. */
  reviewHref: string | null;
  /** Once added: the task it became. */
  taskHref: string | null;
}

export interface RetroTookBar {
  key: "added" | "edited" | "dismissed" | "expired";
  label: string;
  n: number;
}

export interface RetroEntryView {
  title: string;
  /** "Written Tuesday 11 May at 08:04." */
  written: string;
  time: string;
  read: string;
  /** What wasn't read in full, one line each. */
  readNotes: string[];
  /** A repo that wasn't read: Settings › Loops says why. */
  settingsHref: string | null;
  /** The first weekly retro in this organisation. */
  first: string | null;
  suggested: RetroCardRow[];
  /** Why nothing is suggested: a quiet week, or 3 cards still open. */
  quiet: string | null;
  waiting: RetroLineRow[];
  elsewhere: RetroLineRow[];
  followUps: string[];
  followUpsMore: string | null;
  took: { bar: RetroTookBar[]; words: string; decline: string | null; edit: string | null } | null;
  seen: RetroLineRow[];
  /** The Loops section's week in words, under its line in Also seen. */
  loops: string[];
  resting: string[];
}

const TOOK_LABEL: Record<RetroTookBar["key"], string> = { added: "Added", edited: "Edited then added", dismissed: "Dismissed", expired: "Expired" };
/** The weeks How the team took them covers. */
const TOOK_WEEKS = LOOP_RULES.noticeOnly.weeks;

const signalOfKey = (key: string): string => key.split(":")[0] ?? "";
const sameWords = (a: string, b: string) => a.replace(/[.\s]+$/, "") === b.replace(/[.\s]+$/, "");

/** A card's state now, in words: "Waiting", "Added as #131", "Edited, added as #124", "Dismissed: Not now", "Expired". */
export function cardStateWords(c: RetroCardState | undefined): string | null {
  if (!c) return null;
  switch (c.outcome) {
    case "open":
      return RETRO_LOG_COPY.waiting;
    case "added":
      return c.ref ? `Added as #${c.ref}` : "Added";
    case "edited":
      return c.ref ? `Edited, added as #${c.ref}` : "Edited, added";
    case "dismissed":
      return c.why ? `${RETRO_LOG_COPY.dismissed}: ${DECLINE_WHY_LABEL[c.why]}` : RETRO_LOG_COPY.dismissed;
    case "expired":
      return RETRO_LOG_COPY.expired;
  }
}

/** The people and keys a line names, named now: a person who left shows as Former team member. */
function whoOf(line: Pick<RetroLine, "who">, me: string, names: Readonly<Record<string, string>>): string | null {
  if (!line.who.length) return null;
  return line.who.map((w) => whoWords(w as WorkWho, me, names)).join(", ");
}

/** The outcomes of the cards suggested in the weeks How the team took them covers, before this one. */
export function tookOutcomes(entry: Pick<RetroEntry, "week" | "outcomes">): RetroOutcomeRow[] {
  return entry.outcomes.filter((o) => o.week < entry.week && weeksBetween(o.week, entry.week) <= TOOK_WEEKS);
}

/** How the cards of a kind went over the last 4 weeks, for a rest that began this week. */
export function restTallyOf(signal: string, outcomes: readonly RetroOutcomeRow[]): RestTally | null {
  const decided = outcomes.filter((o) => signalOfKey(o.key) === signal && o.outcome !== "open");
  if (!decided.length) return null;
  const dismissed: RestTally["dismissed"] = {};
  for (const o of decided) if (o.outcome === "dismissed") dismissed[(o.why ?? "none") as DeclineWhy | "none"] = (dismissed[(o.why ?? "none") as DeclineWhy | "none"] ?? 0) + 1;
  return { decided: decided.length, dismissed, expired: decided.filter((o) => o.outcome === "expired").length };
}

/**
 * The entry as the Log draws it. `orgName` is the organisation's (the Log shows the entry in its
 * whole Work only); `me` and `names` name the people its lines keep as ids; `timeZone` is the
 * person's brand's, as the Log's other times are.
 */
export function retroEntryView(view: RetroLogView, o: { orgName: string; me: string; names: Readonly<Record<string, string>>; timeZone: string }): RetroEntryView {
  const e = view.entry;
  const line = (l: RetroLine, tag: string | null = null): RetroLineRow => ({
    key: l.key,
    words: l.words,
    who: whoOf(l, o.me, o.names),
    tag,
    loops: l.signal === "loops_week" && e.loops.length > 0,
  });

  // The Read line, then each source not read in full, then the regions that didn't answer.
  const repo = e.read.sources.repo;
  const readNotes: string[] = [];
  for (const source of RETRO_SOURCES) {
    // The Read line ends with Vizzy across brands, and a delivery line that is off is said with the repo.
    if (source === "vizzy_fleet" || (source === "delivery" && e.read.sources.delivery.state === "off")) continue;
    const words = readCaseWords(source, e.read.sources[source], { repo: e.read.repo?.path ?? null, account: e.read.repo?.path.split("/")[0] ?? null, orgName: o.orgName, counted: e.read.counted });
    if (words) readNotes.push(words);
  }
  for (const r of e.read.regionsMissing) readNotes.push(regionMissingWords(r));

  // Suggested, with each card's state now.
  const suggested: RetroCardRow[] = e.suggested.map((s) => {
    const signal = signalOfKey(s.key);
    const intent = isCardSignal(signal) ? RETRO_CARD_SIGNALS[signal].intent : "fix";
    const l = e.lines.find((x) => x.key === s.key && x.state === "suggested");
    const c = view.cards[s.agentActionId];
    return {
      actionId: s.agentActionId,
      title: s.title,
      intent,
      intentLabel: RETRO_INTENT_LABEL[intent],
      sub: l && !sameWords(l.words, s.title) ? l.words : null,
      loopsHref: l?.refs.some((r) => r.kind === "fleet_cell") ? LOOPS_SECTION_HREF : null,
      state: cardStateWords(c),
      reviewHref: c?.outcome === "open" ? reviewRowHref(REVIEW_IDS.agentAction(s.agentActionId)) : null,
      taskHref: c?.ref ? `/admin/work/${c.ref}` : null,
    };
  });
  const openEarlier = e.outcomes.filter((x) => x.outcome === "open" && x.week < e.week);
  const quiet = suggested.length
    ? null
    : openEarlier.length >= LOOP_RULES.openCards
      ? stillOpenWords(openEarlier.length, openEarlier.every((x) => x.week === addWeeks(e.week, -1)))
      : RETRO_COPY.nothingToSuggest;

  const rest = e.lines.filter((l) => l.state !== "suggested");
  const waiting = rest.filter((l) => l.state === "waiting").map((l) => line(l));
  const elsewhere = rest.filter((l) => l.state !== "waiting" && l.signal === "worse_elsewhere").map((l) => line(l));
  const restingLines = rest.filter((l) => l.state === "resting" && l.signal !== "worse_elsewhere");
  const seen = rest
    .filter((l) => l.state !== "waiting" && l.state !== "resting" && l.signal !== "worse_elsewhere")
    .map((l) => line(l, l.state === "open" ? RETRO_LOG_COPY.stillOpen : l.state === "dismissed" ? RETRO_LOG_COPY.dismissed : null));

  // How the team took the cards of the last 4 weeks.
  const took4 = tookOutcomes(e);
  const tookLine = view.first ? null : tookWords(took4, TOOK_WEEKS);
  const took = tookLine
    ? {
        bar: (Object.keys(TOOK_LABEL) as RetroTookBar["key"][]).map((key) => ({ key, label: TOOK_LABEL[key], n: took4.filter((x) => x.outcome === key).length })).filter((b) => b.n > 0),
        words: tookLine,
        decline: e.declineShare ? declineShareWords(e.declineShare) : null,
        edit: view.edit ? editedTitleWords(view.edit.before, view.edit.after) : null,
      }
    : null;

  const resting = [
    ...e.resting.map((r) => restWords(r.signal, r.until, r.since === e.week ? restTallyOf(r.signal, took4) : null)),
    ...restingLines.map((l) => l.words),
  ];

  return {
    title: entryTitle(e.week),
    written: `Written ${dayTitle(dayIn(view.at, o.timeZone))} at ${timeOf(view.at, o.timeZone)}.`,
    time: timeOf(view.at, o.timeZone),
    read: readLineWords(e.read, { orgName: o.orgName, regions: view.regions, merged: e.repo?.merged ?? null }),
    readNotes,
    settingsHref: repo.state === "off" || repo.state === "not_set_up" ? LOOPS_SECTION_HREF : null,
    first: view.first ? RETRO_COPY.firstRetro : null,
    suggested,
    quiet,
    waiting,
    elsewhere,
    followUps: e.followUps.map((f) => f.words),
    followUpsMore: e.followUpsMore > 0 ? followUpsMoreWords(e.followUpsMore) : null,
    took,
    seen,
    loops: e.loops,
    resting,
  };
}
