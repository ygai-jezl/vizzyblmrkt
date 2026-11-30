import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { AutopilotRun, NextUpPick } from "@/lib/types/autopilot";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { BrandMapPageFactsSchema } from "@/lib/types/brandMapPage";
import { saveBrandMap } from "@/lib/brandMap/store";
import { pickStep } from "./draftSteps";

/** The autopilot never takes a pick whose question already has an article (NEXT_UP_KEEP_UP_ENABLED). A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOW = new Date("2026-11-30T09:00:00.000Z");
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];

const DECIDED = BrandMapDecidedSchema.parse({
  identity: { name: "Acme Physio" },
  subjects: [
    {
      id: "sub_aaaaaaaa",
      name: "Knees",
      questions: [
        { id: "q_aaaaaaaa", text: "Why does my knee hurt on stairs?", intent: "other" },
        { id: "q_bbbbbbbb", text: "Is running bad for my knees?", intent: "other" },
        { id: "q_cccccccc", text: "Why does my knee click when I squat?", intent: "other" },
      ],
    },
  ],
});
const pick = (questionId: string, question: string): NextUpPick => ({ questionId, question, subjectId: "sub_aaaaaaaa", subjectName: "Knees", because: "Why now.", chips: [], from: "gemini" });
const runOf = () => ({ id: "run_aaaaaaaaaaaaaaaaaaaaaaaa", mode: "suggest", question: null }) as unknown as AutopilotRun;
const deps = (db: FakeFirestore) => ({ db, now: () => NOW, loadTenant: async () => null, search: async () => ({ ok: false }) }) as never;

async function setup(picks: NextUpPick[]) {
  const db = new FakeFirestore();
  await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
  // A person wrote the first question since Next up chose it.
  const facts = BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: "plan_1", title: "Stairs", primaryRef: "q_aaaaaaaa", subjectId: "sub_aaaaaaaa", state: "draft" });
  db.seed("brand_map_pages", "p_plan_1", { ...facts, tenantId: "ten_A", fingerprint: "f1", updatedAt: "" } as never);
  await forTenant(A, db).nextUp.create("nu_ten_A", { picks, notOnMap: [], missing: [], candidates: 3, at: NOW.toISOString(), by: "schedule" } as never);
  return db;
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a run's pick, with Next up keeping up", () => {
  it("passes over a pick whose question has an article, moving it to Done lately, and takes the next", async () => {
    const db = await setup([pick("q_aaaaaaaa", "Why does my knee hurt on stairs?"), pick("q_bbbbbbbb", "Is running bad for my knees?")]);
    const r = await pickStep(A, runOf(), { deadlineMs: Date.now() + 60_000 }, deps(db));
    expect(r).toMatchObject({ step: "find", question: { questionId: "q_bbbbbbbb" } });
    const doc = await forTenant(A, db).nextUp.getById("nu_ten_A");
    expect(doc!.picks).toEqual([]);
    // The written one is done; the one the run took waits unseen until its article exists (a Suggest run writes nothing).
    expect(doc!.done!.map((d) => [d.questionId, d.state, d.planId])).toEqual([["q_aaaaaaaa", "writing", "plan_1"]]);
    expect(doc!.taken!.map((t) => t.questionId)).toEqual(["q_bbbbbbbb"]);
  });

  it("still checks a pick whose question moved to another subject since it was chosen", async () => {
    const moved = { ...pick("q_aaaaaaaa", "Why does my knee hurt on stairs?"), subjectId: "sub_bbbbbbbb", subjectName: "Old subject" };
    const db = await setup([moved, pick("q_bbbbbbbb", "Is running bad for my knees?")]);
    expect(await pickStep(A, runOf(), { deadlineMs: Date.now() + 60_000 }, deps(db))).toMatchObject({ question: { questionId: "q_bbbbbbbb" } });
  });

  it("chooses again when every pick is written", async () => {
    const db = await setup([pick("q_aaaaaaaa", "Why does my knee hurt on stairs?")]);
    const r = await pickStep(A, runOf(), { deadlineMs: Date.now() + 60_000 }, deps(db));
    expect(r).toMatchObject({ step: "find" });
    expect((r as { question: { questionId: string } }).question.questionId).not.toBe("q_aaaaaaaa");
    expect((await forTenant(A, db).nextUp.getById("nu_ten_A"))!.done!.map((d) => d.questionId)).toContain("q_aaaaaaaa");
  });

  it("with the switch off, takes the first pick as before", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    const db = await setup([pick("q_aaaaaaaa", "Why does my knee hurt on stairs?"), pick("q_bbbbbbbb", "Is running bad for my knees?")]);
    expect(await pickStep(A, runOf(), { deadlineMs: Date.now() + 60_000 }, deps(db))).toMatchObject({ step: "find", question: { questionId: "q_aaaaaaaa" } });
    const doc = await forTenant(A, db).nextUp.getById("nu_ten_A");
    expect(doc!.picks.map((p) => p.questionId)).toEqual(["q_bbbbbbbb"]);
    expect(doc).not.toHaveProperty("done");
  });
});
