import { describe, expect, it } from "vitest";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { givesAway, heldBy } from "./beside";
import { approvedFigure } from "./testing/product";

const on = (day: string) => ({ from: day, to: day });
const all = (value: number, over: Partial<BrandFigure> = {}) => approvedFigure({ id: "bfg_all", kind: "signed_up", event: null, thing: null, thingKind: null, value, people: value, period: on("2026-12-20"), ...over });
const did = (value: number, over: Partial<BrandFigure> = {}) => approvedFigure({ thing: null, thingKind: null, value, people: value, ...over });

describe("two figures side by side", () => {
  it("give away a group of fewer than 10 people, whichever is said first", () => {
    for (const [a, b] of [[all(100), did(97)], [did(97), all(100)]] as const) expect(givesAway(a, b)).toBe(true);
    expect(givesAway(all(100), did(91))).toBe(true);
    expect(givesAway(all(100), did(90))).toBe(false);
    // Everyone did it: says so of each of them.
    expect(givesAway(all(100), did(100))).toBe(true);
    expect(givesAway(all(100), did(103))).toBe(false);
  });

  it("covers who is active and whom a share is out of, and not clinics or times", () => {
    expect(givesAway(all(100), did(95, { kind: "active", event: null, period: on("2026-12-20") }))).toBe(true);
    const share = (base: number) => did(38, { kind: "first_week", unit: "percent", part: 24, base });
    expect(givesAway(all(67), share(64))).toBe(true);
    expect(givesAway(all(64), share(64))).toBe(false);
    expect(givesAway(all(80), share(64))).toBe(false);
    expect(givesAway(all(100), did(97, { thing: "clinics", thingKind: "clinic" }))).toBe(false);
    expect(givesAway(all(100), did(97, { kind: "often" }))).toBe(false);
    expect(givesAway(did(100), did(97, { event: "report_shared" }))).toBe(false);
  });

  it("compares everyone signed up by the numbers, whichever day each was read", () => {
    expect(givesAway(all(140), all(141, { period: on("2027-01-02") }))).toBe(true);
    expect(givesAway(all(140), all(140, { period: on("2027-01-02") }))).toBe(false);
    expect(givesAway(all(140), all(150, { period: on("2027-01-02") }))).toBe(false);
    // Read two days before the month ended: whoever reads both takes it for 3 people all the same.
    expect(givesAway(all(100, { period: on("2026-11-28") }), did(97))).toBe(true);
    expect(givesAway(all(100, { period: on("2026-11-28") }), did(160))).toBe(false);
  });

  it("covers two shares of the same months out of different people, which say how many are gone", () => {
    const share = (base: number, over: Partial<BrandFigure> = {}) => did(38, { kind: "first_week", unit: "percent", part: 24, base, period: { from: "2026-10-01", to: "2026-11-30" }, ...over });
    expect(givesAway(share(64), share(61, { event: "report_shared" }))).toBe(true);
    expect(givesAway(share(64), share(64, { event: "report_shared" }))).toBe(false);
    expect(givesAway(share(64), share(54, { event: "report_shared" }))).toBe(false);
    expect(givesAway(share(64), share(61, { period: { from: "2026-11-01", to: "2026-12-31" } }))).toBe(false);
  });
});

describe("what holds a figure back", () => {
  const article = [{ ref: "ws_1/cp_1", title: "Empty slots", at: "2026-12-21T09:00:00.000Z" }];

  it("is one approved now, or one an article still states", () => {
    expect(heldBy(did(97), [all(100)])?.id).toBe("bfg_all");
    for (const status of ["replaced", "withdrawn"] as const) {
      expect(heldBy(did(97), [all(100, { status })])).toBeNull();
      expect(heldBy(did(97), [all(100, { status, articles: article })])?.id).toBe("bfg_all");
    }
    // The same product connected again is the same people. Another product isn't.
    expect(heldBy(did(97), [all(100, { connectionId: "pcn_two" })])?.id).toBe("bfg_all");
    expect(heldBy(did(97), [all(100, { connectionId: "pcn_two", productName: "Acme till" })])).toBeNull();
  });

  it("is a figure's own older number only while an article states it: approving the newer one replaces it", () => {
    const newer = all(141, { id: "bfg_new", period: on("2027-01-02") });
    expect(heldBy(newer, [all(140)])).toBeNull();
    expect(heldBy(newer, [all(140, { articles: article })])?.id).toBe("bfg_all");
  });
});
