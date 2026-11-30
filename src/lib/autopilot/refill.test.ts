import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { nextUpDocId, type NextUpDoc } from "@/lib/types/autopilot";
import type { Tenant } from "@/lib/types/tenant";
import type { pickNextUp } from "@/lib/nextUp/pick";
import { createRun } from "./runs";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { saveBrandMap } from "@/lib/brandMap/store";
import { dueRefill, runAutopilot } from "./tick";

/** Next up keeps up: an emptied list gets new picks from the autopilot lane, once a day, for brands with Next up. Made-up brands. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "CREATE_ARTICLE_AUTOPILOT_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];
const EMPTIED = "2026-11-30T09:00:00.000Z";

const tenant = (id: string, granted: string[]): Tenant => ({ id, region: "us", grantedFeatures: granted, autopilot: { mode: "off" } }) as never;

async function seedNextUp(db: FakeFirestore, ctx: TenantContext, extra: Partial<NextUpDoc> = {}) {
  await forTenant(ctx, db).nextUp.create(nextUpDocId(ctx.tenantId), { picks: [], notOnMap: [], missing: [], candidates: 3, at: "2026-11-27T01:38:00.000Z", by: "schedule", refillAt: EMPTIED, ...extra } as never);
}

function setup() {
  const db = new FakeFirestore();
  const clock = { t: Date.parse("2026-11-30T10:00:00.000Z") };
  const pick = vi.fn<typeof pickNextUp>(async (ctx) => {
    const doc = (await forTenant(ctx, db).nextUp.getById(nextUpDocId(ctx.tenantId)))!;
    return { ok: true, doc };
  });
  const tick = (tenants: Tenant[], left = 90_000) =>
    runAutopilot({ deadlineMs: clock.t + left }, { db, listTenants: async () => tenants, clock: () => clock.t, pick });
  return { db, clock, pick, tick };
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "next_up");
});
afterEach(() => vi.unstubAllEnvs());

describe("refilling an empty Next up", () => {
  it("picks again for a brand with Next up, whatever its autopilot mode, once a day, leaving out questions runs hold", async () => {
    const { db, clock, pick, tick } = setup();
    await seedNextUp(db, A);
    await createRun(A, { id: "run_held", mode: "suggest", trigger: "schedule", step: "sorted", question: { questionId: "q_knee0001", text: "Why does my knee click?", subjectId: "sub_knees001", subjectName: "Knees" } }, { db, now: () => new Date(clock.t) });
    expect(await tick([tenant("ten_A", ["next_up"])])).toMatchObject({ refilled: 1 });
    expect(pick).toHaveBeenCalledTimes(1);
    const [ctx, opts, deps] = pick.mock.calls[0]!;
    expect(ctx).toMatchObject({ tenantId: "ten_A", source: "system" });
    expect(opts).toEqual({ by: "schedule", deadlineMs: clock.t + 90_000 - 5_000 });
    expect(await deps!.activeQuestionIds!(A)).toEqual(["q_knee0001"]);
    expect((await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A")))!.refilledOn).toBe("2026-11-30");
    // The stub leaves refillAt set: later the same day nothing more, the next day once again.
    clock.t += 2 * 60_000;
    expect(await tick([tenant("ten_A", ["next_up"])])).toMatchObject({ refilled: 0 });
    clock.t += 24 * 3_600_000;
    expect(await tick([tenant("ten_A", ["next_up"])])).toMatchObject({ refilled: 1 });
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it("stops saying new picks are coming only when the map was read and has no open question at all", async () => {
    const decided = (questions: Array<{ id: string; text: string }>) =>
      BrandMapDecidedSchema.parse({ identity: { name: "Acme Physio" }, subjects: questions.length ? [{ id: "sub_knees001", name: "Knees", questions: questions.map((q) => ({ ...q, intent: "other" })) }] : [] });
    const cases = [
      // Every question answered or planned: nothing will ever be picked, so the card stops promising.
      { name: "nothing open", error: "no_questions", map: decided([]), cleared: true },
      // Open questions, but runs hold them: they come free later, so it tries again tomorrow.
      { name: "only held", error: "no_questions", map: decided([{ id: "q_knee0001", text: "Why does my knee click?" }]), cleared: false },
      // The map couldn't be read just now.
      { name: "no map read", error: "no_map", map: null, cleared: false },
      { name: "out of time", error: "out_of_time", map: decided([]), cleared: false },
    ] as const;
    for (const c of cases) {
      const { db, pick, tick, clock } = setup();
      if (c.map) await saveBrandMap(A, { baseRev: 0, decided: c.map }, { db, nowMs: clock.t });
      pick.mockResolvedValueOnce({ ok: false, error: c.error });
      await seedNextUp(db, A);
      expect(await tick([tenant("ten_A", ["next_up"])])).toMatchObject({ refilled: 0 });
      const doc = await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A"));
      expect({ name: c.name, refillAt: doc!.refillAt }).toEqual({ name: c.name, refillAt: c.cleared ? null : EMPTIED });
      expect(doc!.refilledOn).toBe("2026-11-30");
    }
  });

  it("only for a brand with the next_up grant, and one brand a tick", async () => {
    const { db, pick, tick } = setup();
    await seedNextUp(db, A);
    await seedNextUp(db, B);
    await tick([tenant("ten_A", []), tenant("ten_B", ["next_up"])]);
    expect(pick.mock.calls.map(([c]) => c.tenantId)).toEqual(["ten_B"]);
    expect((await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A")))).not.toHaveProperty("refilledOn");
  });

  it("waits while the list has picks, before its time, or without 50 seconds left", async () => {
    const { db, clock, pick, tick } = setup();
    await seedNextUp(db, A, { refillAt: "2026-11-30T11:00:00.000Z" });
    await tick([tenant("ten_A", ["next_up"])]);
    await tick([tenant("ten_A", ["next_up"])], 49_000);
    clock.t = Date.parse("2026-11-30T12:00:00.000Z");
    expect(await tick([tenant("ten_A", ["next_up"])], 49_000)).toMatchObject({ refilled: 0 });
    expect(pick).not.toHaveBeenCalled();
    expect(dueRefill({ picks: [{ questionId: "q_x" } as never], refillAt: EMPTIED }, new Date(clock.t))).toBe(false);
    expect(dueRefill({ picks: [], refillAt: null }, new Date(clock.t))).toBe(false);
    expect(dueRefill({ picks: [], refillAt: EMPTIED, refilledOn: "2026-11-29" }, new Date(clock.t))).toBe(true);
  });

  it("with the switch off, or the autopilot lane off, refills nothing and says nothing of it", async () => {
    const { db, pick, tick } = setup();
    await seedNextUp(db, A);
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    expect(await tick([tenant("ten_A", ["next_up"])])).toEqual({ tenants: 0, started: 0, advanced: 0 });
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "true");
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "false");
    expect(await tick([tenant("ten_A", ["next_up"])])).toEqual({ tenants: 0, started: 0, advanced: 0 });
    expect(pick).not.toHaveBeenCalled();
  });
});
