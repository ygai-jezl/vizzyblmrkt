import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildGate, planLinkStates, type PlanLinkState } from "./buildGate";
import { WORK_COPY } from "./screenWords";
import { agentChipOf, agentTickLine, AGENT_CHIP_LABEL, copyForAgentLine, mayShowAgentChip, NO_AGENTS, planRowWords } from "./taskAgents";
import { aStoredTask } from "./testing/fixtures";
import type { TypedLink, WorkLogRowOf } from "./types";

// What Work's screens say about coding agents (K's Work slice), as pure words. Made up Lumen: Nina
// owns it and has a key on her laptop; Sam is a member.

const KEY = "wk_ninalaptopaaaaaaaaaa";
const AGENT = { kind: "coding_agent" as const, id: KEY };
const KEYS = { [KEY]: { app: "claude_code" as const, userId: "uid_nina" } };
const TZ = "America/New_York";
const PLAN_ID = `wp_${"d".repeat(20)}`;

type PlanLinkOf = Extract<TypedLink, { kind: "plan" }>;
const kept = (over: Partial<PlanLinkOf> = {}): PlanLinkOf => ({ kind: "plan", planId: PLAN_ID, title: "Export notes plan", version: "1", step: "plan", by: AGENT, at: "2026-11-26T09:58:00.000Z", ...over });
const decision = (chosen: "a" | "b" | "c", plan: { planId?: string; url?: string; version?: string }, why: string | null = null): WorkLogRowOf<"decision"> => ({
  id: `wl_${chosen.repeat(24)}`,
  organisationId: "org_ten_lumen",
  brandId: "ten_lumen",
  region: "us",
  day: "2026-11-26",
  at: "2026-11-26T15:42:00.000Z",
  source: { who: { kind: "person", id: "uid_nina" }, tool: "work_page", session: null },
  kind: "decision",
  taskId: `wt_${"a".repeat(20)}`,
  decision: {
    question: "Approve the plan",
    options: [
      { id: "a", label: "Approve" },
      { id: "b", label: "Change it" },
      { id: "c", label: "Not now" },
    ],
    recommended: null,
    chosen: { option: chosen, by: "uid_nina" },
    agreed: null,
    why,
    replaces: null,
    plan,
  },
});
const stateOf = (links: TypedLink[], decisions: WorkLogRowOf<"decision">[] = []): PlanLinkState => planLinkStates(links, decisions)[0]!;
const words = (s: PlanLinkState, over: Partial<Parameters<typeof planRowWords>[1]> = {}) =>
  planRowWords(s, { me: "uid_nina", names: { uid_sam: "Sam", uid_nina: "Nina" }, keys: KEYS, timeZone: TZ, kept: { lines: 38, prior: null, title: null, href: null }, buildsSoftware: true, ...over });

describe("a plan row under Connected to", () => {
  it("says the step, version, where it is kept, its length and who wrote it, for a plan an agent saved", () => {
    expect(words(stateOf([kept()])).line).toBe("Plan · v1 · Kept in Work · 38 lines · Claude Code, with your key");
    expect(words(stateOf([kept({ step: "build", title: "Export notes build plan" })]), { me: "uid_sam" }).line).toBe("Build plan · v1 · Kept in Work · 38 lines · Claude Code, with Nina's key");
    // A key that couldn't be read, and a length that couldn't be read.
    expect(words(stateOf([kept()]), { keys: {}, kept: null }).line).toBe("Plan · v1 · Kept in Work · A coding agent");
    // An outside page an agent saved names its site.
    const outside: TypedLink = { kind: "plan", url: "https://docs.example.com/export", title: "Export spec", version: "3", step: "plan", by: AGENT, at: "2026-11-26T09:58:00.000Z" };
    expect(words(stateOf([outside])).line).toBe("Plan · v3 · docs.example.com · Claude Code, with your key");
  });

  it("keeps a person's own plan link in its own words, and sends what Approve the plan approves", () => {
    const page: TypedLink = { kind: "plan", url: "https://docs.example.com/export", title: "Export spec", version: "3" };
    const w = words(stateOf([page]));
    expect(w.line).toBeNull();
    expect(w.approves).toEqual({ url: "https://docs.example.com/export", version: "3" });
    expect(w.outside).toBe(WORK_COPY.planOutside);
    // Where the organisation doesn't build software, an outside page reads as before.
    expect(words(stateOf([page]), { buildsSoftware: false }).outside).toBeNull();
    expect(words(stateOf([kept()])).approves).toEqual({ planId: PLAN_ID, version: "1" });
    expect(words(stateOf([kept()])).outside).toBeNull();
  });

  it("says Waiting for you to the key's own person once its agent asked, and Waiting for a person to everyone else", () => {
    const asked = stateOf([kept({ asked: { at: "2026-11-26T10:00:00.000Z", by: AGENT } })]);
    expect(words(asked).chip).toEqual({ label: WORK_COPY.planWaitingForYou, tone: "blue" });
    expect(words(asked, { me: "uid_sam" }).chip).toEqual({ label: WORK_COPY.planWaitingForPerson, tone: "blue" });
    expect(words(stateOf([kept()])).chip).toEqual({ label: "Not approved yet", tone: "neutral" });
  });

  it("names who approved it and when, or what was chosen, and what was chosen on the version before", () => {
    const approved = stateOf([kept()], [decision("a", { planId: PLAN_ID, version: "1" })]);
    expect(words(approved).chip).toEqual({ label: "Approved by you on 26 Nov", tone: "green" });
    expect(words(approved, { me: "uid_sam" }).chip.label).toBe("Approved by Nina on 26 Nov");
    expect(words(stateOf([kept()], [decision("b", { planId: PLAN_ID, version: "1" })])).chip).toEqual({ label: "Change it", tone: "amber" });
    expect(words(stateOf([kept()], [decision("c", { planId: PLAN_ID, version: "1" })])).chip).toEqual({ label: "Not now", tone: "neutral" });
    const prior = "On v1 you chose Change it: “Keep each export under 5 MB.”";
    expect(words(stateOf([kept({ version: "2" })]), { kept: { lines: 40, prior, title: null, href: null } }).prior).toBe(prior);
  });
});

