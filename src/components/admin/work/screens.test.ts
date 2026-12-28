import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AddScreen, LogScreen } from "@/lib/work/screens";
import type { WorkRow } from "@/lib/work/list";
import type { ImportPreview } from "@/lib/work/service";
import { blankMeasure, blankPart, typedLinkWords } from "@/lib/work/form";
import { changeWords, checkSaidLine, noLinksText, regionsFullText, WORK_COPY } from "@/lib/work/screenWords";
import { IMAGES_OFF_LINE } from "@/lib/work/words";
import { suggestMeasureKind } from "@/lib/work/measureKind";
import type { WorkLogRowOf } from "@/lib/work/types";
import { carryOffer } from "@/lib/work/day";
import { NO_LOG_AGENTS } from "@/lib/work/taskAgents";
import type { LogDraft } from "@/lib/work/logDrafts";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";

// Work's screens as they draw. Made-up Lumen Notes and Fernhill Plants.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { onEnter, typedKinds, TypedLinksEditor } = await import("./TaskFields");
const { checkButtons, checkNoticeOf } = await import("./CheckActions");
const { focusTarget } = await import("./useFocusSwap");
const { decisionView } = await import("./Decisions");
const { movedWords, decisionWords, WorkLog, CarriedNotice } = await import("./WorkLog");
const { historyLine, textEdits } = await import("./TaskPage");
const { TaskForm } = await import("./TaskForm");
const { MeasurePicker } = await import("./MeasurePicker");
const { WorkTable } = await import("./WorkTable");
const { PreviewView } = await import("./ImportDialog");

const REPO = { provider: "github" as const, fullPath: "Lumen-Example/notes-app" };
const T = "2026-11-24T16:25:00.000Z";
const SOURCE = { who: { kind: "person" as const, id: "uid_nina" }, tool: "work_page", session: null };
const decision = (over: Partial<WorkLogRowOf<"decision">["decision"]>, id = `wl_${"a".repeat(24)}`): WorkLogRowOf<"decision"> => ({
  id,
  organisationId: "org_ten_lumen",
  brandId: "ten_lumen",
  region: "us",
  day: "2026-11-24",
  at: T,
  source: SOURCE,
  kind: "decision",
  taskId: `wt_${"a".repeat(20)}`,
  decision: {
    question: "Invite by link or by email first?",
    options: [
      { id: "a", label: "By link" },
      { id: "b", label: "By email" },
    ],
    recommended: { option: "a", by: { kind: "vizzy" }, reason: "Fewer steps for the person sharing." },
    chosen: { option: "b", by: "uid_nina" },
    agreed: false,
    why: "Team admins asked to see who joins.",
    replaces: null,
    plan: null,
    ...over,
  },
});

describe("Connected to's kinds", () => {
  it("offer a pull request and a switch only with a connected repo, an idea and a plan to anyone", () => {
    expect(typedKinds({ repos: [REPO], operator: false, loopsRepo: null, links: [] })).toEqual(["pull_request", "switch", "idea", "plan"]);
    expect(typedKinds({ repos: [], operator: false, loopsRepo: null, links: [] })).toEqual(["idea", "plan"]);
  });

  it("offer a loop line only to an operator, beside a pull request from this copy's own repo", () => {
    const pr = [{ kind: "pull_request" as const, provider: "github" as const, repo: "Lumen-Example/Notes-App", number: 84 }];
    expect(typedKinds({ repos: [REPO], operator: true, loopsRepo: "lumen-example/notes-app", links: pr })).toContain("loop_line");
    expect(typedKinds({ repos: [REPO], operator: false, loopsRepo: "lumen-example/notes-app", links: pr })).not.toContain("loop_line");
    expect(typedKinds({ repos: [REPO], operator: true, loopsRepo: null, links: pr })).not.toContain("loop_line");
    expect(typedKinds({ repos: [REPO], operator: true, loopsRepo: "lumen-example/notes-app", links: [] })).not.toContain("loop_line");
  });
});

describe("the words for an idea while launches are called launches", () => {
  const ideaLink = { kind: "idea" as const, brandId: "ten_lumen", ideaId: "cmp_spaces" };
  const props = { links: [ideaLink], onChange: () => {}, repos: [], ideas: [{ value: "ten_lumen:cmp_other", label: "Team spaces" }], operator: false, loopsRepo: null, ideaName: () => undefined };

  it("say launch everywhere Work names one, never idea", () => {
    const off = renderToStaticMarkup(createElement(TypedLinksEditor, { ...props, ideaWords: false }));
    expect(off).toContain("Pick a launch");
    expect(off).toContain(">Launch<");
    expect(off).toContain("A launch");
    expect(off).toContain("Another launch this task touches.");
    expect(off).toContain("Exact links that agents can follow: a launch, or a plan page.");
    expect(off.replace(/<[^>]*>/g, " ")).not.toMatch(/\bideas?\b/i);
    expect(off).not.toMatch(/aria-label="Idea"/);
    const on = renderToStaticMarkup(createElement(TypedLinksEditor, { ...props, ideaWords: true }));
    expect(on).toContain("Pick an idea");
    expect(on).toContain("Another idea this task touches.");
  });

  it("say launch in history, links with nothing in them and the rule's reason", () => {
    expect(changeWords("ideaId", null, "cmp_spaces")).toBe("made it into a launch");
    expect(changeWords("ideaId", "cmp_spaces", null, { ideaWords: true })).toBe("unlinked its idea");
    expect(changeWords("ideaBrandId", null, "ten_lumen")).toBe("changed the launch's brand");
    expect(noLinksText(false, false)).toBe("No links yet. Add a launch, a plan, an AI chat or a page.");
    expect(noLinksText(true, true)).toBe("No links yet. Add a pull request, a switch, an idea, a plan, an AI chat or a page.");
    expect(typedLinkWords(ideaLink)).toEqual({ label: "A launch", where: "Launch" });
    expect(suggestMeasureKind({ title: "Plan the spring stall", typedLinks: [ideaLink] })?.reason).toBe("It serves a launch, so the win is a number that moves for it.");
  });
});

