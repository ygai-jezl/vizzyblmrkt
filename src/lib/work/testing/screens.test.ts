import { describe, expect, it } from "vitest";
import { outsidePlans, planStates } from "../service";
import { NO_AGENTS } from "../taskAgents";
import { buildGate } from "../buildGate";
import { BUILD, DUE, MEMBER, PLAIN } from "./screens";

// The made-up screens are written out by hand, so this keeps their plan rows to what taskPage()
// reads from the same links and decisions (K's Work slice: planLinks, with outside pages in plans).
describe("the markup tests' made-up task screens", () => {
  it.each([
    ["PLAIN", PLAIN],
    ["DUE", DUE],
    ["MEMBER", MEMBER],
  ])("%s carries the plan links and approvals taskPage reads, with Work keys off", (_name, screen) => {
    const page = screen.page;
    expect(page.planLinks).toEqual(planStates(page.task.typedLinks, page.decisions));
    expect(page.plans).toEqual(outsidePlans(page.planLinks));
    expect(page.gate).toBeNull();
    expect(page.next).toBeNull();
    expect(page.can.agentCanBuild).toBe(false);
    // With Work keys off the screens read nothing about coding agents.
    expect(screen.agents).toBe(NO_AGENTS);
  });

  it("DUE's outside plan reads approved by Nina", () => {
    expect(DUE.page.planLinks).toHaveLength(1);
    expect(DUE.page.planLinks[0]).toMatchObject({ url: "https://docs.example.com/templates", planId: null, state: "approved", decided: { option: "a", by: "uid_nina" } });
  });

  it("BUILD carries what taskPage reads with Work keys on: its plan links, its gate waiting for Nina, and an outside page", () => {
    const page = BUILD.page;
    expect(page.planLinks).toEqual(planStates(page.task.typedLinks, page.decisions));
    expect(page.plans).toEqual(outsidePlans(page.planLinks));
    expect(page.gate).toEqual(buildGate({ status: page.task.status, agentCanBuild: false, repo: true, links: page.task.typedLinks, decisions: page.decisions }));
    expect(page.gate?.state).toBe("wait_plan");
    expect(page.next).toMatch(/^Plan v2 waits for a person's OK/);
    expect(BUILD.agents.buildsSoftware).toBe(true);
    expect(BUILD.agents.sessions?.rows[0]).toMatchObject({ who: "Claude Code, with your key Laptop", branch: "feat/work-76-export-notes", prs: ["PR 251"] });
  });
});
