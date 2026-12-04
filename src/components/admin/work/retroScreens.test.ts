import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { retroEntry } from "@/lib/loops/retro/testing/entry";
import type { AgentActionId } from "@/lib/types/agentAction";
import type { AddScreen, LogScreen, TaskScreen } from "@/lib/work/screens";
import { blankPart } from "@/lib/work/form";
import { NO_LOG_AGENTS } from "@/lib/work/taskAgents";
import { DUE, MEMBER } from "@/lib/work/testing/screens";
import type { WorkTask } from "@/lib/work/types";

/**
 * The weekly retro on Work's screens (LOOPS_RETRO_ENABLED, learning loops step 6): its entry on the
 * Log for the people who run the copy, a task added from one of its cards (the origin, History, the
 * retro's reading on the check, and why it suggested it for operators only) and Edit then add
 * filled from a card. Made up: Acme, where Nina runs the copy and Sam is a member.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { WorkLog } = await import("./WorkLog");
const { TaskPage, historyLine } = await import("./TaskPage");
const { TaskForm } = await import("./TaskForm");
const { MeasurePicker } = await import("./MeasurePicker");

const ACTION: AgentActionId = `aa_${"2".repeat(40)}`;
const WHY = "Edit mode, Pro: every organisation that reached Signalled is stuck there, none Learning for 28 days. Fewer than 10 organisations, so the counts show only in the Loops section. Week of 3 May.";
const OPERATOR_LINE = "The weekly retro reads it Better: fewer organisations stuck at Signalled than when it suggested this. Both counts are under 10, so they show only in the Loops section.";
const OTHERS_LINE = "Only the people who run this copy see the retro&#x27;s count. The description says what to read it on.";

// --- The Log -----------------------------------------------------------------------------------

const logScreen = (retro: LogScreen["day"]["retro"]): LogScreen => ({
  name: "Acme",
  view: "organisation",
  owner: true,
  oneBrand: false,
  multiBrand: true,
  member: false,
  sessionBrand: { id: "ten_acme", name: "Acme" },
  canImport: false,
  canDelete: false,
  workVizzy: false,
  ideaWords: false,
  workDelivery: true,
  me: "uid_nina",
  day: {
    day: "2027-05-11",
    entries: [],
    inFlight: [],
    moved: [],
    decisions: [],
    rail: [],
    today: true,
    timeZone: "Europe/London",
    tasks: {},
    planTitles: {},
    regionsDown: [],
    capped: false,
    carry: 0,
    drafts: null,
    draftsAtLeast: false,
    retro,
  },
  openCount: 0,
  checks: [],
  names: { uid_nina: "Nina" },
  brandNames: { ten_acme: "Acme" },
  openTasks: [],
  logBrands: [{ id: "ten_acme", name: "Acme" }],
  wholeBusiness: true,
  draft: null,
  agents: NO_LOG_AGENTS,
});

describe("the weekly retro's entry on the Log", () => {
  const entry = retroEntry();
  const id = entry.suggested[0]!.agentActionId;
  const view = { id: `wl_${"0".repeat(24)}`, at: "2027-05-11T07:04:00.000Z", entry, cards: { [id]: { outcome: "open" as const } }, regions: 2, first: false, edit: null };

  it("shows between In flight and Checks due, with its header, Read line and the card waiting in Review", () => {
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: logScreen(view) }));
    expect(html).toContain("Weekly retro, week of 3 May");
    expect(html).toContain("Written Tuesday 11 May at 08:04. Only the people who run this copy see this.");
    expect(html).toContain("Acme&#x27;s Work (2 regions)");
    expect(html).toContain("Not read yet: Vizzy across brands.");
    expect(html).toContain("Suggested, waiting in Review");
    expect(html).toContain("Follow up #104 Shorter first questions in onboarding: read Worse on 6 May");
    expect(html).toContain(">Enhance<");
    expect(html).toContain(">Waiting<");
    expect(html).toContain(`href="/admin/approvals#rv-aa-${id}"`);
    const at = (s: string) => html.indexOf(s);
    expect(at("In flight")).toBeLessThan(at("Weekly retro, week of 3 May"));
    expect(at("Weekly retro, week of 3 May")).toBeLessThan(at("Checks due"));
  });

  it("isn't there for anyone else, or with the switch off: the Log carries no entry", () => {
    for (const retro of [null, undefined]) expect(renderToStaticMarkup(createElement(WorkLog, { screen: logScreen(retro) }))).not.toContain("Weekly retro");
  });
});

// --- A task added from a card ------------------------------------------------------------------

const retroTask: WorkTask = { ...DUE.page.task, title: "Turn on Edit mode learning for Pro", origin: { kind: "suggestion", agent: "retro", agentActionId: ACTION, evidence: [], by: "uid_nina" } };
const OPERATOR: TaskScreen = {
  ...DUE,
  page: { ...DUE.page, task: retroTask },
  suggested: {
    from: "from the weekly retro of 3 May",
    edited: [{ label: "Title", was: "Check a learning stall in the Loops section" }],
    log: null,
    retro: { at: "2027-05-11T12:04:00.000Z", why: { words: WHY, logHref: "/admin/work/log?day=2027-05-11", loopsHref: "/admin/account/loops" } },
  },
  retroCheck: OPERATOR_LINE,
};
const OTHERS: TaskScreen = { ...OPERATOR, me: "uid_sam", suggested: { ...OPERATOR.suggested!, retro: { at: "2027-05-11T12:04:00.000Z" } }, retroCheck: OTHERS_LINE.replace("&#x27;", "'") };

describe("a task added from the weekly retro's card", () => {
  it("for an operator: says where it came from, the retro's reading on the due check, why it suggested it, and History says the retro", () => {
    const html = renderToStaticMarkup(createElement(TaskPage, { screen: OPERATOR }));
    expect(html).toContain("From the weekly retro of 3 May.");
    expect(html).toContain("edited before adding");
    expect(html).toContain(OPERATOR_LINE);
    // The reading sits in the check's banner, above the reads.
    expect(html.indexOf(OPERATOR_LINE)).toBeLessThan(html.indexOf("Too soon to tell"));
    expect(html).toContain("Why the retro suggested it");
    expect(html).toContain(WHY);
    expect(html).toContain('href="/admin/work/log?day=2027-05-11"');
    expect(html).toContain("Open the week&#x27;s retro");
    expect(html).toContain('href="/admin/account/loops"');
    expect(html).toContain("What the retro suggested");
    expect(html).not.toContain("What Vizzy suggested");
    expect(html).toContain("added it from the weekly retro, with a new title");
    expect(html).toContain("Weekly retro</span> suggested it in Review");
    expect(html).not.toContain("Vizzy&#x27;s suggestion");
  });

  it("for anyone else: the same origin and History, the line that says only operators see the count, and no evidence", () => {
    const html = renderToStaticMarkup(createElement(TaskPage, { screen: OTHERS }));
    expect(html).toContain("From the weekly retro of 3 May.");
    expect(html).toContain(OTHERS_LINE);
    expect(html).not.toContain("Why the retro suggested it");
    expect(html).not.toContain(WHY);
    expect(html).toContain("Weekly retro</span> suggested it in Review");
  });

  it("before its check is due, the retro's reading sits under How we'll know it worked", () => {
    const notDue: TaskScreen = { ...OPERATOR, page: { ...OPERATOR.page, due: false } };
    const html = renderToStaticMarkup(createElement(TaskPage, { screen: notDue }));
    expect(html).toContain(OPERATOR_LINE);
    expect(html.indexOf("How we&#x27;ll know it worked")).toBeLessThan(html.indexOf(OPERATOR_LINE));
  });

  it("History says the retro, never Vizzy, for whoever added it", () => {
    const added = { at: "2027-05-11T12:30:00.000Z", field: "added" as const, who: { kind: "person" as const, id: "uid_nina" }, after: null };
    const base = { me: "uid_sam", names: { uid_nina: "Nina" }, origin: retroTask.origin, brandName: () => undefined, timeZone: "Europe/London", today: "2027-05-11" };
    expect(historyLine(added, base).what).toBe("added it from the weekly retro");
    expect(historyLine(added, { ...base, titleEdited: true })).toMatchObject({ who: "Nina", what: "added it from the weekly retro, with a new title", vizzy: false, agent: false });
  });

  it("leaves every other task as it was: no reading, no evidence, no retro line", () => {
    for (const screen of [DUE, MEMBER]) {
      const html = renderToStaticMarkup(createElement(TaskPage, { screen }));
      expect(html).not.toContain("weekly retro");
      expect(html).not.toContain("data-retro-check");
    }
  });
});

// --- Edit then add -----------------------------------------------------------------------------

const addScreen: Pick<AddScreen, "nextRef" | "defaultBrandId" | "options" | "multiBrand" | "oneBrand" | "sessionBrand" | "ideaWords"> & { name: string } = {
  name: "Acme",
  nextRef: 131,
  ideaWords: false,
  defaultBrandId: "ten_acme",
  multiBrand: true,
  oneBrand: false,
  sessionBrand: { id: "ten_acme", name: "Acme" },
  options: {
    brands: [
      { id: "ten_acme", name: "Acme", region: "us", timeZone: "Europe/London", today: "2027-05-11", repos: [], products: [], word: null },
      { id: "ten_acme-eu", name: "Acme Europe", region: "eu", timeZone: "Europe/Berlin", today: "2027-05-11", repos: [], products: [], word: null },
    ],
    wholeBusiness: true,
    ideas: [],
    openTasks: [],
    meanings: ["conversions"],
    operator: true,
    loopsRepo: null,
    counting: null,
  },
};

describe("Edit then add from a weekly retro card", () => {
  it("says it is the retro's, why it suggests it, who sees a whole business task, and marks the retro's kind", () => {
    const html = renderToStaticMarkup(
      createElement(TaskForm, {
        screen: addScreen,
        suggestion: {
          actionId: ACTION,
          rev: 1,
          title: "Check a learning stall in the Loops section",
          description: "To read the check: the learning stall the Loops section shows, which only the people who run this copy see.",
          stage: null,
          brandId: null,
          typedLinks: [],
          proposed: { kind: "runs_better", reason: "The weekly retro counts the organisations stuck." },
          measure: { kind: "runs_better", what: "errors", look: { days: 28 } },
          from: "from the weekly retro of 3 May",
          retro: { week: "2027-W18", intent: "fix", why: WHY },
        },
        cancelHref: "/admin/approvals#work_retro",
      }),
    );
    expect(html).toContain("New task from the weekly retro");
    expect(html).toContain("It becomes #131 when you add it.");
    expect(html).toContain("From the weekly retro of 3 May.</span> What the retro wrote is kept beside what you add.");
    expect(html).toContain("Why the retro suggests it");
    expect(html).toContain(WHY);
    expect(html).toContain("Everyone who sees Acme&#x27;s whole Work sees this task.");
    expect(html).toContain("The retro suggests Runs better. The weekly retro counts the organisations stuck.");
    expect(html).toContain('href="/admin/approvals#work_retro"');
    expect(html).not.toContain("Vizzy");
  });

  it("the measure picker marks the kind the retro suggests, and says so when another is picked", () => {
    const html = renderToStaticMarkup(
      createElement(MeasurePicker, {
        value: { kind: "done", first: blankPart(), then: null },
        onChange: () => {},
        suggestion: { kind: "runs_better", reason: "The weekly retro counts the organisations stuck." },
        suggestedBy: "retro",
        products: null,
        meanings: ["conversions"],
        operator: true,
        runsInApp: false,
        word: null,
        idPrefix: "t",
      }),
    );
    expect(html).toContain(">The retro suggests<");
    expect(html).toContain("You picked Done is the win over the retro&#x27;s Runs better.");
  });
});