describe("a check's buttons", () => {
  it("are the four reads on a measure's check, and Mark checked and Look again on any other", () => {
    expect(checkButtons(true, null).map((b) => b.label)).toEqual(["Better", "Same", "Worse", "Too soon to tell"]);
    expect(checkButtons(false, null).map((b) => b.label)).toEqual(["Mark checked", "Look again tomorrow"]);
    expect(checkButtons(true, "too_soon")).toEqual([
      { key: "better", label: "Better", disabled: true },
      { key: "same", label: "Same", disabled: true },
      { key: "worse", label: "Worse", disabled: true },
      { key: "too_soon", label: "Saving…", disabled: true },
    ]);
  });
});

describe("a check's answer", () => {
  it("is kept where the page holds it, saying what Work set next, since the answered check leaves the page", () => {
    expect(checkNoticeOf("It asks again on 3 Dec at 08:00.")).toBe("It asks again on 3 Dec at 08:00.");
    expect(checkNoticeOf(null)).toBe("Checked.");
    // On Today, with the task it was about.
    expect(checkSaidLine(12, "It asks again on 3 Dec at 08:00.")).toBe("#12: It asks again on 3 Dec at 08:00.");
  });
});

describe("a button that opens its own form", () => {
  it("moves focus into the form when it opens, back to the button when it closes, and nowhere otherwise", () => {
    expect(focusTarget(false, true)).toBe("form");
    expect(focusTarget(true, false)).toBe("opener");
    expect(focusTarget(false, false)).toBeNull();
    expect(focusTarget(true, true)).toBeNull();
  });
});

describe("a region holding more tasks than Work reads", () => {
  it("is named on the list", () => {
    expect(regionsFullText(["United States"])).toBe("Work reads up to 5,000 tasks in each region, and United States holds more, so some are missing here. Delete done or dropped tasks you no longer need.");
  });
});

describe("decisions", () => {
  const o = { me: "uid_nina", names: { uid_sam: "Sam" }, timeZone: "Europe/London", today: "2026-11-25", typedLinks: [], replacedIds: new Set<string>() };

  it("show where a person overruled Vizzy's pick, with both reasons", () => {
    const v = decisionView(decision({}), o);
    expect(v).toMatchObject({ verdict: "Overruled Vizzy", tone: "amber", when: "24 Nov, 16:25", isPlan: false, replaced: false });
    expect(v.recommendation).toEqual({ text: "Vizzy recommended “By link”.", why: "Fewer steps for the person sharing.", vizzy: true });
    expect(v.choice).toMatchObject({ text: "You chose “By email”.", why: "Team admins asked to see who joins." });
    expect(decisionView(decision({ chosen: { option: "a", by: "uid_sam" }, agreed: true }), o)).toMatchObject({ verdict: "Agreed with Vizzy", choice: { text: "Sam chose “By link”." } });
  });

  it("show a plan approval with the plan and version it approves, and no recommendation", () => {
    const plan = decision({
      question: "Approve the plan",
      options: [
        { id: "a", label: "Approve" },
        { id: "b", label: "Change it" },
        { id: "c", label: "Not now" },
      ],
      recommended: null,
      chosen: { option: "a", by: "uid_nina" },
      agreed: null,
      why: null,
      plan: { url: "https://docs.example.com/plan", version: "2" },
    });
    const v = decisionView(plan, { ...o, typedLinks: [{ kind: "plan", url: "https://docs.example.com/plan", title: "Shared notebooks plan", version: "2" }] });
    expect(v).toMatchObject({ verdict: "Approved", tone: "green", plan: "Shared notebooks plan, version 2", isPlan: true });
    expect(v.recommendation?.text).toBe("No one recommends approving a plan. People keep this gate.");
    // One outside page saved as both steps: the build plan's approval takes the build plan's title.
    const both = (step: "plan" | "build", title: string) => ({ kind: "plan" as const, url: "https://docs.example.com/plan", title, version: "2", step, by: { kind: "coding_agent" as const, id: "wk_ninalaptopaaaaaaaaaa" }, at: "2026-11-26T09:00:00.000Z" });
    const pair = [both("plan", "Shared notebooks plan"), both("build", "Shared notebooks build plan")];
    expect(decisionView({ ...plan, decision: { ...plan.decision, plan: { url: "https://docs.example.com/plan", version: "2", step: "build" } } }, { ...o, typedLinks: pair }).plan).toBe("Shared notebooks build plan, version 2");
    expect(decisionView({ ...plan, decision: { ...plan.decision, plan: { url: "https://docs.example.com/plan", version: "2", step: "plan" } } }, { ...o, typedLinks: pair }).plan).toBe("Shared notebooks plan, version 2");
    // A version kept in Work is named by its id: the build plan's approval never takes the plan's title.
    const agent = { kind: "coding_agent" as const, id: "wk_ninalaptopaaaaaaaaaa" };
    const kept = (step: "plan" | "build", id: string, title: string) => ({ kind: "plan" as const, planId: id, title, version: "1", step, by: agent, at: "2026-11-26T09:00:00.000Z" });
    const links = [kept("plan", "wp_aaaaaaaaaaaaaaaaaaaa", "Export notes plan"), kept("build", "wp_bbbbbbbbbbbbbbbbbbbb", "Export notes build plan")];
    expect(decisionView({ ...plan, decision: { ...plan.decision, plan: { planId: "wp_bbbbbbbbbbbbbbbbbbbb", version: "1" } } }, { ...o, typedLinks: links }).plan).toBe("Export notes build plan, version 1");
    expect(decisionView({ ...plan, decision: { ...plan.decision, plan: { planId: "wp_cccccccccccccccccccc", version: "3" } } }, { ...o, typedLinks: links }).plan).toBe("A plan kept in Work, version 3");
    // An older version, read by id (K's Work slice): named by its own title, and it opens its plan page.
    const plans = { wp_cccccccccccccccccccc: { lines: 31, prior: null, title: "Export notes plan, version 1", href: "/admin/work/76/plans/plan?v=1" } };
    expect(decisionView({ ...plan, decision: { ...plan.decision, plan: { planId: "wp_cccccccccccccccccccc", version: "1" } } }, { ...o, typedLinks: links, plans })).toMatchObject({
      plan: "Export notes plan, version 1",
      planHref: "/admin/work/76/plans/plan?v=1",
    });
    expect(v.planHref).toBeNull();
  });

  it("mark a pick a later row changed, and the Log says each decision in a line", () => {
    const first = decision({});
    expect(decisionView(first, { ...o, replacedIds: new Set([first.id]) }).replaced).toBe(true);
    expect(decisionWords(first, { me: "uid_sam", names: { uid_nina: "Nina" } })).toBe("By email, by Nina. Vizzy's pick was By link.");
    expect(decisionWords(decision({ chosen: null, agreed: null }), o)).toBe("No pick yet.");
  });
});

