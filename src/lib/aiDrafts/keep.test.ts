import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import type { LoopStamp } from "@/lib/types/loopStamp";
import type { DraftPart } from "@/lib/types/aiDraft";
import { keepDraft, pairDraft, readDraft } from "./keep";

// Keeping an AI draft and pairing it with the team's version (AI_DRAFTS_KEPT_ENABLED, Work task 56).
// A made up brand; the clock is moved by hand.

const TENANT = "ten_lumen";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1", role: "admin" };
const vizzy: TenantContext = { ...person, source: "agent" };
const ID = "ad_lj_lj_welcome";
const p = (key: string, text: string): DraftPart => ({ key, kind: "body", text });
const AI = [p("email:i1:subject", "Welcome to Lumen"), p("email:i1:body", "Here is how to write your first note.")];
const stamp = (kind: "journeys" | "canvas.lifecycle"): LoopStamp => ({ made: `m1.${kind}.0.n`, kind, scope: kind, v: 0, arm: "none", items: [], prompt: null, tokens: { rules: 0, examples: 0 }, at: "2026-12-22T09:00:00.000Z" });

let db: FakeFirestore;
let now: Date;
const deps = () => ({ db, now: () => now });
const cell = (kind: string) => (sumWeek(db, TENANT, loopWeekOf(now)) as { c?: Record<string, Record<string, unknown>> }).c?.[kind]?.[kind];

beforeEach(() => {
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  db = new FakeFirestore();
  now = new Date("2026-12-22T09:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

describe("keepDraft", () => {
  it("keeps the AI's version with who made it and its stamp, in the brand's store", async () => {
    expect(await keepDraft(vizzy, { id: ID, kind: "canvas.lifecycle", parts: AI, made: stamp("canvas.lifecycle"), journeyId: "lj_welcome" }, deps())).toBe(true);
    const doc = await readDraft(person, ID, deps());
    expect(doc).toMatchObject({ id: ID, tenantId: TENANT, kind: "canvas.lifecycle", journeyId: "lj_welcome", regenerations: 0, pairs: [], original: { parts: AI, by: "vizzy", userId: "uid_1", made: { kind: "canvas.lifecycle" }, at: "2026-12-22T09:00:00.000Z" } });
    // Another brand can't read it.
    expect(await readDraft({ ...person, tenantId: "ten_other" }, ID, deps())).toBeNull();
  });

  it("replaces the AI's version when it is made again, counting one more regeneration, and starts afresh after a pair", async () => {
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: stamp("journeys") }, deps());
    now = new Date("2026-12-22T09:10:00.000Z");
    await keepDraft(person, { id: ID, kind: "journeys", parts: [p("email:i1:subject", "Hello from Lumen")], made: stamp("journeys") }, deps());
    expect(await readDraft(person, ID, deps())).toMatchObject({ regenerations: 1, original: { parts: [{ text: "Hello from Lumen" }] } });
    await pairDraft(person, { id: ID, parts: [p("email:i1:subject", "Hello from Lumen")], trigger: "publish" }, deps());
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: stamp("journeys") }, deps());
    expect((await readDraft(person, ID, deps()))!.regenerations).toBe(0);
  });

  it("keeps nothing with the switch off, or with no parts", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: null }, deps())).toBe(false);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    expect(await keepDraft(person, { id: ID, kind: "journeys", parts: [], made: null }, deps())).toBe(false);
    expect(db.dump("ai_drafts")).toEqual([]);
  });
});

describe("pairDraft", () => {
  it("pairs the team's version once, with what changed, and a later save adds nothing", async () => {
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: stamp("journeys") }, deps());
    now = new Date("2026-12-22T09:30:00.000Z");
    const team = [p("email:i1:subject", "Welcome to Lumen!"), p("email:i1:body", "Here is how to write your first note.")];
    const pair = await pairDraft(person, { id: ID, parts: team, trigger: "publish" }, deps());
    expect(pair).toMatchObject({ trigger: "publish", final: { parts: team, userId: "uid_1" }, measures: { kept: 1, changed: 1, minutesToFinal: 30, keptAsMade: false } });
    expect(pair!.changes.map((c) => c.state)).toEqual(["changed", "kept"]);
    expect(await pairDraft(person, { id: ID, parts: [p("email:i1:subject", "Changed again")], trigger: "publish" }, deps())).toBeNull();
    expect((await readDraft(person, ID, deps()))!.pairs).toHaveLength(1);
  });

  it("keeps at most 3 pairs, newest first", async () => {
    for (let i = 1; i <= 4; i++) {
      now = new Date(`2026-12-22T1${i}:00:00.000Z`);
      await keepDraft(person, { id: ID, kind: "journeys", parts: [p("s", `Draft ${i}`)], made: stamp("journeys") }, deps());
      await pairDraft(person, { id: ID, parts: [p("s", `Final ${i}`)], trigger: "publish" }, deps());
    }
    expect((await readDraft(person, ID, deps()))!.pairs.map((x) => x.final.parts[0]!.text)).toEqual(["Final 4", "Final 3", "Final 2"]);
  });

  it("counts kept or edited once against the stamp for a journey, and nothing for Vizzy's kinds", async () => {
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: stamp("journeys") }, deps());
    await pairDraft(person, { id: ID, parts: AI, trigger: "publish" }, deps());
    expect(cell("journeys")).toEqual({ v0: { none: { kept: 1 } } });
    // A part only moved is an edit.
    now = new Date("2026-12-22T10:00:00.000Z");
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: stamp("journeys") }, deps());
    await pairDraft(person, { id: ID, parts: [...AI].reverse(), trigger: "publish" }, deps());
    expect(cell("journeys")).toEqual({ v0: { none: { kept: 1, edited: 1 } } });

    await keepDraft(vizzy, { id: "ad_lj_other", kind: "canvas.lifecycle", parts: AI, made: stamp("canvas.lifecycle") }, deps());
    expect(await pairDraft(person, { id: "ad_lj_other", parts: AI, trigger: "publish" }, deps())).not.toBeNull();
    expect(cell("canvas.lifecycle")).toBeUndefined();
  });

  it("pairs nothing with the switch off or no record, and never throws", async () => {
    expect(await pairDraft(person, { id: "ad_lj_none", parts: AI, trigger: "publish" }, deps())).toBeNull();
    await keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: null }, deps());
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(await pairDraft(person, { id: ID, parts: AI, trigger: "publish" }, deps())).toBeNull();
    const broken = { collection: () => { throw new Error("down"); } } as unknown as FakeFirestore;
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    await expect(pairDraft(person, { id: ID, parts: AI, trigger: "publish" }, { db: broken })).resolves.toBeNull();
    await expect(keepDraft(person, { id: ID, kind: "journeys", parts: AI, made: null }, { db: broken })).resolves.toBe(false);
  });
});
