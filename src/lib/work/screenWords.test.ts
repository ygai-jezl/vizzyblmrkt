import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { IMAGES_OFF_LINE } from "./words";
import {
  loopsCountHint,
  addedLine,
  afterTaskDueLine,
  carriedLine,
  carryOverLabel,
  logRegionsDownText,
  brandHint,
  changeWords,
  checkSideLine,
  closeTaskLabel,
  dayNWords,
  dayTitle,
  deletedLine,
  DRAFT_KEPT_WORD,
  DRAFT_KIND_WORD,
  DRAFT_OUTCOME_TONE,
  DRAFT_OUTCOME_WORD,
  draftAskedLine,
  draftDecidedLine,
  draftKindWord,
  logDayLink,
  draftOutcomeWord,
  draftsCount,
  emptyText,
  emptyTitle,
  ENTRY_STATE_LABEL,
  historyNewest,
  IMPORT_FIELD_LABEL,
  importButton,
  importedText,
  initialsOf,
  keptLine,
  listSubLine,
  logSubLine,
  lookWords,
  MEASURE_KIND_HINT,
  MEASURE_KIND_LABEL,
  measureHint,
  memberBrandNote,
  missingColumnsText,
  nextRefLine,
  originParts,
  partLine,
  possessive,
  previewHint,
  productEventHint,
  proposedLine,
  railLabel,
  regionsDownText,
  RUNS_BETTER_LABEL,
  runsBetterHint,
  suggestionFromLine,
  suggestionLine,
  tasksTabLabel,
  unreadableText,
  unsavedLine,
  vizzyWroteLine,
  whenWords,
  whoWords,
  whoInline,
  agentSuggestionOtherRegion,
  planApprovalWords,
  planKeyOf,
  winLine,
  WORK_COPY,
  zoneHint,
} from "./screenWords";
import { WORK_CHANGE_FIELDS, WORK_LIMITS, type Measure } from "./types";

// The words Work's screens say. Made-up Lumen, Fernhill Plants and their people.

/** Who asked, for a person, Vizzy, research and the autopilot. */
const ASKED: Array<[string, { type: string; id: string | null }]> = [
  ["vizzy", { type: "member", id: "uid_sam" }],
  ["vizzy", { type: "member", id: "uid_nina" }],
  ["vizzy", { type: "member", id: "uid_gone" }],
  ["vizzy", { type: "system", id: "agent_record" }],
  ["research", { type: "member", id: "uid_sam" }],
  ["research", { type: "system", id: "agent_record" }],
  ["autopilot", { type: "system", id: "autopilot" }],
];
const NINA_ACTOR = { type: "member", id: "uid_nina" };
const PRIYA_ACTOR = { type: "member", id: "uid_priya" };
const BLANK = { keptAs: null, decidedBy: null, decidedAt: null, edited: null, kept: null, dismissed: null, why: null } as const;
/** Fernhill Plants in London, Tuesday 25 Nov shown. */
const DAY = { me: "uid_nina", names: { uid_sam: "Sam", uid_priya: "Priya" }, timeZone: "Europe/London", day: "2026-11-25" };
const DECIDED: Parameters<typeof draftDecidedLine>[0][] = [
  { ...BLANK, outcome: "waiting" },
  { ...BLANK, outcome: "kept", keptAs: "published", decidedBy: PRIYA_ACTOR, decidedAt: "2026-11-25T11:00:00.000Z", edited: true },
  { ...BLANK, outcome: "kept", keptAs: "approved", decidedBy: PRIYA_ACTOR, decidedAt: "2026-11-26T09:00:00.000Z", edited: false },
  { ...BLANK, outcome: "kept", keptAs: "added", decidedBy: NINA_ACTOR, decidedAt: "2026-11-25T11:00:00.000Z", edited: true },
  { ...BLANK, outcome: "kept", keptAs: "accepted", decidedBy: { type: "system", id: "agent_record" }, decidedAt: "2026-11-27T09:00:00.000Z", kept: 4, dismissed: 8 },
  { ...BLANK, outcome: "kept", keptAs: "accepted", decidedBy: { type: "system", id: "agent_record" }, decidedAt: "2026-11-25T09:00:00.000Z", kept: 3, dismissed: 0 },
  { ...BLANK, outcome: "kept", keptAs: "turned on", decidedBy: { type: "system", id: "agent_record" }, decidedAt: "2026-11-25T09:00:00.000Z" },
  { ...BLANK, outcome: "dismissed", decidedBy: NINA_ACTOR, decidedAt: "2026-11-25T12:00:00.000Z" },
  { ...BLANK, outcome: "dismissed", decidedBy: PRIYA_ACTOR, decidedAt: "2026-11-25T12:00:00.000Z", why: "not_for_us" },
  { ...BLANK, outcome: "dismissed", decidedBy: { type: "system", id: "agent_record" }, decidedAt: "2026-11-25T12:00:00.000Z" },
  { ...BLANK, outcome: "superseded" },
  { ...BLANK, outcome: "replaced" },
  { ...BLANK, outcome: "stale" },
  { ...BLANK, outcome: "expired" },
];