describe("history and the Log's moves", () => {
  it("say who changed what, and where an imported task came from", () => {
    const origin = { kind: "import" as const, by: "uid_nina", importId: "wi_0123456789abcdef", row: 4, file: "Backlog.csv" };
    const o = { me: "uid_nina", names: {}, origin, brandName: () => undefined, timeZone: "Europe/London", today: "2026-11-25" };
    expect(historyLine({ at: "2026-11-02T17:31:00.000Z", field: "added", who: { kind: "person", id: "uid_nina" } }, o)).toEqual({ who: "You", what: "imported it from Backlog.csv", when: "2 Nov, 17:31", vizzy: false, agent: false });
    expect(historyLine({ at: "2026-11-25T09:50:00.000Z", field: "status", who: { kind: "person", id: "uid_sam" }, before: "todo", after: "in_progress" }, { ...o, names: { uid_sam: "Sam" } })).toMatchObject({ who: "Sam", what: "moved it from To do to In progress", when: "Today, 09:50" });
    // A measure, clipping or check set keeps no value on the recent list (too big), which isn't a clear (null).
    const at = "2026-11-25T10:00:00.000Z";
    const who = { kind: "person" as const, id: "uid_nina" };
    expect(historyLine({ at, field: "measure", who, before: null }, o).what).toBe("set how we'll know it worked");
    expect(historyLine({ at, field: "measure", who, after: null }, o).what).toBe("took off how we'll know it worked");
    expect(historyLine({ at, field: "clipping", who, before: null }, o).what).toBe("linked a clipping");
    expect(historyLine({ at, field: "clipping", who, after: null }, o).what).toBe("took off the clipping");
    expect(historyLine({ at, field: "check", who, before: null }, o).what).toBe("set the check");
    expect(historyLine({ at, field: "check", who, after: null }, o).what).toBe("cleared the check");
    const moved = {
      taskId: `wt_${"a".repeat(20)}`,
      at: T,
      rows: [
        { id: `wl_${"b".repeat(24)}`, organisationId: "org_ten_lumen", brandId: "ten_lumen", region: "us" as const, day: "2026-11-24", at: T, source: SOURCE, kind: "change" as const, taskId: `wt_${"a".repeat(20)}`, field: "status" as const, before: "todo", after: "done" },
        { id: `wl_${"c".repeat(24)}`, organisationId: "org_ten_lumen", brandId: "ten_lumen", region: "us" as const, day: "2026-11-24", at: T, source: { ...SOURCE, who: { kind: "person" as const, id: "uid_sam" } }, kind: "check" as const, taskId: `wt_${"a".repeat(20)}`, check: { action: "read" as const, kind: "date" as const, at: T, next: null, measureKind: "runs_better" as const, which: "first" as const, counted: null, read: "better" as const } },
      ],
    };
    expect(movedWords(moved, { me: "uid_nina", names: { uid_sam: "Sam" }, brandName: () => undefined })).toBe("You moved it from To do to Done; Sam read the check: Better.");
    // A coding agent's change names its app and whose key (K's Work slice), once its key is read.
    const KEY = "wk_ninalaptopaaaaaaaaaa";
    const agentWho = { kind: "coding_agent" as const, id: KEY };
    const keys = { [KEY]: { app: "claude_code" as const, userId: "uid_nina" } };
    expect(historyLine({ at, field: "typedLinks", who: agentWho }, { ...o, me: "uid_sam", names: { uid_nina: "Nina" }, keys })).toMatchObject({ who: "Claude Code, with Nina's key", agent: true, vizzy: false });
    expect(historyLine({ at, field: "typedLinks", who: agentWho }, o).who).toBe("A coding agent");
    // A task added from a coding agent's suggestion says so, not Vizzy's.
    const fromAgent = { kind: "suggestion" as const, agent: "coding_agent" as const, keyId: KEY, agentActionId: `aa_${"2".repeat(40)}` as const, evidence: [], by: "uid_nina" };
    expect(historyLine({ at, field: "added", who }, { ...o, origin: fromAgent }).what).toBe("added it from a coding agent's suggestion");
    const agentMoved = { ...moved, rows: [{ ...moved.rows[0]!, source: { ...SOURCE, who: agentWho } }] };
    expect(movedWords(agentMoved, { me: "uid_nina", names: {}, brandName: () => undefined, keys })).toBe("Claude Code, with your key moved it from To do to Done.");
  });

  it("leave out the idea's brand, which changes with the idea, as History does, and say you in lower case after the first line", () => {
    const taskId = `wt_${"a".repeat(20)}`;
    const row = (n: string, field: "added" | "ideaBrandId" | "ideaId", after: unknown) => ({
      id: `wl_${n.repeat(24)}`,
      organisationId: "org_ten_lumen",
      brandId: "ten_lumen",
      region: "us" as const,
      day: "2026-11-24",
      at: T,
      source: SOURCE,
      kind: "change" as const,
      taskId,
      field,
      before: null,
      after,
    });
    const moved = { taskId, at: T, rows: [row("d", "added", { ref: 12, title: "Partner programme", status: "todo" }), row("e", "ideaBrandId", "ten_lumen"), row("f", "ideaId", "camp_partners")] };
    expect(movedWords(moved, { me: "uid_nina", names: {}, brandName: () => "Lumen Notes", ideaWords: true })).toBe("You added it; you made it into an idea.");
  });
});

