import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildGate, GATE_STATES, nextWords, planLinkStates, versionWords, type Gate, type GateInput, type GateState } from "./buildGate";
import { askBeforePush } from "./rules/words";
import { NINA, ORG } from "./testing/fixtures";
import { PLAN_APPROVAL_OPTIONS, PLAN_APPROVAL_QUESTION, type PlanLink, type TypedLink, type WorkLogRowOf } from "./types";

// The build gate (K's Work slice, decision 11): every state of plan section 6, from made up links
// and decision rows. Pure.

const AGENT = { kind: "coding_agent" as const, id: "wk_ninalaptopaaaaaaaaaa" };
const TASK = "wt_aaaaaaaaaaaaaaaaaaab";
const kept = (step: "plan" | "build", n: number, at: string, asked?: string): PlanLink => ({
  kind: "plan",
  planId: `wp_${step}${"abcdefghijklmnopqrst"[n]}${"a".repeat(20)}`.slice(0, 23),
  title: step === "plan" ? "Export notes plan" : "Export notes build plan",
  version: String(n),
  step,
  by: AGENT,
  at,
  ...(asked ? { asked: { at: asked, by: AGENT } } : {}),
});
let rowN = 0;
function decided(link: PlanLink, option: "a" | "b" | "c", at: string, why: string | null = null): WorkLogRowOf<"decision"> {
  rowN += 1;
  return {
    id: `wl_${rowN.toString(16).padStart(24, "0")}`,
    organisationId: ORG,
    brandId: "ten_lumen",
    region: "us",
    day: at.slice(0, 10),
    at,
    source: {
      who: { kind: "person", id: NINA },
      tool: "work_page",
      session: null,
    },
    kind: "decision",
    taskId: TASK,
    decision: {
      question: PLAN_APPROVAL_QUESTION,
      options: PLAN_APPROVAL_OPTIONS.map((o) => ({ id: o.id, label: o.label })),
      recommended: null,
      chosen: { option, by: NINA },
      agreed: null,
      why,
      replaces: null,
      plan: link.planId
        ? { planId: link.planId, version: link.version! }
        : {
            url: link.url!,
            ...(link.version ? { version: link.version } : {}),
            ...(link.step ? { step: link.step } : {}),
          },
    },
  };
}

const PLAN1 = kept("plan", 1, "2026-11-26T09:58:00.000Z", "2026-11-26T10:00:00.000Z");
const PLAN2 = kept("plan", 2, "2026-11-26T10:20:00.000Z", "2026-11-26T10:21:00.000Z");
const BUILD1 = kept("build", 1, "2026-11-26T11:00:00.000Z", "2026-11-26T11:01:00.000Z");
const PR: TypedLink = {
  kind: "pull_request",
  provider: "github",
  repo: "lumen-example/notes",
  number: 251,
};
const APPROVE_PLAN2 = decided(PLAN2, "a", "2026-11-26T10:42:00.000Z");
const APPROVE_BUILD1 = decided(BUILD1, "a", "2026-11-26T11:30:00.000Z");

const gate = (over: Partial<GateInput>): Gate =>
  buildGate({
    status: "in_progress",
    agentCanBuild: false,
    repo: true,
    links: [],
    decisions: [],
    ...over,
  });
const words = (g: Gate) =>
  nextWords(g, {
    name: (id) => (id === NINA ? "Nina" : "A former team member"),
    timeZone: "Europe/Berlin",
  });