function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

const SET = { setBy: "uid_nina", setAt: "2026-11-20T09:00:00.000Z" };
const used: Measure = { kind: "used", counts: { productEvent: { connectionId: "pc_lumen", event: "note_from_template" } }, look: { days: 14 }, ...SET, then: { kind: "moves", meaning: "conversions", direction: "up", word: "Sign ups", look: { days: 60 } }, proposed: { kind: "used", reason: "It names a switch, so the win is people using what the switch turns on.", by: "rule" } };
const runs: Measure = { kind: "runs_better", what: "crashes", look: { days: 7 }, ...SET, proposed: { kind: "moves", reason: "It is for the brand, so the win is a number that moves for the brand.", by: "vizzy" } };

describe("Work's screen words", () => {
  it("keep the house style: no dashes as punctuation and no AI tells", () => {
    const names = { uid_sam: "Sam" };
    const all = [
      ...stringsIn([WORK_COPY, MEASURE_KIND_LABEL, MEASURE_KIND_HINT, RUNS_BETTER_LABEL, ENTRY_STATE_LABEL, IMPORT_FIELD_LABEL]),
      listSubLine({ name: "Lumen", view: "organisation", brandCount: 2, empty: false, vizzy: true }),
      listSubLine({ name: "Lumen Notes", view: "brand", brandCount: 2, empty: false, vizzy: false }),
      listSubLine({ name: "Fernhill Plants", view: "organisation", brandCount: 1, empty: true, vizzy: false }),
      memberBrandNote("Lumen Notes"),
      emptyTitle("Fernhill Plants"),
      emptyText(true),
      emptyText(false),
      regionsDownText(["Europe", "Asia"]),
      logRegionsDownText(["Europe"]),
      afterTaskDueLine(75),
      unreadableText(2),
      partLine(used as Extract<Measure, { kind: "used" }>),
      proposedLine(used)!,
      proposedLine(runs)!,
      suggestionLine(null),
      suggestionLine({ kind: "done", reason: "Set up work is finished once it is done, so there is nothing to look at after." }, "vizzy"),
      keptLine("runs_better", "moves", "vizzy"),
      productEventHint("Lumen's connected product"),
      runsBetterHint("memory"),
      measureHint({ status: "todo" }, used)!,
      ...WORK_CHANGE_FIELDS.flatMap((f) => [changeWords(f, "todo", "done"), changeWords(f, null, null)]),
      ...Object.values(originParts({ kind: "import", by: "uid_sam", importId: "wi_0123456789abcdef", row: 4, file: "Backlog.csv" }, SET.setAt, "Europe/London", "uid_nina", names)),
      checkSideLine({ kind: "date", at: "2026-12-09T08:00:00.000Z", byMeasure: true, due: false, timeZone: "Europe/London" }),
      logSubLine("Fernhill Plants"),
      addedLine(81, "Register for VAT"),
      nextRefLine(81),
      zoneHint("Lumen Notes", "Europe/London"),
      brandHint("Lumen for Teams"),
      missingColumnsText(["Stage", "Brand", "Check"]),
      importedText(12, 2),
      importButton(12),
      previewHint(40),
      suggestionFromLine("from today's log"),
      vizzyWroteLine("Invites for shared notebooks"),
      carryOverLabel(4),
      carriedLine(1),
      carriedLine(4),
      carriedLine(0),
      // Quick edit on the list (WORK_QUICK_EDIT_ENABLED): the open row's own lines, with each editor's label it asks about.
      historyNewest(5, 9),
      ...[WORK_COPY.rowCheckLabel, WORK_COPY.rowBlockedLabel, WORK_COPY.rowLinksLabel, WORK_COPY.rowDecisionLabel, WORK_COPY.rowPickLabel, WORK_COPY.rowApproveLabel, WORK_COPY.measureTitle].map(unsavedLine),
      deletedLine(81, "Register for VAT"),
      closeTaskLabel(81),
      // Drafts from Vizzy on the Log.
      ...stringsIn([DRAFT_KIND_WORD, DRAFT_KEPT_WORD, DRAFT_OUTCOME_WORD]),
      ...ASKED.map(([agent, by]) => draftAskedLine(agent, by, "uid_nina", names)),
      ...DECIDED.map((d) => draftDecidedLine(d, DAY) ?? ""),
      logDayLink("2026-11-27"),
      draftsCount(6),
    ];
    for (const s of all) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });

  it("say History keeps the last changes the task keeps, and that the Log keeps the rest", () => {
    expect(WORK_COPY.pageFoot).toContain(`last ${WORK_LIMITS.recent} changes`);
    expect(WORK_COPY.pageFoot).toContain("The Log keeps every one.");
  });

  it("name each place's own words for a check due on the help page", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: WorkHelp } = await import("@/components/help/pages/work");
    const page = renderToStaticMarkup(WorkHelp({ workVizzy: false, ideaWords: false }) as never).replace(/&#x27;/g, "'");
    expect(page).toContain("shows a <strong>Check due</strong> banner with its note.");
    expect(page).not.toContain(`${WORK_COPY.checkDue}</strong> with`);
    expect(page).toContain(`the task's page says <strong>${WORK_COPY.measureDueTitle}</strong>, and Today and Review ask <strong>Did it work?</strong>`);
    expect(page).toContain("shows the last 20 changes, newest first");
  });

  it("say on the help page where an operator's counts come from only while the learning loops are on", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: WorkHelp } = await import("@/components/help/pages/work");
    const { IMAGES_OFF_LINE, LOOPS_COUNT_NOTE } = await import("./words");
    const page = (loops: boolean) => renderToStaticMarkup(WorkHelp({ workVizzy: false, ideaWords: false, loops }) as never).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
    const on = page(true);
    expect(on).toContain("Work counts those from the learning loops' weekly counts across brands, never brand by brand.");
    expect(on).toContain(`Each of these counts ends "${LOOPS_COUNT_NOTE}"`);
    expect(on).toContain(`until then a count of an image kind reads "${IMAGES_OFF_LINE}"`);
    const off = page(false);
    expect(off).not.toContain("weekly counts across brands");
    expect(off).not.toContain(LOOPS_COUNT_NOTE);
    const text = on.replace(/<[^>]+>/g, " ");
    expect(dashesIn(text)).toEqual([]);
    expect(aiTellsIn(text)).toEqual([]);
  });

  it("keep the house style in Work's screens themselves", () => {
    const dir = join(process.cwd(), "src", "components", "admin", "work");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".tsx"))) {
      const text = readFileSync(join(dir, f), "utf8");
      // Only the words people read: string literals and JSX text, not class names or code.
      const literals = [...text.matchAll(/"([^"\n]{3,})"|>\s*([^<>{}\n]{3,})\s*</g)].map((m) => m[1] ?? m[2] ?? "").filter((s) => /[a-z] [a-z]/i.test(s) && !/^[a-z0-9:[\]/_.-]+( [a-z0-9:[\]/_.%()-]+)*$/.test(s));
      for (const s of literals) {
        expect(dashesIn(s), `${f}: ${s}`).toEqual([]);
        expect(aiTellsIn(s), `${f}: ${s}`).toEqual([]);
      }
    }
  });

  it("say who did it: you, a team member, Vizzy, Work, or someone who left", () => {
    const names = { uid_sam: "Sam Okafor" };
    expect(whoWords({ kind: "person", id: "uid_nina" }, "uid_nina", names)).toBe("You");
    expect(whoWords({ kind: "person", id: "uid_sam" }, "uid_nina", names)).toBe("Sam Okafor");
    expect(whoWords({ kind: "person", id: "uid_gone" }, "uid_nina", names)).toBe("Former team member");
    expect(whoWords({ kind: "vizzy", id: null }, "uid_nina", names)).toBe("Vizzy");
    expect(whoWords({ kind: "system", id: null }, "uid_nina", names)).toBe("Work");
    expect(initialsOf("Sam Okafor")).toBe("SO");
    expect(initialsOf("You")).toBe("YO");
    expect(possessive("Lumen Notes")).toBe("Lumen Notes'");
    expect(possessive("Fernhill")).toBe("Fernhill's");
  });

  it("name a coding agent by its key: the app, then whose key, yours, or a former team member's", () => {
    const names = { uid_nina: "Nina", uid_leo: "Leo" };
    const keys = { wk_ninalaptopaaaaaaaaaa: { app: "claude_code" as const, userId: "uid_nina" }, wk_leobuildboxaaaaaaaaa: { app: "cursor" as const, userId: "uid_leo" }, wk_goneaaaaaaaaaaaaaaaa: { app: "mcp_other" as const, userId: "uid_gone" } };
    const agent = (id: string) => ({ kind: "coding_agent" as const, id });
    expect(whoWords(agent("wk_ninalaptopaaaaaaaaaa"), "uid_nina", names, keys)).toBe("Claude Code, with your key");
    expect(whoWords(agent("wk_ninalaptopaaaaaaaaaa"), "uid_sam", names, keys)).toBe("Claude Code, with Nina's key");
    expect(whoWords(agent("wk_leobuildboxaaaaaaaaa"), "uid_nina", names, keys)).toBe("Cursor, with Leo's key");
    expect(whoWords(agent("wk_goneaaaaaaaaaaaaaaaa"), "uid_nina", names, keys)).toBe("Another MCP app, with a former team member's key");
    // A key that couldn't be read, or no keys at all, as before.
    expect(whoWords(agent("wk_unknownaaaaaaaaaaaaa"), "uid_nina", names, keys)).toBe("A coding agent");
    expect(whoWords(agent("wk_ninalaptopaaaaaaaaaa"), "uid_nina", names)).toBe("A coding agent");
    expect(whoInline(agent("wk_unknownaaaaaaaaaaaaa"), "uid_nina", names)).toBe("a coding agent");
    expect(whoInline(agent("wk_ninalaptopaaaaaaaaaa"), "uid_nina", names, keys)).toBe("Claude Code, with your key");
  });

  it("say what an agent's save, ask and link did, a tick, and a version's text removed with no words", () => {
    expect(changeWords("typedLinks", [], [], { tool: "save_plan" })).toBe("saved a plan version");
    expect(changeWords("typedLinks", [], [], { tool: "ask_plan_approval" })).toBe("asked for an OK on a plan");
    expect(changeWords("typedLinks", [], [], { tool: "link_pull_request" })).toBe("linked a pull request");
    expect(changeWords("typedLinks", [], [], { tool: "work_page" })).toBe("changed what it's connected to");
    expect(changeWords("agentCanBuild", null, { by: "uid_nina", at: "2026-11-26T10:00:00.000Z" })).toBe("ticked Agent can build");
    expect(changeWords("agentCanBuild", { by: "uid_nina" }, null)).toBe("took off Agent can build");
    expect(changeWords("planText", { planId: "wp_aaaaaaaaaaaaaaaaaaaa", step: "build", version: "2" }, { removed: true })).toBe("removed the text of build plan v2");
    expect(changeWords("planText", null, null)).toBe("removed a plan version's text");
    expect(agentSuggestionOtherRegion("Lumen Docs", "Lumen Notes")).toBe("This task would live in Lumen Docs, and this key's suggestions wait in Lumen Notes' Review. Make a key in Lumen Docs to suggest its tasks.");
    expect(planApprovalWords({ planId: "wp_aaaaaaaaaaaaaaaaaaaa", version: "1" }, undefined)).toBe("A plan kept in Work, version 1");
    expect(planKeyOf(undefined, "1", "wp_aaaaaaaaaaaaaaaaaaaa")).toBe("plan:wp_aaaaaaaaaaaaaaaaaaaa");
    expect(planKeyOf("https://docs.lumen.example/p", "v2")).toBe("https://docs.lumen.example/p v2");
    // One outside page saved as both steps: a key a step, so the Plan's state never shows on the Build plan's row.
    expect(planKeyOf("https://docs.lumen.example/p", "v2", null, "plan")).not.toBe(planKeyOf("https://docs.lumen.example/p", "v2", null, "build"));
    expect(planKeyOf(undefined, "1", "wp_aaaaaaaaaaaaaaaaaaaa", "build")).toBe("plan:wp_aaaaaaaaaaaaaaaaaaaa");
  });

  it("say where a task came from", () => {
    const names = { uid_sam: "Sam" };
    expect(originParts({ kind: "person", by: "uid_sam" }, "2026-11-18T10:00:00.000Z", "Europe/London", "uid_nina", names)).toEqual({ from: "Added by Sam", rest: "on 18 Nov." });
    expect(originParts({ kind: "import", by: "uid_nina", importId: "wi_0123456789abcdef", row: 4, file: "Backlog.csv" }, "2026-11-02T17:31:00.000Z", "Europe/London", "uid_nina", names)).toEqual({ from: "Imported from Backlog.csv", rest: "by you on 2 Nov, row 4." });
    expect(originParts({ kind: "suggestion", agent: "vizzy", agentActionId: `aa_${"1".repeat(40)}`, evidence: [], by: "uid_nina" }, "2026-11-18T10:00:00.000Z", "UTC", "uid_nina", names).from).toBe("From Vizzy:");
    expect(originParts({ kind: "suggestion", agent: "coding_agent", keyId: "wk_ninalaptopaaaaaaaaaa", agentActionId: `aa_${"1".repeat(40)}`, evidence: [], by: "uid_sam" }, "2026-11-18T10:00:00.000Z", "UTC", "uid_nina", names)).toEqual({
      from: "From a coding agent:",
      rest: "added from its suggestion by Sam on 18 Nov.",
    });
  });

  it("say each change with its before and after", () => {
    const brandName = (id: string) => (id === "ten_lumen" ? "Lumen Notes" : undefined);
    expect(changeWords("status", "todo", "in_progress")).toBe("moved it from To do to In progress");
    expect(changeWords("stage", "build", "market")).toBe("moved it from 4 Build to 5 Market");
    expect(changeWords("stage", null, "set_up")).toBe("set the stage to 3 Set up");
    expect(changeWords("mustHave", false, true)).toBe("marked it Must have");
    expect(changeWords("brandId", null, "ten_lumen", { brandName })).toBe("tagged it Lumen Notes");
    expect(changeWords("brandId", "ten_lumen", null)).toBe("made it a whole business task");
    expect(changeWords("notes", "", "Two quotes so far")).toBe("changed the notes to “Two quotes so far”");
    expect(changeWords("check", null, "too_soon")).toBe("read the check: Too soon to tell");
    expect(changeWords("check", null, "checked")).toBe("marked the check done");
    expect(changeWords("added", null, null, { tool: "import" })).toBe("imported it");
    expect(changeWords("check", null, null, { tool: "work_count" })).toBe("counted the check");
  });

  it("read a measure one way everywhere", () => {
    expect(winLine(used)).toBe("Used, then Moves a number");
    expect(winLine(null)).toBeNull();
    expect(lookWords({ days: 1 })).toBe("1 day after it's done");
    expect(lookWords({ outputs: 20 })).toBe("after 20 outputs");
    expect(partLine(used as Extract<Measure, { kind: "used" }>, { connection: () => "Lumen app" })).toBe("Used: note_from_template events from Lumen app, 14 days after it's done.");
    expect(partLine(used as Extract<Measure, { kind: "used" }>, { connection: () => "Lumen app", event: () => "Notes made from a template" })).toBe(
      "Used: notes made from a template from Lumen app, 14 days after it's done.",
    );
    expect(partLine({ kind: "moves", meaning: "conversions", direction: "up", word: "Orders", look: { days: 14 } })).toBe("Moves a number: orders up, 14 days after it's done.");
    expect(proposedLine(used)).toBe("Suggested: Used. It names a switch, so the win is people using what the switch turns on. You kept it.");
    expect(proposedLine(runs)).toBe("Vizzy suggested Moves a number. It is for the brand, so the win is a number that moves for the brand. Runs better was picked over it.");
    expect(measureHint({ status: "in_progress" }, used)).toBe("The 14 days start when it's done. Then it asks: did it work? Better, Same, Worse or Too soon to tell. The then waits for that read.");
    expect(measureHint({ status: "done" }, used)).toBeNull();
    expect(runsBetterHint("crashes")).toBe("Work can't count crashes, so your read is the record.");
  });

  it("date checks and days in the brand's zone", () => {
    expect(checkSideLine({ kind: "date", at: "2026-12-09T08:00:00.000Z", byMeasure: false, due: false, timeZone: "Europe/London" })).toBe("On 9 Dec at 08:00.");
    expect(checkSideLine({ kind: "date", at: "2026-12-09T13:00:00.000Z", byMeasure: false, due: false, timeZone: "America/New_York" })).toBe("On 9 Dec at 08:00.");
    expect(checkSideLine({ kind: "after_task", at: null, byMeasure: false, due: false, timeZone: "UTC", afterRef: 75 })).toBe("When #75 is done");
    expect(whenWords("2026-11-25T10:20:00.000Z", "Europe/London", "2026-11-25")).toBe("Today, 10:20");
    expect(whenWords("2026-11-24T16:40:00.000Z", "Europe/London", "2026-11-25")).toBe("24 Nov, 16:40");
    expect(dayTitle("2026-11-25")).toBe("Wednesday 25 Nov");
    expect(railLabel("2026-11-25")).toBe("Wed 25 Nov");
    expect(dayNWords(3, false)).toBe("Day 3");
    expect(tasksTabLabel(12)).toBe("Tasks · 12 open");
    expect(tasksTabLabel(null)).toBe("Tasks");
  });
});