describe("Edit's Save on the task page", () => {
  it("sends only what the person changed since Edit opened, so a teammate's change read in since is never sent back over", () => {
    const seed = { title: "Register for VAT", description: "", notes: "" };
    expect(textEdits(seed, { ...seed, notes: "Call the accountant first" })).toEqual({ notes: "Call the accountant first" });
    expect(textEdits(seed, { ...seed, title: " Register for VAT in Ireland " })).toEqual({ title: "Register for VAT in Ireland" });
    expect(textEdits(seed, { ...seed, title: "Register for VAT " })).toEqual({});
  });
});

describe("Enter in a box of Connected to, Other links or Blocked by", () => {
  it("runs that box's own add, never the add page's Add task, and leaves other keys and a word being composed alone", () => {
    let adds = 0;
    let stopped = 0;
    const key = (k: string, isComposing = false) => ({ key: k, preventDefault: () => void (stopped += 1), nativeEvent: { isComposing } });
    const press = onEnter(() => void (adds += 1));
    press(key("Enter"));
    press(key("a"));
    press(key("Enter", true));
    expect([adds, stopped]).toEqual([1, 1]);
  });
});

const screen: Pick<AddScreen, "nextRef" | "defaultBrandId" | "options" | "multiBrand" | "oneBrand" | "sessionBrand" | "ideaWords"> = {
  nextRef: 81,
  ideaWords: true,
  defaultBrandId: "ten_lumen",
  multiBrand: true,
  oneBrand: false,
  sessionBrand: { id: "ten_lumen", name: "Lumen Notes" },
  options: {
    brands: [
      { id: "ten_lumen", name: "Lumen Notes", region: "us", timeZone: "Europe/London", today: "2026-11-25", repos: [REPO], products: [{ id: "pc_lumen", name: "Lumen app", events: [{ name: "note_from_template", label: "Notes made from a template" }] }], word: "Sign ups" },
      { id: "ten_lumen-eu", name: "Lumen Europe", region: "eu", timeZone: "Europe/Berlin", today: "2026-11-25", repos: [], products: [], word: null },
    ],
    wholeBusiness: true,
    ideas: [],
    openTasks: [{ ref: 75, title: "Credits and pricing page", status: "in_progress" }],
    meanings: ["conversions", "openRate"],
    operator: false,
    loopsRepo: null,
    counting: null,
  },
};

describe("the add page's form", () => {
  it("starts with the next ref, the session brand, Connected to with a repo, and the rule's kind for a brand's task", () => {
    const html = renderToStaticMarkup(createElement(TaskForm, { screen }));
    expect(html).toContain("It becomes #81 when you add it.");
    expect(html).toContain("Pull request");
    expect(html).toContain("Whole business");
    expect(html).toContain("Everyone on Lumen Notes sees it.");
    expect(html).toContain("Suggested: Moves a number. It is for the brand, so the win is a number that moves for the brand.");
    expect(html).toContain("No measure. Pick a kind of win, or leave it for later.");
    expect(html).toContain("When another task is done");
    expect(html).not.toContain("From Vizzy");
    expect(html).toContain("Up to 4,000 characters. Put a command in `backticks` to show it as code.");
  });

  it("suggests the kind the team keeps setting for the brand the task starts with, and not another brand's", () => {
    const kindHabits = { ten_lumen: { brand: { picked: "used", times: 4, of: 5 } }, "ten_lumen-eu": {} } as const;
    const drawn = (defaultBrandId: string) => renderToStaticMarkup(createElement(TaskForm, { screen: { ...screen, kindHabits, defaultBrandId } }));
    expect(drawn("ten_lumen")).toContain("Suggested: Used. Your team picked it for 4 of the last 5 tasks like this.");
    expect(drawn("ten_lumen-eu")).toContain("Suggested: Moves a number. It is for the brand, so the win is a number that moves for the brand.");
  });

  it("suggests for a whole business task the kind the team of the brand the person works in keeps setting", () => {
    const kindHabits = { ten_lumen: { runs: { picked: "done", times: 4, of: 5 } }, "ten_lumen-eu": { runs: { picked: "used", times: 5, of: 5 } } } as const;
    const suggestion = { actionId: `aa_${"2".repeat(40)}` as const, rev: 1, title: "Find the errors in the nightly export", description: "", stage: null, brandId: null, typedLinks: [], proposed: null, measure: null, from: "from today's log" };
    const drawn = (sessionBrand: { id: string; name: string }) => renderToStaticMarkup(createElement(TaskForm, { screen: { ...screen, kindHabits, sessionBrand }, suggestion }));
    expect(drawn({ id: "ten_lumen", name: "Lumen Notes" })).toContain("Suggested: Done is the win. Your team picked it for 4 of the last 5 tasks like this.");
    expect(drawn({ id: "ten_lumen-eu", name: "Lumen Europe" })).toContain("Suggested: Used. Your team picked it for 5 of the last 5 tasks like this.");
  });

  it("says nothing about code in the description for a brand with no repo", () => {
    const html = renderToStaticMarkup(createElement(TaskForm, { screen: { ...screen, defaultBrandId: "ten_lumen-eu" } }));
    expect(html).toContain("Up to 4,000 characters.");
    expect(html).not.toContain("backticks");
  });

  it("opened from a Vizzy suggestion, says so and marks Vizzy's kind", () => {
    const html = renderToStaticMarkup(
      createElement(TaskForm, {
        screen,
        suggestion: {
          actionId: `aa_${"1".repeat(40)}`,
          rev: 1,
          title: "Check the team plan test accounts",
          description: "",
          stage: "build",
          brandId: "ten_lumen",
          typedLinks: [],
          proposed: { kind: "runs_better", reason: "It checks a nightly run." },
          measure: { kind: "runs_better", what: "errors", look: { days: 7 } },
          from: "from today's log",
        },
        cancelHref: "/admin/approvals#work_suggestion",
      }),
    );
    expect(html).toContain("New task from Vizzy");
    expect(html).toContain("From Vizzy&#x27;s suggestion in Review.");
    expect(html).toContain("Vizzy wrote it from today&#x27;s log. What Vizzy wrote is kept beside what you add.");
    expect(html).toContain("Vizzy suggests Runs better. It checks a nightly run.");
    expect(html).toContain('href="/admin/approvals#work_suggestion"');
    // Vizzy's measure fills the picker: Runs better, errors, 7 days after it's done.
    expect(html).toMatch(/<option value="errors" selected="">/);
    expect(html).toMatch(/value="7"/);
  });
});

