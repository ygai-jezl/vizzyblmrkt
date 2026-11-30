import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BrandMapPageFactsSchema } from "@/lib/types/brandMapPage";
import { nextArticleItems } from "@/lib/review/summary";
import { readNextUpApi } from "./adminApi";
import { createRun, readyToWrite, recentRuns, runsWrittenElsewhere } from "./runs";

/** Review's next article rows close once another article answers their question (NEXT_UP_KEEP_UP_ENABLED). A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "member" };
const NOW = new Date("2026-11-30T09:00:00.000Z");
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "CREATE_ARTICLE_AUTOPILOT_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];
const q = (n: number) => ({ questionId: `q_knee000${n}`, text: `Knee question ${n}?`, subjectId: "sub_knees001", subjectName: "Knees" });

function page(db: FakeFirestore, id: string, over: Record<string, unknown>, tenantId = "ten_A") {
  const facts = BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: id.slice(2), title: id, state: "draft", ...over });
  db.seed("brand_map_pages", id, { ...facts, tenantId, fingerprint: id, updatedAt: "" } as never);
}

async function setup() {
  const db = new FakeFirestore();
  const deps = { db, now: () => NOW };
  await createRun(A, { id: "run_ready", mode: "suggest", trigger: "schedule", step: "sorted", question: q(1) }, deps);
  await createRun(A, { id: "run_asks", mode: "draft", trigger: "schedule", step: "done", question: q(2) }, deps);
  await createRun(A, { id: "run_own", mode: "draft", trigger: "schedule", step: "done", question: q(3) }, deps);
  await createRun(A, { id: "run_open", mode: "suggest", trigger: "schedule", step: "sorted", question: q(5) }, deps);
  const runs = forTenant(A, db).autopilotRuns;
  await runs.update("run_asks", { askedIds: ["n1"], planId: "ap_2", workspaceId: "ws1" });
  await runs.update("run_own", { askedIds: ["n1", "n2"], planId: "ap_3", workspaceId: "ws1" });
  // A person wrote the first two questions some other way; the third has only the autopilot's own draft.
  page(db, "p_plan_1", { primaryRef: "q_knee0001" });
  page(db, "p_ap_2", { primaryRef: "q_knee0002" });
  page(db, "p_plan_2", { primaryRef: "q_knee0002", state: "live", url: "https://physio.example/blog/2", liveAt: NOW.toISOString() });
  page(db, "p_ap_3", { primaryRef: "q_knee0003" });
  // Another brand's article on the third question counts for nothing here.
  page(db, "p_theirs", { primaryRef: "q_knee0003" }, "ten_B");
  return { db, deps };
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  // Ready to write reads the clock: these runs were sorted this morning.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("runs whose question another article answers", () => {
  it("are found, but never for a run's own draft, and close their Review rows and Ready to write", async () => {
    const { db, deps } = await setup();
    const runs = await recentRuns(A, 60, deps);
    const elsewhere = await runsWrittenElsewhere(A, runs, deps);
    expect([...elsewhere].sort()).toEqual(["run_asks", "run_ready"]);
    expect(readyToWrite(runs, NOW.getTime(), 10, elsewhere).map((r) => r.id)).toEqual(["run_open"]);
    expect(nextArticleItems(runs, NOW.getTime(), elsewhere).map((i) => i.id).sort()).toEqual(["next_article:run_open", "next_article_asks:run_own"]);
    // Without the set, every row shows, as before.
    expect(nextArticleItems(runs, NOW.getTime()).map((i) => i.id)).toHaveLength(4);
    const ready = (await readNextUpApi(A, { db, canUse: async () => true })).body as { readyAll: Array<{ id: string }> };
    expect(ready.readyAll.map((r) => r.id)).toEqual(["run_open"]);
  });

  it("on a small map, also by a section's question, within the small map's rows", async () => {
    const { db, deps } = await setup();
    page(db, "p_plan_5", { primaryRef: "q_other001", questions: [{ text: "Knee question 5?", ref: "q_knee0005" }] });
    expect([...(await runsWrittenElsewhere(A, await recentRuns(A, 60, deps), deps))].sort()).toEqual(["run_asks", "run_open", "run_ready"]);
  });

  it("on a moved map, also by a section's question", async () => {
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    const { db, deps } = await setup();
    page(db, "p_plan_5", { primaryRef: "q_other001", refs: ["q_other001", "q_knee0005"], questions: [{ text: "Knee question 5?", ref: "q_knee0005" }] });
    expect([...(await runsWrittenElsewhere(A, await recentRuns(A, 60, deps), deps))].sort()).toEqual(["run_asks", "run_open", "run_ready"]);
  });

  it("with the switch off, are none, and nothing is read", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    const { db, deps } = await setup();
    const reads = db.collectionCalls("brand_map_pages");
    expect(await runsWrittenElsewhere(A, await recentRuns(A, 60, deps), deps)).toEqual(new Set());
    expect(db.collectionCalls("brand_map_pages")).toBe(reads);
    const ready = (await readNextUpApi(A, { db, canUse: async () => true })).body as { readyAll: Array<{ id: string }> };
    expect(ready.readyAll.map((r) => r.id).sort()).toEqual(["run_open", "run_ready"]);
  });
});
