import { describe, expect, it } from "vitest";
import { takeIdeaDraft } from "./ideaDrafts";
import { FakeFirestore } from "./testing/fakeFirestore";

describe("takeIdeaDraft", () => {
  it("counts a brand's day up to its limit, starts again the next, and never touches another brand's", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", { tenantName: "Acme" });
    db.seed("tenants", "ten_B", { tenantName: "Lumen" });
    expect([await takeIdeaDraft("ten_A", "2026-12-31", 2, db), await takeIdeaDraft("ten_A", "2026-12-31", 2, db), await takeIdeaDraft("ten_A", "2026-12-31", 2, db)]).toEqual([true, true, false]);
    expect(await takeIdeaDraft("ten_A", "2027-01-01", 2, db)).toBe(true);
    expect(db.raw("tenants", "ten_A")).toMatchObject({ tenantName: "Acme", ideaDrafts: { day: "2027-01-01", count: 1 } });
    expect(db.raw("tenants", "ten_B")).toEqual({ tenantName: "Lumen" });
    expect(await takeIdeaDraft("ten_gone", "2026-12-31", 2, db)).toBe(false);
  });
});