describe("the measure picker's hint for an operator's own counts", () => {
  const on = { loops: true, images: true, meter: true };

  it("says Work counts a purpose, a type or a loop kind from the learning loops' weekly counts while they are on", () => {
    expect(loopsCountHint({ counts: "loopKind", loopKind: "next_up" }, on)).toBe(WORK_COPY.loopsCountHint);
    expect(loopsCountHint({ counts: "type" }, on)).toBe(WORK_COPY.loopsCountHint);
    expect(loopsCountHint({ counts: "purpose" }, on)).toBe(WORK_COPY.loopsCountHint);
  });

  it("says what isn't counted on this copy: AI calls with the meter off, an image kind with image learning off", () => {
    expect(loopsCountHint({ counts: "purpose" }, { ...on, meter: false })).toBe(WORK_COPY.meterOffHint);
    expect(loopsCountHint({ counts: "loopKind", loopKind: "blog_hero" }, { ...on, images: false })).toBe(IMAGES_OFF_LINE);
    expect(loopsCountHint({ counts: "loopKind", loopKind: "loop_learn" }, { ...on, images: false })).toBe(IMAGES_OFF_LINE);
    expect(loopsCountHint({ counts: "loopKind", loopKind: "loop_learn" }, { ...on, images: false, learners: false })).toBe(IMAGES_OFF_LINE);
    // Intro learning on with image learning off: the learners' own counts are kept (Work task 32, piece 2).
    expect(loopsCountHint({ counts: "loopKind", loopKind: "loop_learn" }, { ...on, images: false, learners: true })).toBe(WORK_COPY.loopsCountHint);
    expect(loopsCountHint({ counts: "loopKind", loopKind: "blog_hero" }, { ...on, images: false, learners: true })).toBe(IMAGES_OFF_LINE);
    expect(loopsCountHint({ counts: "loopKind", loopKind: "next_up" }, { ...on, images: false })).toBe(WORK_COPY.loopsCountHint);
  });

  it("leaves the hint as it was for anything else, with the loops off, or for someone who isn't an operator", () => {
    expect(loopsCountHint({ counts: "none" }, on)).toBeNull();
    expect(loopsCountHint({ counts: "event" }, on)).toBeNull();
    expect(loopsCountHint({ counts: "loopKind", loopKind: "next_up" }, { ...on, loops: false })).toBeNull();
    expect(loopsCountHint({ counts: "type" }, null)).toBeNull();
    for (const line of [WORK_COPY.loopsCountHint, WORK_COPY.meterOffHint]) expect([...dashesIn(line), ...aiTellsIn(line)]).toEqual([]);
  });
});

