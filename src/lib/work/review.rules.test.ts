import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { offerRule } from "./rules/service";
import { workReviewItems } from "./review";
import { agentScope } from "./testing/keys";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// Rules for a brand's coding agents in Review (WORK_RULES_ENABLED): one row while any wait, for the
// people who may keep one. Made up Lumen: Nina owns the organisation, Sam is a member of one brand.
let w: World;
const rows = async (who: TenantContext) => (await workReviewItems(who, w.deps)).filter((i) => i.kind === "work_rules");

beforeEach(async () => {
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED"]) vi.stubEnv(s, "true");
  w = makeWorld();
  await offerRule(await agentScope(w, PEOPLE.nina), { words: "Write plans on a page.", acts: false }, w.deps);
});
afterEach(() => vi.unstubAllEnvs());

describe("rules waiting, in Review", () => {
  it("is one row that opens the card, however many wait", async () => {
    expect(await rows(PEOPLE.nina)).toEqual([
      { id: "work_rules:waiting", kind: "work_rules", title: "1 rule for your coding agents waits", detail: "Keep, edit or drop each one on Work's Log", href: "/admin/work/log#rules", action: "Read them" },
    ]);
    await offerRule(await agentScope(w, PEOPLE.nina), { words: "Name branches after the task.", acts: false }, w.deps);
    expect((await rows(PEOPLE.nina)).map((r) => r.title)).toEqual(["2 rules for your coding agents wait"]);
  });

  it("shows to nobody who can't keep one, in no other brand, and never with the switch off", async () => {
    expect(await rows(PEOPLE.sam)).toEqual([]);
    expect(await rows(PEOPLE.ninaEu)).toEqual([]);
    expect(await rows(PEOPLE.priya)).toEqual([]);
    vi.stubEnv("WORK_RULES_ENABLED", "");
    expect(await rows(PEOPLE.nina)).toEqual([]);
  });
});
