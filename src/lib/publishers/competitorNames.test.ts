import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { watchedCompetitorSites } from "./competitorNames";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const row = (id: string, over: Record<string, unknown>) => ({ id, tenantId: "ten_A", createdAt: `2026-12-0${id.length % 9}T00:00:00.000Z`, status: "watching", ...over });

describe("the sites of the competitors a brand watches", () => {
  it("come from their websites, so one kept with its platform's whole address is still known by its own", async () => {
    const db = new FakeFirestore();
    db.seed("competitors", "cmp_a", row("cmp_a", { name: "Acme Dental", website: "https://acme-dental.squarespace.com", site: "squarespace.com" }));
    db.seed("competitors", "cmp_bb", row("cmp_bb", { name: "", website: "https://www.brightsmile.example", site: "brightsmile.example" }));
    db.seed("competitors", "cmp_ccc", row("cmp_ccc", { name: "Molar Co", site: "molar.example" }));
    db.seed("competitors", "cmp_dddd", row("cmp_dddd", { name: "No Site" }));
    db.seed("competitors", "cmp_other", { ...row("cmp_other", { name: "Elsewhere", website: "https://elsewhere.example" }), tenantId: "ten_B" });
    expect(await watchedCompetitorSites(ctx, { db })).toEqual([
      { site: "acme-dental.squarespace.com", name: "Acme Dental" },
      { site: "brightsmile.example", name: "brightsmile.example" },
      { site: "molar.example", name: "Molar Co" },
    ]);
  });

  it("are null when the list can't be read, so nothing is cited on a guess", async () => {
    expect(await watchedCompetitorSites(ctx, { db: failingFirestore(new FakeFirestore(), { collections: ["competitors"] }) })).toBeNull();
  });
});