describe("the measure picker", () => {
  const base = { onChange: () => {}, meanings: ["conversions" as const], operator: false, runsInApp: true, word: "Orders", idPrefix: "t" };

  it("marks the suggested kind with its reason, and the brand's connected product's events", () => {
    const html = renderToStaticMarkup(createElement(MeasurePicker, { ...base, value: { kind: "used", first: blankPart(), then: null }, suggestion: { kind: "used", reason: "It names a switch." }, products: screen.options.brands[0]!.products }));
    expect(html).toContain("Suggested: Used. It names a switch.");
    expect(html).toContain(">Suggested<");
    expect(html).toContain("Notes made from a template");
    expect(html).toContain("Another event from Lumen app");
    expect(html).toContain("Add a then (optional)");
    expect(html).not.toContain("An AI purpose");
  });

  it("says a product event needs the task's brand, offers operators this copy's own counts, and keeps both kinds", () => {
    const html = renderToStaticMarkup(createElement(MeasurePicker, { ...base, operator: true, value: { kind: "runs_better", first: blankPart({ kind: "runs_better" }), then: null }, suggestion: { kind: "moves", reason: "It is for the brand." }, products: null }));
    expect(html).toContain("You picked Runs better over the suggested Moves a number. Both are kept, so the suggestion can learn.");
    const used = renderToStaticMarkup(createElement(MeasurePicker, { ...base, operator: true, value: { kind: "used", first: blankPart(), then: null }, suggestion: null, products: null }));
    expect(used).toContain("A product event is counted for one brand");
    expect(used).toContain("An AI purpose of this copy");
    expect(renderToStaticMarkup(createElement(MeasurePicker, { ...base, value: blankMeasure(), suggestion: null, products: null }))).toContain("No measure. Pick a kind of win, or leave it for later.");
  });

  it("tells an operator Work counts their purpose, type or loop kind from the learning loops while they are on", () => {
    const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
    const on = { loops: true, images: false, meter: true };
    const pick = (part: Partial<ReturnType<typeof blankPart>>, counting: typeof on | null) =>
      renderToStaticMarkup(createElement(MeasurePicker, { ...base, operator: true, counting, value: { kind: "used", first: blankPart(part), then: null }, suggestion: null, products: screen.options.brands[0]!.products }));
    expect(pick({ counts: "loopKind", loopKind: "next_up" }, on)).toContain(escapeHtml(WORK_COPY.loopsCountHint));
    expect(pick({ counts: "loopKind", loopKind: "next_up" }, on)).not.toContain(escapeHtml(WORK_COPY.usedNoneHint));
    expect(pick({ counts: "type", type: "work_task" }, on)).toContain(escapeHtml(WORK_COPY.loopsCountHint));
    expect(pick({ counts: "purpose", purpose: "content_angle" }, on)).toContain(escapeHtml(WORK_COPY.loopsCountHint));
    expect(pick({ counts: "purpose", purpose: "content_angle" }, { ...on, meter: false })).toContain(escapeHtml(WORK_COPY.meterOffHint));
    // An image kind isn't counted while image learning is off on this copy.
    expect(pick({ counts: "loopKind", loopKind: "post_image" }, on)).toContain(escapeHtml(IMAGES_OFF_LINE));
    expect(pick({ counts: "loopKind", loopKind: "post_image" }, { ...on, images: true })).toContain(escapeHtml(WORK_COPY.loopsCountHint));
    // Nothing to count, or the loops off: the hint is as it was.
    expect(pick({ counts: "none" }, on)).toContain(escapeHtml(WORK_COPY.usedNoneHint));
    expect(pick({ counts: "loopKind", loopKind: "next_up" }, { ...on, loops: false })).toContain(escapeHtml(WORK_COPY.usedNoneHint));
  });
});

describe("the list", () => {
  const row: WorkRow = {
    id: "wt_a",
    ref: 77,
    href: "/admin/work/77",
    title: "List on G2",
    status: "todo",
    statusLabel: "To do",
    tone: "neutral",
    closed: false,
    mustHave: true,
    fromVizzy: true,
    prs: ["#84"],
    stage: { n: 5, label: "Market" },
    brand: null,
    madeIdea: false,
    ideas: [],
    waitingOn: { ref: 75, title: "Credits and pricing page" },
    check: { label: "Due today", due: true, measure: false, forecast: false },
    win: "Used, then Moves a number",
  };

  it("draws a row with its chips, what it waits for and its check, and the Brand column only for more than one brand", () => {
    const multi = renderToStaticMarkup(createElement(WorkTable, { rows: [row], multiBrand: true, ideaWords: false }));
    for (const s of ["#77", "List on G2", "Must have", "From Vizzy", "#84", "Market", "Whole business", "Waiting on #75", "Due today", "Used, then Moves a number", ">Brand<", ">Launch<"]) expect(multi, s).toContain(s);
    const one = renderToStaticMarkup(createElement(WorkTable, { rows: [row], multiBrand: false, ideaWords: true }));
    expect(one).not.toContain(">Brand<");
    expect(one).toContain(">Idea<");
  });
});