describe("the build gate", () => {
  const cases: Array<[GateState, Partial<GateInput>, string]> = [
    ["plan", {}, "Write a plan, save it with save_plan (step plan), then ask_plan_approval."],
    ["ask_plan", { links: [{ ...PLAN1, asked: undefined }] }, "Plan v1 is saved but not asked. Call ask_plan_approval."],
    ["wait_plan", { links: [PLAN2] }, "Plan v2 waits for a person's OK, asked 26 Nov. Stop and tell them. Don't check again in a loop."],
    [
      "change_plan",
      {
        links: [PLAN1],
        decisions: [decided(PLAN1, "b", "2026-11-26T10:10:00.000Z", "Keep each export under 5 MB, and leave out images for now.")],
      },
      "Nina chose Change it on plan v1: “Keep each export under 5 MB, and leave out images for now.” Save a new version and ask again.",
    ],
    [
      "stop",
      {
        links: [PLAN2],
        decisions: [decided(PLAN2, "c", "2026-11-26T10:42:00.000Z")],
      },
      "Nina chose Not now on plan v2. Stop: don't build or replan unless a person asks.",
    ],
    ["no_repo", { repo: false, links: [PLAN2], decisions: [APPROVE_PLAN2] }, "No agent builds this task: it has no connected repo. You can plan it, log and draft decisions."],
    ["build_plan", { links: [PLAN2], decisions: [APPROVE_PLAN2] }, "The plan is approved. Write the build plan, save it with step build, then ask."],
    [
      "ask_build_plan",
      {
        links: [PLAN2, { ...BUILD1, asked: undefined }],
        decisions: [APPROVE_PLAN2],
      },
      "Build plan v1 is saved but not asked. Call ask_plan_approval with step build.",
    ],
    ["wait_build_plan", { links: [PLAN2, BUILD1], decisions: [APPROVE_PLAN2] }, "Build plan v1 waits for a person's OK, asked 26 Nov. Stop and tell them. Don't check again in a loop."],
    [
      "change_build_plan",
      {
        links: [PLAN2, BUILD1],
        decisions: [APPROVE_PLAN2, decided(BUILD1, "b", "2026-11-26T11:30:00.000Z")],
      },
      "Nina chose Change it on build plan v1. Save a new version and ask again.",
    ],
    ["needs_tick", { links: [PLAN2, BUILD1], decisions: [APPROVE_PLAN2, APPROVE_BUILD1] }, "Both plans are approved, but no one has ticked Agent can build. Ask your person to tick it on the task."],
    [
      "build",
      {
        agentCanBuild: true,
        links: [PLAN2, BUILD1],
        decisions: [APPROVE_PLAN2, APPROVE_BUILD1],
      },
      "You may build. Start a new branch from your repo's default branch and follow its own contribution guide (AGENTS.md, CONTRIBUTING.md) if it has one. Ask your person before you push.",
    ],
    [
      "in_review",
      {
        agentCanBuild: true,
        links: [PLAN2, BUILD1, PR],
        decisions: [APPROVE_PLAN2, APPROVE_BUILD1],
      },
      "Pull request 251 is linked. A person reviews and merges it. Log what's left.",
    ],
    [
      "closed",
      {
        status: "done",
        agentCanBuild: true,
        links: [PLAN2, BUILD1],
        decisions: [APPROVE_PLAN2, APPROVE_BUILD1],
      },
      "This task is Done or Dropped.",
    ],
  ];

  it("covers every state", () => {
    expect(new Set(cases.map((c) => c[0]))).toEqual(new Set(GATE_STATES));
  });

  it.each(cases)("%s", (state, input, said) => {
    const g = gate(input);
    expect(g.state).toBe(state);
    expect(g.open).toBe(state === "build" || state === "in_review");
    expect(words(g)).toBe(said);
    expect([...dashesIn(said), ...aiTellsIn(said)]).toEqual([]);
  });

  it("lets a rule the team keeps answer for a push, in that state only, where rules are on", () => {
    const say = (g: Gate, rules: boolean) => nextWords(g, { name: () => "Nina", timeZone: "Europe/London", rules });
    for (const [state, input] of cases) {
      const g = gate(input);
      expect(say(g, true)).toBe(state === "build" ? say(g, false).replace(askBeforePush(false), askBeforePush(true)) : say(g, false));
    }
    expect(askBeforePush(true)).toMatch(/^Ask your person before you push, unless a rule your team keeps says you needn't/);
  });

  it("names what usually follows a merge once the pull requests merged, in that state only", () => {
    const merged = { pullRequest: 250, words: "This team's next step, seen on 9 of 11 tasks: a promotion from dev to main. A person merges it." };
    const say = (g: Gate, m: { pullRequest: number | null; words: string | null }) => nextWords(g, { name: () => "Nina", timeZone: "Europe/London", merged: m });
    const review = gate({ agentCanBuild: true, links: [PLAN2, BUILD1, PR], decisions: [APPROVE_PLAN2, APPROVE_BUILD1] });
    expect(say(review, merged)).toBe("Pull request 250 is merged. This team's next step, seen on 9 of 11 tasks: a promotion from dev to main. A person merges it. Log what's left.");
    expect(say(review, { ...merged, pullRequest: null })).toMatch(/^The Log says this task's pull request merged\. This team's next step/);
    expect(say(review, { ...merged, words: null })).toBe("Pull request 250 is merged. Log what's left.");
    for (const [, input] of cases) if (gate(input).state !== "in_review") expect(nextWords(gate(input), { name: (id) => (id === "u_nina" ? "Nina" : id), timeZone: "Europe/London", merged })).not.toContain("next step, seen on");
    expect(cases).not.toHaveLength(0);
  });

  it("is open only with the tick, both newest plans approved, and the Build plan saved after the Plan's approval", () => {
    expect(
      gate({
        agentCanBuild: true,
        links: [PLAN2, BUILD1],
        decisions: [APPROVE_PLAN2, APPROVE_BUILD1],
      }).open,
    ).toBe(true);
    // A Build plan written before the Plan's approval was written for another plan: the gate closes.
    const early = kept("build", 1, "2026-11-26T10:30:00.000Z");
    const stale = gate({
      agentCanBuild: true,
      links: [PLAN2, early],
      decisions: [APPROVE_PLAN2, decided(early, "a", "2026-11-26T11:30:00.000Z")],
    });
    expect(stale).toMatchObject({
      state: "build_plan",
      open: false,
      stale: true,
    });
    expect(words(stale)).toBe("The plan is approved, but build plan v1 was saved before that approval. Write a new version, save it with step build, then ask.");
  });

  it("moves back on a new version: approving v1 doesn't approve v2", () => {
    const g = gate({
      agentCanBuild: true,
      links: [PLAN2, BUILD1],
      decisions: [decided(PLAN1, "a", "2026-11-26T10:05:00.000Z"), APPROVE_BUILD1],
    });
    expect(g.state).toBe("wait_plan");
    expect(g.plan?.version).toBe("2");
  });

  it("follows the newest choice on a version, and Not now on a build plan stops", () => {
    const changed = decided(PLAN2, "a", "2026-11-26T12:00:00.000Z");
    expect(
      gate({
        links: [PLAN2],
        decisions: [decided(PLAN2, "b", "2026-11-26T10:30:00.000Z"), changed],
      }).state,
    ).toBe("build_plan");
    const g = gate({
      links: [PLAN2, BUILD1],
      decisions: [APPROVE_PLAN2, decided(BUILD1, "c", "2026-11-26T11:30:00.000Z")],
    });
    expect(g.state).toBe("stop");
    expect(words(g)).toBe("Nina chose Not now on build plan v1. Stop: don't build or replan unless a person asks.");
    const short = gate({
      links: [PLAN1],
      decisions: [decided(PLAN1, "b", "2026-11-26T10:10:00.000Z", "Smaller exports")],
    });
    expect(words(short)).toBe("Nina chose Change it on plan v1: “Smaller exports”. Save a new version and ask again.");
  });

  it("counts only plans saved with a step: a page a person linked is for reference", () => {
    const page: TypedLink = {
      kind: "plan",
      url: "https://docs.lumen.example/export",
      title: "Export notes",
      version: "v3",
    };
    const approved = decided(page as PlanLink, "a", "2026-11-26T10:00:00.000Z");
    expect(gate({ agentCanBuild: true, links: [page], decisions: [approved] }).state).toBe("plan");
  });

  it("counts an agent's outside page saved with a step, matched by its url and version", () => {
    const outside: PlanLink = {
      kind: "plan",
      url: "https://docs.lumen.example/export",
      title: "Export notes",
      version: "v3",
      step: "plan",
      by: AGENT,
      at: "2026-11-26T09:00:00.000Z",
    };
    expect(
      gate({
        links: [outside],
        decisions: [decided(outside, "a", "2026-11-26T10:00:00.000Z")],
      }).state,
    ).toBe("build_plan");
    // The same page at another version is another plan.
    const v4 = { ...outside, version: "v4" };
    expect(
      gate({
        links: [v4],
        decisions: [decided(outside, "a", "2026-11-26T10:00:00.000Z")],
      }).state,
    ).toBe("ask_plan");
  });

  it("never opens on the approved Plan's page saved again as the Build plan: its approval came before that save", () => {
    const url = "https://docs.lumen.example/export";
    const plan: PlanLink = { kind: "plan", url, title: "Export spec", version: "1", step: "plan", by: AGENT, at: "2026-11-26T09:00:00.000Z", asked: { at: "2026-11-26T09:01:00.000Z", by: AGENT } };
    const approved = decided(plan, "a", "2026-11-26T10:30:00.000Z");
    const { asked: _asked, ...unasked } = plan;
    const build: PlanLink = { ...unasked, step: "build", at: "2026-11-26T11:00:00.000Z" };
    const g = gate({ agentCanBuild: true, links: [plan, build], decisions: [approved] });
    expect(g).toMatchObject({ state: "ask_build_plan", open: false, buildPlan: { state: "not_approved_yet", decided: null } });
    // A person's OK on the Build plan after the save counts for it, and never for the Plan.
    const g2 = gate({ agentCanBuild: true, links: [plan, build], decisions: [approved, decided(build, "a", "2026-11-26T11:30:00.000Z")] });
    expect(g2).toMatchObject({ state: "build", open: true, plan: { decided: { at: "2026-11-26T10:30:00.000Z" } } });
    // An approval that names no step (made before steps were kept on it) still waits for the save.
    const { step: _step, ...unnamed } = approved.decision.plan!;
    expect(gate({ agentCanBuild: true, links: [plan, build], decisions: [{ ...approved, decision: { ...approved.decision, plan: unnamed } }] }).state).toBe("ask_build_plan");
  });

  it("never reuses an old Build plan approval when the same page and version is saved again after a newer Plan", () => {
    const plan = (version: string, at: string): PlanLink => ({ kind: "plan", url: "https://docs.lumen.example/plan", title: "Plan", version, step: "plan", by: AGENT, at });
    const build = (at: string): PlanLink => ({ kind: "plan", url: "https://docs.lumen.example/build", title: "Build", version: "1", step: "build", by: AGENT, at });
    const v1 = plan("1", "2026-11-26T09:00:00.000Z");
    const v2 = plan("2", "2026-11-27T09:00:00.000Z");
    const decisions = [decided(v1, "a", "2026-11-26T10:00:00.000Z"), decided(build("2026-11-26T11:00:00.000Z"), "a", "2026-11-26T11:30:00.000Z"), decided(v2, "a", "2026-11-27T10:00:00.000Z")];
    expect(gate({ agentCanBuild: true, links: [v2, build("2026-11-26T11:00:00.000Z")], decisions })).toMatchObject({ state: "build_plan", stale: true, open: false });
    // Saved again, unchanged, after the new Plan's approval: it waits for a new OK.
    expect(gate({ agentCanBuild: true, links: [v2, build("2026-11-27T11:00:00.000Z")], decisions })).toMatchObject({ state: "ask_build_plan", open: false });
  });

  it("names someone who left as a former team member, and leaves out a why that wasn't given", () => {
    const g = gate({
      links: [PLAN1],
      decisions: [
        {
          ...decided(PLAN1, "b", "2026-11-26T10:10:00.000Z"),
          decision: {
            ...decided(PLAN1, "b", "2026-11-26T10:10:00.000Z").decision,
            chosen: { option: "b", by: "uid_gone" },
          },
        },
      ],
    });
    expect(words(g)).toBe("A former team member chose Change it on plan v1. Save a new version and ask again.");
  });
});

describe("plan link states", () => {
  it("match a kept version by its id and an outside page by its url and version, with the newest choice", () => {
    const page: PlanLink = {
      kind: "plan",
      url: "https://docs.lumen.example/export",
      title: "Export notes",
      version: "v3",
    };
    const states = planLinkStates(
      [PLAN2, page, PR],
      [decided(PLAN1, "a", "2026-11-26T10:05:00.000Z"), decided(PLAN2, "b", "2026-11-26T10:30:00.000Z", "Smaller"), decided(page, "a", "2026-11-26T10:40:00.000Z")],
    );
    expect(states).toHaveLength(2);
    expect(states[0]).toMatchObject({
      planId: PLAN2.planId,
      url: null,
      version: "2",
      step: "plan",
      state: "change_it",
      decided: { option: "b", by: NINA, why: "Smaller" },
    });
    expect(states[1]).toMatchObject({
      planId: null,
      url: page.url,
      version: "v3",
      step: null,
      state: "approved",
    });
  });

  it("reads a version number as v1, and other versions as written", () => {
    expect(versionWords("1")).toBe("v1");
    expect(versionWords("v2")).toBe("v2");
    expect(versionWords("draft 3")).toBe("draft 3");
    expect(versionWords(null)).toBe("");
  });
});