describe("the words for Vizzy's drafts on the Log", () => {
  it("name who asked: the member's chat, research run by someone, or the autopilot", () => {
    expect(ASKED.map(([agent, by]) => draftAskedLine(agent, by, "uid_nina", { uid_sam: "Sam" }))).toEqual([
      "Vizzy, in Sam's chat",
      "Vizzy, in your chat",
      "Vizzy, in a former team member's chat",
      "Vizzy",
      "Research, run by Sam",
      "Research",
      "Autopilot",
    ]);
  });

  it("say what became of each, with the day decided only when it isn't the day shown", () => {
    expect(DECIDED.map((d) => draftDecidedLine(d, DAY))).toEqual([
      null,
      "Published by Priya after changes",
      "Approved by Priya on 26 Nov",
      "Added by you after edits",
      "4 of 12 accepted on 27 Nov",
      "3 accepted",
      "Turned on by YouGrow",
      "Dismissed by you",
      "Dismissed by Priya: Not for us",
      "Dismissed on the brand map",
      null,
      "Replaced by newer research",
      null,
      null,
    ]);
  });

  it("give each outcome its chip word and tone, and each kind its word", () => {
    expect(DECIDED.map((d) => [draftOutcomeWord(d), DRAFT_OUTCOME_TONE[d.outcome]])).toEqual([
      ["Waiting", "blue"],
      ["Published", "green"],
      ["Approved", "green"],
      ["Added", "green"],
      ["Accepted", "green"],
      ["Accepted", "green"],
      ["Turned on", "green"],
      ["Dismissed", "neutral"],
      ["Dismissed", "neutral"],
      ["Dismissed", "neutral"],
      ["Saved again later", "muted"],
      ["Replaced", "muted"],
      ["Gone", "muted"],
      ["Nobody decided", "muted"],
    ]);
    expect(draftKindWord("launch_journey")).toBe("Welcome emails");
    expect(draftKindWord("work_task")).toBe("Task");
    expect(draftKindWord("something_new")).toBe("Draft");
    expect(logDayLink("2026-11-27")).toBe("On the Log for Fri 27 Nov");
    expect([draftsCount(1), draftsCount(6)]).toEqual(["1 draft from Vizzy", "6 drafts from Vizzy"]);
    expect([WORK_COPY.draftsTitle, WORK_COPY.noDraftsToday, WORK_COPY.noDraftsPast]).toEqual(["Drafts from Vizzy", "Nothing drafted yet today.", "Nothing drafted that day."]);
  });
});