describe("the import preview", () => {
  const preview: ImportPreview = {
    columns: [
      { head: "MVP", field: "mustHave" },
      { head: "Ref", field: "ref" },
      { head: "Backlog item", field: "title" },
      { head: "Status", field: "status" },
    ],
    rows: [
      { row: 2, title: "Van insurance", ref: 9, mustHave: true, description: "", notes: "Two quotes so far", status: "todo", unknownStatus: null, stage: null, brand: null, check: null, links: [], statusLabel: "To do" },
      { row: 3, title: "Workshops in store", ref: 18, mustHave: false, description: "", notes: "", status: "todo", unknownStatus: "Idea", stage: null, brand: null, check: null, links: [], statusLabel: "To do" },
    ],
    total: 2,
    refused: [{ row: 4, problem: "ref_taken", message: "Its ref is taken already." }],
    unknownStatuses: ["Idea"],
    unknownText: "1 status isn't one of Work's, so Idea comes in as To do.",
    nextRef: 19,
    refHint: "Your refs are kept. New tasks start at #19.",
  };

  it("shows each column's field, the rows, the statuses Work doesn't know, what it would refuse and what the sheet lacks", () => {
    const html = renderToStaticMarkup(createElement(PreviewView, { preview, missing: ["Stage", "Brand", "Check"], onPick: () => {}, busy: false }));
    expect(html).toContain("Field for the column Backlog item");
    expect(html).toContain("Van insurance");
    expect(html).toContain("#9");
    expect(html).toContain("Idea?");
    expect(html).toContain("1 status isn&#x27;t one of Work&#x27;s, so Idea comes in as To do.");
    expect(html).toContain("Row 4: Its ref is taken already.");
    expect(html).toContain("Your sheet has no Stage, Brand or Check, so you set those on each task after.");
    expect(html).toContain("All 2 rows.");
  });
});

