import { describe, expect, it } from "vitest";
import { outsidePlans, planStates } from "../service";
import { DUE, MEMBER, PLAIN } from "./screens";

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
  });

  it("DUE's outside plan reads approved by Nina", () => {
    expect(DUE.page.planLinks).toHaveLength(1);
    expect(DUE.page.planLinks[0]).toMatchObject({ url: "https://docs.example.com/templates", planId: null, state: "approved", decided: { option: "a", by: "uid_nina" } });
  });
});
