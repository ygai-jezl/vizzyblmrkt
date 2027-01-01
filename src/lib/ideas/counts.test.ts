import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Idea, IdeaCount } from "@/lib/types/campaign";
import { addCount, countsOfIdea, NewCountSchema, removeCount } from "./counts";
import { setIdea } from "./service";
import { countLine, typedLine } from "./signalWords";
import { loadIdeaProgress } from "./steps";
import { AFTER, BISCUITS, buys, seedIdea, seedShop, THIMBLE } from "./testing/thimble";

const MARKET = { what: "Saturday market", n: 14, of: "boxes", on: "2027-02-13" };
let db: FakeFirestore;
const idea = () => (db.raw("campaigns", "dog-biscuits") as { idea: Idea }).idea;
const add = (over: object = {}, ctx = THIMBLE, nowIso = AFTER) => addCount(ctx, "dog-biscuits", { ...MARKET, ...over }, { db, nowIso });

beforeEach(() => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
  db = new FakeFirestore();
  seedIdea(db);
});
afterEach(() => vi.unstubAllEnvs());

describe("a count typed by hand", () => {
  it("says who typed it and when, and leaves the rest of the idea alone", async () => {
    const r = await add();
    expect(r).toEqual({ ok: true, counts: [{ id: expect.stringMatching(/^ic_[a-z0-9]{8}$/), ...MARKET, at: AFTER, by: "usr_wren" }] });
    expect(idea()).toEqual({ status: "testing", offer: BISCUITS, counts: (r as { counts: IdeaCount[] }).counts });
  });

  it("never holds an address for who typed it", async () => {
    await add({}, { ...THIMBLE, userId: "wren@example.com" });
    expect(idea().counts![0]!.by).toBeNull();
  });

  it("shows the newest day first, then the last typed, and takes one away", async () => {
    await add({ what: "Market" });
    await add({ what: "Fair", on: "2027-02-06" }, THIMBLE, "2027-02-14T13:00:00.000Z");
    await add({ what: "Stall" }, THIMBLE, "2027-02-14T14:00:00.000Z");
    const now = countsOfIdea(idea());
    expect(now.map((c) => c.what)).toEqual(["Stall", "Market", "Fair"]);
    const left = await removeCount(THIMBLE, "dog-biscuits", now[1]!.id, { db });
    expect(left).toMatchObject({ ok: true, counts: [{ what: "Stall" }, { what: "Fair" }] });
    // Gone already is as asked.
    expect(await removeCount(THIMBLE, "dog-biscuits", now[1]!.id, { db })).toEqual(left);
  });

  it("stays when the idea's status or lines change", async () => {
    await add();
    await setIdea(THIMBLE, "dog-biscuits", { status: "validated" }, { db });
    expect(idea()).toMatchObject({ status: "validated", counts: [{ n: 14 }] });
  });

  it("keeps up to 50, and refuses a day that hasn't come, a plain list and another brand's idea", async () => {
    for (let i = 0; i < 50; i++) expect((await add({ n: i })).ok).toBe(true);
    expect(await add()).toEqual({ ok: false, status: 400, error: "counts_full" });
    expect(idea().counts).toHaveLength(50);
    expect(await add({ on: "2027-02-16" })).toEqual({ ok: false, status: 400, error: "day_to_come" });
    const other = { ...THIMBLE, tenantId: "ten_other" };
    expect(await add({}, other)).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await removeCount(other, "dog-biscuits", idea().counts![0]!.id, { db })).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await addCount(THIMBLE, "no-such-idea", MARKET, { db, nowIso: AFTER })).toMatchObject({ error: "not_found" });
    seedIdea(db, "newsletter", { idea: { justAList: true } });
    expect(await addCount(THIMBLE, "newsletter", MARKET, { db, nowIso: AFTER })).toEqual({ ok: false, status: 400, error: "not_an_idea" });
  });

  it("takes today from somebody whose day started before ours", async () => {
    expect((await add({ on: "2027-02-15" }, THIMBLE, "2027-02-14T11:00:00.000Z")).ok).toBe(true);
    expect((await add({ on: "2027-02-15" }, THIMBLE, "2027-02-14T09:00:00.000Z")).ok).toBe(false);
  });

  it("is in no step, no percentage and no yes", async () => {
    seedShop(db);
    buys(db, "ash", 1);
    const before = await loadIdeaProgress(THIMBLE, seedIdea(db), { db });
    await add({ n: 999, of: "boxes ordered" });
    const after = await loadIdeaProgress(THIMBLE, { ...seedIdea(db), idea: idea() }, { db });
    expect(after).toEqual(before);
    expect(after!.yes!.step.people).toBe(1);
  });
});

it("takes whole numbers, real days and words that are there", () => {
  const ok = (over: object) => NewCountSchema.safeParse({ ...MARKET, ...over }).success;
  expect([ok({}), ok({ n: 0 }), ok({ n: 1_000_000 }), ok({ on: "2028-02-29" })]).toEqual([true, true, true, true]);
  for (const bad of [{ n: 1.5 }, { n: -1 }, { n: 1_000_001 }, { n: "14" }, { on: "2027-02-30" }, { on: "13 Feb" }, { on: "2027-13-01" }, { what: "  " }, { of: "" }, { what: "a".repeat(61) }, { by: "usr_x" }]) expect(ok(bad), JSON.stringify(bad)).toBe(false);
  expect(NewCountSchema.parse({ ...MARKET, what: " Saturday\n market " }).what).toBe("Saturday market");
});

it("reads as a sentence", () => {
  const now = new Date(AFTER);
  expect(countLine({ ...MARKET, n: 1400 }, now)).toBe("Saturday market, 13 Feb: 1,400 boxes");
  const c = { by: "usr_wren", at: AFTER };
  expect([typedLine(c, "usr_wren", {}, now), typedLine(c, "usr_ivy", { usr_wren: "Wren" }, now), typedLine(c, "usr_ivy", {}, now), typedLine({ ...c, by: null }, "usr_ivy", {}, now)]).toEqual([
    "Typed by you on 14 Feb.",
    "Typed by Wren on 14 Feb.",
    "Typed by Former team member on 14 Feb.",
    "Typed on 14 Feb.",
  ]);
});
