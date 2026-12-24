import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { TenantContext } from "@/lib/tenant/types";
import { savePlan, askPlanApproval, removePlanText } from "./plans";
import { planScreen, type PlanScreen } from "./planScreen";
import { PLAN_PAGE_COPY } from "./planView";
import type { WorkResult } from "./result";
import { addTask, editTask, recordDecision } from "./service";
import { LUMEN_EU, LUMEN_US, NINA } from "./testing/fixtures";
import { agentScope, storedKey } from "./testing/keys";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import { WORK_COPY } from "./screenWords";
import type { ApproveReason, WorkTask } from "./types";

// The plan page's data (K's Work slice, plan section 9, screen 3), on a made up Lumen: Nina's
// coding agent saves plans on Lumen Notes task #1 through her key "Laptop", and people choose.

let w: World;
let t: WorkTask;
let keyId: string;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const PLAN = "# Export notes as Markdown\n\n## Steps\n1. Add an Export button.\n2. Write each note as a .md file.\n\nSee the [export spec](https://github.com/lumen-example/notes/issues/12).";
const agent = () => agentScope(w, PEOPLE.nina, { keyId });
const save = async (text = PLAN, step: "plan" | "build" = "plan") => value(await savePlan(await agent(), { ref: t.ref, step, title: "Export notes plan", text }, w.deps));
const choose = async (planId: string, chosen: "a" | "b" | "c", who: TenantContext = PEOPLE.nina, why?: string) =>
  value(await recordDecision(await w.scope(who), { ref: t.ref, plan: { planId }, chosen, ...(why ? { why } : {}) }, w.deps));
const screen = async (who: TenantContext = PEOPLE.nina, step: "plan" | "build" = "plan", version: number | null = null): Promise<PlanScreen> => {
  const r = await planScreen(await w.scope(who), { ref: t.ref, step, version }, w.deps);
  if (!r.ok) throw new Error("not found");
  return r.screen;
};

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T14:58:00.000Z");
  keyId = (await storedKey(w.control, NINA, LUMEN_US)).key.id;
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps)).task.task;
});
afterEach(() => vi.unstubAllEnvs());

describe("a version waiting", () => {
  it("names who wrote it, its lines and where it is kept, with Approve for anyone who sees the task", async () => {
    const v1 = await save();
    await askPlanApproval(await agent(), { ref: t.ref, step: "plan" }, w.deps);
    const s = await screen();
    expect(s).toMatchObject({
      ref: t.ref,
      taskTitle: "Export notes as Markdown",
      stepLabel: "Plan",
      title: "Export notes plan",
      version: "v1",
      state: "not_approved_yet",
      text: PLAN,
      canDecide: true,
      approves: { planId: v1.plan!.id, version: "1" },
      canRemove: true,
      prior: null,
      decided: null,
      newest: null,
      outside: null,
    });
    // New York time, the brand's own.
    expect(s.written).toBe(`Written by Claude Code, with your key, 26 Nov 09:58 · 7 lines · ${WORK_COPY.planKept}`);
    // Sam, a member, decides too, reads it as Nina's key, and may not remove its text. (The made
    // up world names each person by their user id, lower case.)
    const sam = await screen(PEOPLE.sam);
    expect(sam.written).toContain("Written by Claude Code, with nina's key");
    expect(sam).toMatchObject({ canDecide: true, canRemove: false });
  });

  it("is read only once chosen, saying who approved it and when", async () => {
    const v1 = await save();
    w.at("2026-11-26T15:42:00.000Z");
    await choose(v1.plan!.id, "a");
    const s = await screen();
    expect(s).toMatchObject({ state: "approved", stateLabel: "Approved", canDecide: false, decided: "Approved by you on 26 Nov, 10:42." });
    expect((await screen(PEOPLE.sam)).decided).toBe("Approved by nina on 26 Nov, 10:42.");
  });
});