describe("the Log's Today before anyone has logged", () => {
  // Fernhill Plants [made up]: three workstreams still open from Tuesday, nothing logged on Wednesday yet.
  const entry = (workstream: string, state: "doing" | "waiting", at: string, n: number): WorkLogRowOf<"entry"> => ({
    id: `wl_${String(n).repeat(24)}`,
    organisationId: "org_ten_fernhill",
    brandId: "ten_fernhill",
    region: "eu",
    day: at.slice(0, 10),
    at,
    source: { who: { kind: "person", id: "uid_rosa" }, tool: "work_log", session: null },
    kind: "entry",
    taskId: null,
    workstream,
    state,
    note: "",
    links: [],
  });
  const open = [entry("Christmas gift guide", "doing", "2026-11-24T16:30:00.000Z", 1), entry("Plant health certificate", "waiting", "2026-11-24T10:05:00.000Z", 2), entry("Workshop dates", "doing", "2026-11-24T14:45:00.000Z", 3)];
  const inFlight = open.map((e) => ({ id: e.id, workstream: e.workstream, brandId: e.brandId, state: e.state as "doing" | "waiting", note: e.note, links: [], by: e.source.who, at: e.at, taskId: null, since: "2026-11-24", dayN: 2, longer: false, sessionId: null }));
  const screenOf = (over: Partial<LogScreen["day"]>): LogScreen => ({
    name: "Fernhill Plants",
    view: "organisation",
    owner: false,
    oneBrand: true,
    multiBrand: false,
    member: true,
    sessionBrand: { id: "ten_fernhill", name: "Fernhill Plants" },
    canImport: false,
    canDelete: false,
    workVizzy: false,
    ideaWords: false,
    workDelivery: false,
    me: "uid_priya",
    day: { day: "2026-11-25", entries: [], inFlight, moved: [], decisions: [], rail: [], today: true, timeZone: "Europe/London", tasks: {}, planTitles: {}, regionsDown: [], capped: false, carry: 3, drafts: null, draftsAtLeast: false, ...over },
    openCount: 0,
    checks: [],
    names: { uid_rosa: "Rosa" },
    brandNames: { ten_fernhill: "Fernhill Plants" },
    openTasks: [],
    logBrands: [{ id: "ten_fernhill", name: "Fernhill Plants" }],
    wholeBusiness: false,
    draft: null,
    agents: NO_LOG_AGENTS,
  });
  const NOTHING = "Nothing logged today yet. Type what you&#x27;re on, or carry over what was still open yesterday.";

  it("says Nothing logged yet and offers Carry over with the count it will log, beside the log box and what is in flight", () => {
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({}) }));
    expect(html).toContain(NOTHING);
    expect(html).toContain(">Carry over 3 open from yesterday<");
    expect(html).toContain("Log what you&#x27;re working on");
    // In flight is worked out from the rows, so what is still going stays in view.
    for (const w of ["Christmas gift guide", "Plant health certificate", "Workshop dates"]) expect(html).toContain(w);
  });

  it("shows the step the newest entry took beside its note, or alone when it has none (WORK_SHIP_PATH_ENABLED)", () => {
    const html = renderToStaticMarkup(
      createElement(WorkLog, {
        screen: screenOf({
          inFlight: [
            { ...inFlight[0]!, note: "Shop page live", ship: { step: "deployed", where: "production", by: "person" } },
            { ...inFlight[1]!, ship: { step: "published", where: "npm" } },
            inFlight[2]!,
          ],
        }),
      }),
    );
    expect(html).toContain("Shop page live");
    expect(html).toContain(">Deployed to production, by a person<");
    expect(html).toContain(">Published to npm<");
    const plain = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({}) }));
    expect(plain).not.toMatch(/Deployed|Published/);
  });

  it("offers nothing once anyone has logged today, when nothing is open, or on a past day, which stays read only", () => {
    const logged = screenOf({ entries: [entry("Window display", "doing", "2026-11-25T09:00:00.000Z", 4)], carry: 3 });
    expect(carryOffer(logged.day)).toBe(0);
    expect(renderToStaticMarkup(createElement(WorkLog, { screen: logged }))).not.toContain("Carry over");
    const none = screenOf({ inFlight: [], carry: 0 });
    expect(carryOffer(none.day)).toBe(0);
    expect(renderToStaticMarkup(createElement(WorkLog, { screen: none }))).toContain("Nothing in flight. Type what you&#x27;re on, one line per workstream.");
    const past = screenOf({ day: "2026-11-24", today: false, carry: 0 });
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: past }));
    expect(html).not.toContain("Carry over");
    expect(html).not.toContain(NOTHING);
    expect(html).not.toContain("Log what you&#x27;re working on");
    expect(html).toContain("Read only. Newest first.");
    // Even a day that says it could carry: only Today offers it.
    expect(carryOffer({ ...past.day, carry: 3 })).toBe(0);
  });

  it("shows a coding session's live line beside its workstream, and the sessions not linked to a task yet (K's Work slice)", () => {
    const SESSION = "ws_aaaaaaaaaaaaaaaaaaaa";
    const KEY = "wk_ninalaptopaaaaaaaaaa";
    const session = { ...inFlight[0]!, workstream: "#42 Order cut-off time on the website", by: { kind: "coding_agent" as const, id: KEY }, sessionId: SESSION };
    const screen = {
      ...screenOf({ inFlight: [session, ...inFlight.slice(1)], carry: 0 }),
      agents: {
        ...NO_LOG_AGENTS,
        buildsSoftware: true,
        keys: { [KEY]: { app: "claude_code" as const, userId: "uid_rosa" } },
        sessions: { [SESSION]: { line: "Claude Code, with Rosa's key Studio Mac · feat/work-42-order-cutoff · PR 18 · last active 12 minutes ago", summary: "The cut-off reads the shop's own time zone.", href: `/admin/work/sessions/${SESSION}` } },
        notLinked: {
          title: "Not linked to a task yet",
          rows: [
            { id: "ws_bbbbbbbbbbbbbbbbbbbb", name: "Claude Code, with your key Laptop", who: "Claude Code, with your key Laptop", line: "main · last active 3 minutes ago", link: "Link to a task", close: "Close", can: { link: true, close: true } },
            { id: "ws_cccccccccccccccccccc", name: "Self-learning pattern for the shop", who: "Claude Code, with your key Laptop", line: "Claude Code, with your key Laptop · dev · last active just now", link: "Link to a task", close: "Close", can: { link: true, close: true } },
          ],
        },
      },
    };
    const html = renderToStaticMarkup(createElement(WorkLog, { screen }));
    expect(html).toContain("Claude Code, with Rosa&#x27;s key");
    expect(html).toContain("feat/work-42-order-cutoff · PR 18");
    expect(html).toContain("The cut-off reads the shop&#x27;s own time zone.");
    expect(html).toContain(`href="/admin/work/sessions/${SESSION}"`);
    expect(html).toContain("Coding sessions show here by themselves");
    expect(html).toContain(">Not linked to a task yet <");
    // A session named after its chat: the name in bold, who ran it first on the line under it.
    expect(html).toContain('<span class="font-medium">Self-learning pattern for the shop</span><span class="text-xs text-neutral-500">Claude Code, with your key Laptop · dev · last active just now</span>');
    expect(html).toContain('<span class="font-medium">Claude Code, with your key Laptop</span><span class="text-xs text-neutral-500">main · last active 3 minutes ago</span>');
    expect(html).toContain(">Link it<");
    expect(html).toContain(">Close<");
    // Still one row a workstream: three in flight, as before.
    expect(html).toContain('<b class="text-neutral-800 dark:text-neutral-200">3</b> in flight');
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    // A business that doesn't build software sees Today as before.
    expect(renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({}) }))).not.toContain("Coding sessions");
  });

  it("links a decision on a plan version kept in Work to its plan page, and reads an unread one as text", () => {
    const PLAN = `wp_${"d".repeat(20)}`;
    const TASK = `wt_${"a".repeat(20)}`;
    const decided: WorkLogRowOf<"decision"> = {
      ...entry("x", "doing", "2026-11-25T10:00:00.000Z", 7),
      kind: "decision",
      taskId: TASK,
      decision: { question: "Approve the plan", options: [{ id: "a", label: "Approve" }, { id: "b", label: "Change it" }, { id: "c", label: "Not now" }], recommended: null, chosen: { option: "a", by: "uid_rosa" }, agreed: null, why: null, replaces: null, plan: { planId: PLAN, version: "2" } },
    } as never;
    const base = screenOf({ decisions: [decided], tasks: { [TASK]: { ref: 42, title: "Order cut-off time", status: "in_progress", brandId: "ten_fernhill" } } });
    const linked = renderToStaticMarkup(createElement(WorkLog, { screen: { ...base, agents: { ...NO_LOG_AGENTS, planPages: { [`plan:${PLAN}`]: { title: "Cut-off plan", href: "/admin/work/42/plans/plan?v=2" } } } } }));
    expect(linked).toContain('href="/admin/work/42/plans/plan?v=2"');
    expect(linked).toContain("Cut-off plan, version 2");
    const unread = renderToStaticMarkup(createElement(WorkLog, { screen: base }));
    expect(unread).toContain("A plan kept in Work, version 2");
    expect(unread).not.toContain("plans/plan");
  });

  it("says what the tap carried on a line that takes focus, since the button leaves when the page reads itself again", () => {
    const html = renderToStaticMarkup(createElement(CarriedNotice, { n: 3 }));
    expect(html).toContain('role="status"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain(">Carried over 3 workstreams from yesterday.<");
    expect(renderToStaticMarkup(createElement(CarriedNotice, { n: 1 }))).toContain(">Carried over 1 workstream from yesterday.<");
    expect(renderToStaticMarkup(createElement(CarriedNotice, { n: 0 }))).toContain(">Someone else carried these over first, so nothing more was logged.<");
  });
});