describe("the section for coding agents", () => {
  it("gives the line to paste into a coding agent", () => {
    expect(copyForAgentLine(76)).toBe("Work on Work task 76: call get_task and follow next.");
  });

  it("says who ticked Agent can build, and nothing while the tick is on its way", () => {
    const o = { me: "uid_sam", names: { uid_nina: "Nina" }, timeZone: TZ };
    expect(agentTickLine({ by: "uid_nina", at: "2026-11-26T15:42:00.000Z" }, o)).toBe("Ticked by Nina on 26 Nov.");
    expect(agentTickLine({ by: "uid_sam", at: "2026-11-26T15:42:00.000Z" }, o)).toBe("Ticked by you on 26 Nov.");
    expect(agentTickLine({ by: "", at: "" }, o)).toBeNull();
    expect(agentTickLine(null, o)).toBeNull();
    expect(agentTickLine(undefined, o)).toBeNull();
  });

  it("is empty with Work keys off", () => {
    expect(NO_AGENTS).toEqual({ buildsSoftware: false, keys: {}, plans: {}, drafts: [], sessions: null });
  });
});

describe("the list's chips from coding agents", () => {
  const gate = (links: TypedLink[], decisions: WorkLogRowOf<"decision">[] = [], o: { tick?: boolean; status?: "in_progress" | "done" } = {}) =>
    buildGate({ status: o.status ?? "in_progress", agentCanBuild: o.tick ?? false, repo: true, links, decisions });

  it("says Plan waiting while an asked plan waits, and Agent can build once the gate is open", () => {
    const asked = kept({ asked: { at: "2026-11-26T10:00:00.000Z", by: AGENT } });
    expect(agentChipOf(gate([asked]))).toBe("plan_waiting");
    expect(agentChipOf(gate([kept()]))).toBeNull();
    const approved = decision("a", { planId: PLAN_ID, version: "1" });
    const BUILD_ID = `wp_${"e".repeat(20)}`;
    const build = kept({ planId: BUILD_ID, step: "build", title: "Export notes build plan", at: "2026-11-26T16:00:00.000Z" });
    const both = [approved, { ...decision("a", { planId: BUILD_ID, version: "1" }), id: `wl_${"f".repeat(24)}`, at: "2026-11-26T17:00:00.000Z" }];
    expect(agentChipOf(gate([kept(), { ...build, asked: { at: "2026-11-26T16:05:00.000Z", by: AGENT } }], [approved]))).toBe("plan_waiting");
    expect(agentChipOf(gate([kept(), build], both))).toBeNull();
    expect(agentChipOf(gate([kept(), build], both, { tick: true }))).toBe("can_build");
    expect(agentChipOf(gate([kept(), build, { kind: "pull_request", provider: "github", repo: "Lumen-Example/notes-app", number: 251 }], both, { tick: true }))).toBe("can_build");
    expect(agentChipOf(gate([kept(), build], both, { tick: true, status: "done" }))).toBeNull();
    expect(agentChipOf(null)).toBeNull();
    expect(AGENT_CHIP_LABEL).toEqual({ plan_waiting: "Plan waiting", can_build: "Agent can build" });
  });

  it("reads decisions only for open tasks with an asked plan or the tick", () => {
    expect(mayShowAgentChip(aStoredTask())).toBe(false);
    expect(mayShowAgentChip(aStoredTask({ typedLinks: [kept()] }))).toBe(false);
    expect(mayShowAgentChip(aStoredTask({ typedLinks: [kept({ asked: { at: "2026-11-26T10:00:00.000Z", by: AGENT } })] }))).toBe(true);
    expect(mayShowAgentChip(aStoredTask({ agentCanBuild: { by: "uid_nina", at: "2026-11-26T10:00:00.000Z" } }))).toBe(true);
    expect(mayShowAgentChip(aStoredTask({ status: "done", agentCanBuild: { by: "uid_nina", at: "2026-11-26T10:00:00.000Z" } }))).toBe(false);
  });
});

describe("the words", () => {
  it("keep to house style", () => {
    for (const w of [WORK_COPY.agentCanBuild, WORK_COPY.forCodingAgents, WORK_COPY.nextForAgent, WORK_COPY.copyForAgent, WORK_COPY.copyForAgentHint, WORK_COPY.planWaitingForYou, WORK_COPY.planWaitingForPerson, WORK_COPY.planWaiting, WORK_COPY.connectApp, WORK_COPY.keysFoot, copyForAgentLine(76)]) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