describe("versions", () => {
  it("say what was chosen on the version before, and an older one is read only with the newest named", async () => {
    const v1 = await save();
    await choose(v1.plan!.id, "b", PEOPLE.nina, "Keep each export under 5 MB, and leave out images for now.");
    w.at("2026-11-26T16:10:00.000Z");
    await save("# Export notes, v2\n\nImages left out for now.");
    const v2 = await screen();
    expect(v2.version).toBe("v2");
    expect(v2.prior).toBe("On v1 you chose Change it: “Keep each export under 5 MB, and leave out images for now.”");
    expect(v2.versions.map((v) => [v.label, v.href, v.current])).toEqual([
      ["v1", `/admin/work/${t.ref}/plans/plan?v=1`, false],
      ["v2", `/admin/work/${t.ref}/plans/plan?v=2`, true],
    ]);
    expect(v2.canDecide).toBe(true);
    const old = await screen(PEOPLE.nina, "plan", 1);
    expect(old).toMatchObject({ version: "v1", canDecide: false, newest: { line: "v2 is the newest.", href: `/admin/work/${t.ref}/plans/plan?v=2` } });
    expect(old.decided).toBe("You chose Change it on 26 Nov, 09:58: “Keep each export under 5 MB, and leave out images for now.”");
  });

  it("is not found for a version, a step or a task the person can't see", async () => {
    await save();
    const nina = await w.scope(PEOPLE.nina);
    expect(await planScreen(nina, { ref: t.ref, step: "plan", version: 4 }, w.deps)).toEqual({ ok: false, why: "not_found" });
    expect(await planScreen(nina, { ref: t.ref, step: "build", version: null }, w.deps)).toEqual({ ok: false, why: "not_found" });
    expect(await planScreen(nina, { ref: 999, step: "plan", version: null }, w.deps)).toEqual({ ok: false, why: "not_found" });
    const eu = value(await addTask(nina, { title: "Cookie notice in German", brandId: LUMEN_EU }, w.deps)).task.task;
    expect(await planScreen(await w.scope(PEOPLE.sam), { ref: eu.ref, step: "plan", version: null }, w.deps)).toEqual({ ok: false, why: "not_found" });
  });

  it("offers no choice on a closed task", async () => {
    await save();
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, { status: "dropped" }, w.deps));
    expect((await screen()).canDecide).toBe(false);
  });
});

describe("removing a version's text", () => {
  it("keeps the version and says who removed it, and offers nothing to remove again", async () => {
    const v1 = await save();
    w.at("2026-12-03T14:00:00.000Z");
    value(await removePlanText(await w.scope(PEOPLE.nina), { ref: t.ref, planId: v1.plan!.id }, w.deps));
    const s = await screen();
    expect(s).toMatchObject({ text: null, removed: "Text removed by you on 3 Dec.", canRemove: false, version: "v1", planId: v1.plan!.id });
    expect((await screen(PEOPLE.sam)).removed).toBe("Text removed by nina on 3 Dec.");
  });
});

describe("an outside plan page", () => {
  it("says the page can change after an approval, shows its host, and approves it by its address", async () => {
    const url = "https://docs.lumen.example/export";
    value(await savePlan(await agent(), { ref: t.ref, step: "plan", title: "Export spec", url, version: "3" }, w.deps));
    const s = await screen();
    expect(s).toMatchObject({
      version: "v3",
      text: null,
      outside: { url, host: "docs.lumen.example", line: WORK_COPY.planOutside },
      approves: { url, version: "3" },
      canDecide: true,
      canRemove: false,
    });
    expect(s.written).toBe(`Written by Claude Code, with your key, 26 Nov 09:58 · ${PLAN_PAGE_COPY.outside} · docs.lumen.example`);
  });

  it("is not a plan page for a link a person added for reference, with no step", async () => {
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, { typedLinks: [{ kind: "plan", url: "https://docs.lumen.example/ref", title: "Reference" }] }, w.deps));
    expect(await planScreen(await w.scope(PEOPLE.nina), { ref: t.ref, step: "plan", version: null }, w.deps)).toEqual({ ok: false, why: "not_found" });
  });
});

describe("its words", () => {
  it("keep house style", async () => {
    const v1 = await save();
    await choose(v1.plan!.id, "b", PEOPLE.nina, "Smaller files.");
    await save("# v2");
    const s = await screen();
    for (const line of [s.written, s.prior, s.decided, ...Object.values(PLAN_PAGE_COPY)]) {
      expect(dashesIn(line ?? ""), String(line)).toEqual([]);
      expect(aiTellsIn(line ?? ""), String(line)).toEqual([]);
    }
  });
});

describe("why it was approved (WORK_SIGNALS_ENABLED)", () => {
  const approve = async (planId: string, more: { approveReason?: ApproveReason; why?: string }) => value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { planId }, chosen: "a", ...more }, w.deps));

  it("asks while the switch is on, and says the reason and the note where the choice shows", async () => {
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    const v1 = await save();
    expect((await screen()).askWhy).toBe(true);
    await approve(v1.plan!.id, { approveReason: "after_chat", why: "The size limit went in." });
    expect((await screen()).decided).toBe("Approved by you on 26 Nov, 09:58, after changes in chat: “The size limit went in.”");
    w.at("2026-11-26T16:10:00.000Z");
    const v2 = await save("# Export notes, v2");
    expect((await screen()).prior).toBe("On v1 you chose Approve, after changes in chat: “The size limit went in.”");
    await approve(v2.plan!.id, { approveReason: "as_written" });
    expect((await screen()).decided).toBe("Approved by you on 26 Nov, 11:10, as written.");
  });

  it("never asks with the switch off", async () => {
    await save();
    expect(await screen()).not.toHaveProperty("askWhy");
  });
});