describe("the Log's Drafts from Vizzy (ADR-0031)", () => {
  // Fernhill Plants [made up]: Priya an admin, Sam a member, one brand.
  const BLANK = { keptAs: null, decidedBy: null, decidedAt: null, edited: null, kept: null, dismissed: null, why: null, reviewId: null, task: null, open: null, later: null };
  const row = (over: Partial<LogDraft> & Pick<LogDraft, "id" | "kind" | "outcome" | "made">): LogDraft => ({
    ...BLANK,
    brandId: "ten_fernhill",
    agent: "vizzy",
    label: null,
    requestedBy: { type: "member", id: "uid_sam" },
    ...over,
  });
  const waiting = row({
    id: "aa_spring",
    kind: "lifecycle_journey",
    outcome: "waiting",
    made: "2026-11-25T10:42:00.000Z",
    label: "Spring repotting",
    reviewId: REVIEW_IDS.lifecycleJourney("lcj_spring"),
    open: { to: "review", href: reviewRowHref(REVIEW_IDS.lifecycleJourney("lcj_spring")) },
  });
  const dismissed = row({ id: "aa_style", kind: "email_style", outcome: "dismissed", made: "2026-11-25T08:30:00.000Z", requestedBy: { type: "member", id: "uid_priya" }, decidedBy: { type: "member", id: "uid_priya" }, decidedAt: "2026-11-25T09:00:00.000Z" });
  const added = row({
    id: "aa_task",
    kind: "work_task",
    outcome: "kept",
    keptAs: "added",
    made: "2026-11-25T09:55:00.000Z",
    label: "Check the test accounts",
    edited: true,
    decidedBy: { type: "member", id: "uid_priya" },
    decidedAt: "2026-11-25T10:00:00.000Z",
    task: { ref: 82, title: "Check both test accounts" },
    open: { to: "task", href: "/admin/work/82" },
  });
  const screenOf = (over: Partial<LogScreen["day"]>): LogScreen => ({
    name: "Fernhill Plants",
    view: "organisation",
    owner: false,
    oneBrand: true,
    multiBrand: false,
    member: false,
    sessionBrand: { id: "ten_fernhill", name: "Fernhill Plants" },
    canImport: true,
    canDelete: true,
    workVizzy: true,
    ideaWords: false,
    workDelivery: false,
    me: "uid_priya",
    day: { day: "2026-11-25", entries: [], inFlight: [], moved: [], decisions: [], rail: [], today: true, timeZone: "Europe/London", tasks: {}, planTitles: {}, regionsDown: [], capped: false, carry: 0, drafts: null, draftsAtLeast: false, ...over },
    openCount: 0,
    checks: [],
    names: { uid_sam: "Sam", uid_priya: "Priya" },
    brandNames: { ten_fernhill: "Fernhill Plants" },
    openTasks: [],
    logBrands: [{ id: "ten_fernhill", name: "Fernhill Plants" }],
    wholeBusiness: false,
    draft: null,
    // What K's Work slice adds to the Log, as it reads with no coding agents: Fernhill Plants builds no software.
    agents: NO_LOG_AGENTS,
  });

  it("draws nothing of drafts while the agent record is off", () => {
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({}) }));
    expect(html).not.toContain(WORK_COPY.draftsTitle);
    expect(html).not.toContain("from Vizzy");
  });

  it("counts the drafts in the day's line and lists each after Decisions made, linking back to the one list", () => {
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({ drafts: [waiting, added, dismissed] }) }));
    expect(html).toContain("<b class=\"text-neutral-800 dark:text-neutral-200\">3</b> drafts from Vizzy");
    expect(html.indexOf(WORK_COPY.draftsTitle)).toBeGreaterThan(html.indexOf("Decisions made"));
    expect(html).toContain(WORK_COPY.draftsHint);
    // Waiting: the label, the kind word, who asked, and its row in Review.
    expect(html).toContain("“Spring repotting”");
    expect(html).toContain("· Journey");
    expect(html).toContain(">Waiting<");
    expect(html).toContain("Vizzy, in Sam&#x27;s chat");
    expect(html).toContain(`href="${reviewRowHref(REVIEW_IDS.lifecycleJourney("lcj_spring"))}"`);
    expect(html).toContain(`>${WORK_COPY.openInReview}<`);
    // Added: the task it became, linked, and who added it after edits.
    expect(html).toContain(">Added<");
    expect(html).toContain("Added by you after edits");
    expect(html).toContain('href="/admin/work/82"');
    expect(html).toContain(">#82 Check both test accounts</a>");
    // Dismissed: no label left, so the kind word only.
    expect(html).toContain('<span class="font-medium">Email style</span>');
    expect(html).toContain("Dismissed by you");
    // Each row has its anchor, for the task page's link back.
    expect(html).toContain('id="draft-aa_task"');
  });

  it("opens a waiting draft Review doesn't list on its own page, and draws the muted chips dark enough to read", () => {
    const live = row({ id: "aa_live", kind: "lifecycle_journey", outcome: "waiting", made: "2026-11-25T11:00:00.000Z", label: "Welcome", open: { to: "page", href: "/admin/lifecycle/lcj_live" } });
    const gone = row({ id: "aa_gone", kind: "brand_note", outcome: "stale", made: "2026-11-25T07:00:00.000Z" });
    const html = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({ drafts: [live, gone] }) }));
    const liveRow = html.slice(html.indexOf('id="draft-aa_live"'), html.indexOf('id="draft-aa_gone"'));
    expect(liveRow).toContain(`<a href="/admin/lifecycle/lcj_live" class="underline underline-offset-4 hover:text-neutral-800 dark:hover:text-neutral-200">${WORK_COPY.openDraft}</a>`);
    expect(liveRow).not.toContain(WORK_COPY.openInReview);
    // Gone, saved again later and nobody decided: 11px text needs 4.5:1, so neutral 600 on 100, and 400 on 900 in dark mode.
    expect(html).toContain('bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">Gone<');
  });

  it("says nothing was drafted, on Today and on a past day, and that a past day reads as it stands now", () => {
    expect(renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({ drafts: [] }) }))).toContain(WORK_COPY.noDraftsToday);
    const past = renderToStaticMarkup(createElement(WorkLog, { screen: screenOf({ day: "2026-11-24", today: false, drafts: [], draftsAtLeast: true }) }));
    expect(past).toContain(WORK_COPY.noDraftsPast);
    expect(past).toContain(WORK_COPY.draftsPastHint);
    expect(past).toContain(WORK_COPY.draftsAtLeast);
  });
});