describe("the delivery line's words in a measure and History (ADR-0038)", () => {
  it("say where a measure looks from", () => {
    expect(lookWords({ days: 14 }, "done")).toBe("14 days after it's done");
    expect(lookWords({ days: 14 }, "on_for_users")).toBe("14 days after it's done and on for users");
    expect(lookWords({ days: 1 }, "on_here")).toBe("1 day after it's done and on here");
    expect(lookWords({ outputs: 20 }, "on_for_users")).toBe("after 20 outputs");
  });

  it("say the line moved a measure's check to look from On for users, with the day in the brand's zone", () => {
    const after = { kind: "date", at: "2026-12-05T13:00:00.000Z", setBy: "measure", which: "first" };
    expect(changeWords("check", null, after, { tool: "delivery_lane", timeZone: "America/New_York" })).toBe("moved the check to 5 Dec: it looks from On for users");
    expect(changeWords("check", null, after, { tool: "check_now", timeZone: "America/New_York" })).toBe("moved the check to 5 Dec: it looks from On for users");
    expect(changeWords("check", null, after, { tool: "delivery_lane" })).toBe("moved the check: it looks from On for users");
    expect(changeWords("check", null, after, { tool: "work_page" })).toBe("set the check");
    for (const s of [lookWords({ days: 14 }, "on_for_users"), lookWords({ days: 1 }, "on_here"), changeWords("check", null, after, { tool: "delivery_lane", timeZone: "Europe/London" })]) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });
});
