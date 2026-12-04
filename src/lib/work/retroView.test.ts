import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { retroEntry } from "@/lib/loops/retro/testing/entry";
import type { RetroEntry, RetroLine, RetroOutcomeRow } from "@/lib/loops/retro/types";
import type { AgentActionId } from "@/lib/types/agentAction";
import type { RetroLogView } from "./retro";
import { cardStateWords, retroEntryView, tookOutcomes, type RetroEntryView } from "./retroView";

/**
 * The weekly retro's entry as the Log draws it (learning loops step 6): every part of the mockup's
 * week of 3 May at Acme, the quiet weeks, sources it couldn't read, and people named only when read.
 * Made up: Acme runs the copy, Nina runs it with Leo and Sam on the team.
 */

const T = (c: string) => `wt_${c.repeat(20)}`;
const A = (c: string): AgentActionId => `aa_${c.repeat(40)}`;
const AT = "2027-05-11T07:04:00.000Z";
const line = (over: Partial<RetroLine> & Pick<RetroLine, "signal" | "family" | "key" | "words">): RetroLine => ({ who: [], state: "listed", refs: [], ...over });

const LINES: RetroLine[] = [
  line({ signal: "read_worse", family: "work", key: `read_worse:${T("a")}`, words: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May.", who: [{ kind: "person", id: "uid_nina" }], state: "suggested" }),
  line({
    signal: "plan_stall",
    family: "learning",
    key: "plan_stall:edit_mode:pro:signalled",
    words: "Edit mode, Pro, fewer than 10 organisations.",
    state: "suggested",
    refs: [{ kind: "fleet_cell", ref: "fh:edit_mode:2027-W18|stuck.signalled.p.pro" }],
  }),
  line({ signal: "checks_failing", family: "repo", key: "checks_failing:abc123", words: "It failed on the merge commits of #512, #517 and #520 in 2 weeks. The second time in 8 weeks.", state: "suggested" }),
  line({ signal: "held_off", family: "work", key: `held_off:${T("b")}`, words: "Turn on #118 Export orders as CSV for users, or drop it. In this copy since 19 Apr; its switch EXPORT_CSV_ENABLED is off here.", state: "waiting" }),
  line({ signal: "worse_elsewhere", family: "work", key: `worse_elsewhere:${T("c")}`, words: "#88, in Europe, read Worse on 5 May. Open it in Acme Europe to follow it up." }),
  line({ signal: "win", family: "work", key: `win:${T("d")}`, words: "Win: #112 Turn on image versions on Pro read Better on 4 May.", who: [{ kind: "person", id: "uid_leo" }] }),
  line({ signal: "reads", family: "work", key: "reads", words: "Reads this week: Better 1, Same 1, Worse 2 (1 in Europe), Too soon to tell 2." }),
  line({ signal: "decision_overruled", family: "work", key: "decision_overruled", words: "Decisions: 5 recorded. The recommended pick was overruled in 2: Vizzy's 1 and a coding agent's 1.", who: [{ kind: "person", id: "uid_gone" }] }),
  line({ signal: "plan_sent_back", family: "work", key: "plan_sent_back", words: "Plans: 2 approved, 1 sent back with Change it." }),
  line({ signal: "delivery_week", family: "work", key: "delivery_week", words: "Delivery at Acme: 14 pull requests merged, 11 reached this copy, 9 on for users." }),
  line({ signal: "sessions", family: "work", key: "sessions", words: "Coding sessions: 14 started this week; 3 not linked to a task." }),
  line({ signal: "stamps_lost", family: "learning", key: "stamps_lost:post_image", words: "Post images: 97% stamped.", state: "open" }),
  line({ signal: "lane_behind", family: "learning", key: "lane_behind", words: "Learning runs visited 88% of the brands they list.", state: "resting" }),
  line({ signal: "loops_week", family: "learning", key: "loops_week", words: "The Loops section's week, in words (2 lines)." }),
];

const OUTCOMES: RetroOutcomeRow[] = [
  { agentActionId: A("2"), week: "2027-W17", key: `read_worse:${T("e")}`, outcome: "added", taskId: T("e") },
  { agentActionId: A("3"), week: "2027-W17", key: "lane_behind", outcome: "edited", taskId: T("f"), edited: ["title"] },
  { agentActionId: A("4"), week: "2027-W16", key: "stamps_lost:post_image", outcome: "dismissed", why: "not_for_us" },
  { agentActionId: A("5"), week: "2027-W15", key: "stamps_lost:post_image", outcome: "expired" },
  { agentActionId: A("6"), week: "2027-W15", key: "plan_stall:image_style:free:stamped", outcome: "dismissed", why: "already_on_it" },
  // Outside the 4 weeks: How the team took them leaves it out.
  { agentActionId: A("7"), week: "2027-W12", key: "lane_behind", outcome: "added", taskId: T("g") },
];

const WEEK: RetroEntry = retroEntry({
  lines: LINES,
  suggested: [
    { agentActionId: A("a"), key: `read_worse:${T("a")}`, title: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May" },
    { agentActionId: A("b"), key: "plan_stall:edit_mode:pro:signalled", title: "Check a learning stall in the Loops section" },
    { agentActionId: A("c"), key: "checks_failing:abc123", title: "The unit tests check keeps failing after merges to main" },
  ],
  outcomes: OUTCOMES,
  followUps: [
    {
      taskId: T("h"),
      ref: 97,
      key: "plan_stall:image_style:free:stamped",
      from: "2027-04-21",
      was: { n: 21 },
      now: { n: 14 },
      call: "better",
      words: "#97 Image style learning is stuck on Free (from the retro of 5 Apr, done 19 Apr, on for users 21 Apr): organisations stuck at Stamped 21, now 14. Check due 19 May.",
    },
  ],
  followUpsMore: 2,
  resting: [{ signal: "stamps_lost", since: "2027-W18", until: "2027-W22", cells: [] }],
  repo: { branch: "main", merged: 31, promotions: 0, fixes: 3, fromForks: 2, reverts: 1, revertsListed: [{ pr: 523, reverted: 509, days: 2 }], checksFailing: [], checksRead: 31, skipped: 0, statuses: false },
  loops: ["Image style: 14 organisations made images but never voted.", "Edit mode: fewer than 10 organisations reached Signalled."],
  declineShare: { declined: 3, of: 14 },
});

const view = (over: Partial<RetroLogView> = {}, entry: RetroEntry = WEEK): RetroLogView => ({
  id: `wl_${"0".repeat(24)}`,
  at: AT,
  entry,
  cards: {
    [A("a")]: { outcome: "open" },
    [A("b")]: { outcome: "edited", taskId: T("i"), ref: 131 },
    [A("c")]: { outcome: "dismissed", why: "not_now" },
  },
  regions: 2,
  first: false,
  edit: { before: "Learning runs are behind", after: "Spread Monday's runs" },
  ...over,
});
const NAMES = { uid_nina: "Nina", uid_leo: "Leo" };
const draw = (v: RetroLogView = view()) => retroEntryView(v, { orgName: "Acme", me: "uid_sam", names: NAMES, timeZone: "Europe/London" });

/** Every string the view holds. */
function wordsIn(v: RetroEntryView): string[] {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return out;
}

describe("the weekly retro's entry on the Log", () => {
  it("draws the mockup's week: header, Read line, the three cards with their state now, and every part in order", () => {
    const v = draw();
    expect(v.title).toBe("Weekly retro, week of 3 May");
    expect(v.written).toBe("Written Tuesday 11 May at 08:04.");
    expect(v.time).toBe("08:04");
    expect(v.read).toBe(
      "Counts across brands (52 of 52 brands reported), Acme's Work (2 regions), Work's delivery line, the learning registry, and pull requests into main in acme/app (31 merged). Not read yet: Vizzy across brands.",
    );
    expect(v.readNotes).toEqual([]);
    expect(v.settingsHref).toBeNull();
    expect(v.first).toBeNull();
    expect(v.quiet).toBeNull();
    expect(v.suggested.map((c) => [c.intentLabel, c.title, c.sub, c.loopsHref, c.state, c.reviewHref, c.taskHref])).toEqual([
      ["Enhance", "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May", null, null, "Waiting", `/admin/approvals#rv-aa-${A("a")}`, null],
      ["Fix", "Check a learning stall in the Loops section", "Edit mode, Pro, fewer than 10 organisations.", "/admin/account/loops", "Edited, added as #131", null, "/admin/work/131"],
      ["Fix", "The unit tests check keeps failing after merges to main", "It failed on the merge commits of #512, #517 and #520 in 2 weeks. The second time in 8 weeks.", null, "Dismissed: Not now", null, null],
    ]);
    expect(v.waiting.map((l) => l.words)).toEqual([LINES[3]!.words]);
    expect(v.elsewhere.map((l) => l.words)).toEqual(["#88, in Europe, read Worse on 5 May. Open it in Acme Europe to follow it up."]);
    expect(v.followUps).toEqual([WEEK.followUps[0]!.words]);
    expect(v.followUpsMore).toBe("And 2 more, due later.");
  });

  it("says how the team took the last 4 weeks' cards, with the bar, the declined share and one edit", () => {
    const took = draw().took!;
    expect(took.bar).toEqual([
      { key: "added", label: "Added", n: 1 },
      { key: "edited", label: "Edited then added", n: 1 },
      { key: "dismissed", label: "Dismissed", n: 2 },
      { key: "expired", label: "Expired", n: 1 },
    ]);
    expect(took.words).toBe("Last 4 weeks: 5 suggested, 1 added as written, 1 edited then added, 2 dismissed (Not for us 1, Already on it 1), 1 expired.");
    expect(took.decline).toBe("Declined share, last 8 weeks: 3 of 14.");
    expect(took.edit).toBe("One edit: “Learning runs are behind” became “Spread Monday's runs”.");
    expect(tookOutcomes(WEEK).map((o) => o.week)).not.toContain("2027-W12");
  });

  it("lists Also seen with people named when read, a card still in Review tagged, and the Loops section's week under its line", () => {
    const v = draw();
    expect(v.seen.map((l) => [l.words, l.who, l.tag])).toEqual([
      [LINES[5]!.words, "Leo", null],
      [LINES[6]!.words, null, null],
      // Someone who left the team shows as Former team member.
      [LINES[7]!.words, "Former team member", null],
      [LINES[8]!.words, null, null],
      [LINES[9]!.words, null, null],
      [LINES[10]!.words, null, null],
      [LINES[11]!.words, null, "Still in Review"],
      [LINES[13]!.words, null, null],
    ]);
    expect(v.seen.find((l) => l.key === "loops_week")?.loops).toBe(true);
    expect(v.loops).toEqual(WEEK.loops);
    // Names come only from the ids the entry keeps: nothing stored holds one.
    expect(JSON.stringify(WEEK)).not.toMatch(/Nina|Leo/);
  });

  it("rests a kind with how its last cards went, and lists what fired while it rests", () => {
    expect(draw().resting).toEqual([
      "Suggestions about lost stamps rest until 1 Jun, or sooner if lost stamps double: of the last 2, 1 was dismissed (Not for us) and 1 expired.",
      "Learning runs visited 88% of the brands they list.",
    ]);
    // A rest from an earlier week says only until when.
    const older = draw(view({}, { ...WEEK, resting: [{ signal: "stamps_lost", since: "2027-W17", until: "2027-W21", cells: [] }] }));
    expect(older.resting[0]).toBe("Suggestions about lost stamps rest until 25 May, or sooner if lost stamps double.");
  });

  it("says a quiet week, three cards still open, and the first retro", () => {
    const quiet = { ...WEEK, suggested: [], lines: LINES.filter((l) => l.state !== "suggested") };
    expect(draw(view({}, quiet)).quiet).toBe("Nothing to suggest this week.");
    const open: RetroOutcomeRow[] = ["x", "y", "z"].map((c) => ({ agentActionId: A(c), week: "2027-W17", key: `held_off:${T(c)}`, outcome: "open" }));
    expect(draw(view({}, { ...quiet, outcomes: open })).quiet).toBe("3 suggestions from last week still wait in Review, so the retro suggests nothing new this week.");
    const first = draw(view({ first: true, edit: null }, { ...quiet, outcomes: [], followUps: [], followUpsMore: 0, declineShare: null }));
    expect(first.first).toBe("The first weekly retro. Did it work and How the team took them start next week.");
    expect(first.took).toBeNull();
  });

  it("says what it couldn't read, and links Settings › Loops when the repo wasn't read", () => {
    const sources = { ...WEEK.read.sources, fleet: { state: "off" as const, why: "loops_off" }, delivery: { state: "off" as const, why: "delivery_off" }, repo: { state: "off" as const, why: "delivery_off" } };
    const v = draw(view({}, { ...WEEK, repo: undefined, read: { ...WEEK.read, sources, regionsMissing: ["asia"], repo: null, coverage: null } }));
    expect(v.read).toBe("Acme's Work (2 regions) and the learning registry. Not read yet: Vizzy across brands.");
    expect(v.readNotes).toEqual([
      "Counts across brands are off on this copy.",
      "Pull requests aren't read: Work's delivery line is off on this copy.",
      "Work in Asia didn't answer, so its rows are left out.",
    ]);
    expect(v.settingsHref).toBe("/admin/account/loops");
    // A copy with fewer than 10 organisations: no brand count.
    const few = draw(view({}, { ...WEEK, read: { ...WEEK.read, coverage: { all: true } } }));
    expect(few.read).toMatch(/^Counts across brands \(all brands reported\), Acme's Work/);
  });

  it("says each card's state as the Log reads it now", () => {
    expect([
      cardStateWords(undefined),
      cardStateWords({ outcome: "open" }),
      cardStateWords({ outcome: "added", taskId: T("a"), ref: 125 }),
      cardStateWords({ outcome: "added", taskId: T("a") }),
      cardStateWords({ outcome: "edited", taskId: T("a"), ref: 124 }),
      cardStateWords({ outcome: "dismissed" }),
      cardStateWords({ outcome: "dismissed", why: "wrong" }),
      cardStateWords({ outcome: "expired" }),
    ]).toEqual([null, "Waiting", "Added as #125", "Added", "Edited, added as #124", "Dismissed", "Dismissed: Wrong", "Expired"]);
  });

  it("writes every word in the house style", () => {
    for (const words of wordsIn(draw())) expect([...dashesIn(words), ...aiTellsIn(words)], words).toEqual([]);
  });
});
