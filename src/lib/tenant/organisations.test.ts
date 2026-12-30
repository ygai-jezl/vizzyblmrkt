import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import {
  ORGANISATIONS,
  ORGANISATION_CHANGES,
  OPERATOR_LABEL,
  attachBrandToOrganisation,
  dropOrganisationHold,
  ensureBrandOrganisation,
  getOrganisation,
  hasDrift,
  hasOrganisationHold,
  HOLD_MS,
  holdOrganisationId,
  isNamedByABrand,
  listBrandsWithWorkLeft,
  listOrganisations,
  makeOrganisationToLeaveFor,
  moveBrandToNewOrganisation,
  organisationDrift,
  organisationIdFor,
  organisationIsEmpty,
  organisationUserIds,
  putOffWorkLeft,
  reusableOrganisationId,
  scriptActor,
  setOrganisationCredits,
  setOrganisationName,
  setOrganisationOwners,
  setOrganisationPlan,
  settleWorkLeft,
  WORK_LOOK_AFTER_MS,
} from "./organisations";
import { getTenantById } from "./registry";
import { OrganisationChangeSchema, OrganisationSchema } from "@/lib/types/organisation";

const T0 = "2026-11-01T00:00:00.000Z";

function brand(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tenantName: "Acme",
    rootDomain: "acme.example.com",
    status: "active",
    region: "us",
    allowedOrigins: ["https://acme.example.com"],
    ownerId: "usr_owner",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function org(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "Acme",
    plan: "ultra",
    planSince: T0,
    brandIds: [],
    ownerIds: [],
    createdBy: "backfill",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

const changes = (db: FakeFirestore) => db.dump(ORGANISATION_CHANGES).map((r) => OrganisationChangeSchema.parse(r));
const kinds = (db: FakeFirestore) => changes(db).map((c) => c.kind).sort();

describe("organisations", () => {
  afterEach(() => vi.useRealTimers());

  describe("ensureBrandOrganisation", () => {
    it("creates org_<id>, links the brand, copies the plan and logs it", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());

      const res = await ensureBrandOrganisation("ten_A", { plan: "free", createdBy: "usr_maker", ownerIds: ["usr_maker"], actor: "usr_maker" }, db);

      expect(res).toEqual({ status: "created", organisationId: "org_ten_A" });
      expect(organisationIdFor("ten_A")).toBe("org_ten_A");
      const o = await getOrganisation("org_ten_A", db);
      expect(o).toMatchObject({ id: "org_ten_A", name: "Acme", plan: "free", brandIds: ["ten_A"], ownerIds: ["usr_maker"], createdBy: "usr_maker" });
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.id).toBeUndefined();
      const t = await getTenantById("ten_A", db);
      expect(t?.organisationId).toBe("org_ten_A");
      expect(t?.orgPlan).toBe("free");
      expect(kinds(db)).toEqual(["brand.joined", "organisation.created"]);
      expect(changes(db).every((c) => c.actor === "usr_maker" && c.organisationId === "org_ten_A")).toBe(true);
      expect(changes(db).find((c) => c.kind === "brand.joined")?.tenantId).toBe("ten_A");
    });

    it("leaves owners empty unless they are given (never inferred from the brand's ownerId)", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      await ensureBrandOrganisation("ten_A", { plan: "ultra", createdBy: "backfill", actor: "backfill:ops" }, db);
      expect((await getOrganisation("org_ten_A", db))?.ownerIds).toEqual([]);
      expect(changes(db).every((c) => c.actor === "backfill:ops")).toBe(true);
    });

    it("runs again with no extra writes", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      await ensureBrandOrganisation("ten_A", { plan: "ultra", createdBy: "backfill" }, db);
      const writes = [db.writeCountFor("tenants", "ten_A"), db.writeCountFor(ORGANISATIONS, "org_ten_A"), db.dump(ORGANISATION_CHANGES).length];

      expect(await ensureBrandOrganisation("ten_A", { plan: "free", createdBy: "backfill" }, db)).toEqual({ status: "exists", organisationId: "org_ten_A" });
      expect([db.writeCountFor("tenants", "ten_A"), db.writeCountFor(ORGANISATIONS, "org_ten_A"), db.dump(ORGANISATION_CHANGES).length]).toEqual(writes);
      expect((await getOrganisation("org_ten_A", db))?.plan).toBe("ultra");
    });

    it("never moves a brand that is already in another organisation", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_A", orgPlan: "pro" }));
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "pro", brandIds: ["ten_A", "ten_B"] }));

      expect(await ensureBrandOrganisation("ten_B", { plan: "free", createdBy: "usr_1" }, db)).toEqual({ status: "exists", organisationId: "org_ten_A" });
      expect(db.raw("tenants", "ten_B")?.organisationId).toBe("org_ten_A");
      expect(db.raw(ORGANISATIONS, "org_ten_B")).toBeUndefined();
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
    });

    it("reuses an empty org_<id> left by a move, on the new plan, once what is kept under it was cleared", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: [], ownerIds: ["usr_1"] }));

      // Whoever hasn't cleared it would give the brand what another one left there.
      expect(await ensureBrandOrganisation("ten_A", { plan: "pro", createdBy: "usr_maker" }, db)).toEqual({ status: "conflict", organisationId: "org_ten_A" });
      const hold = (await holdOrganisationId("org_ten_A", db))!;
      expect(await ensureBrandOrganisation("ten_A", { plan: "pro", createdBy: "usr_maker", hold }, db)).toEqual({ status: "created", organisationId: "org_ten_A" });
      const o = await getOrganisation("org_ten_A", db);
      // Who took it up chose the plan: no longer the backfill's, so --replan leaves it.
      expect(o).toMatchObject({ plan: "pro", brandIds: ["ten_A"], ownerIds: ["usr_1"], createdBy: "usr_maker", createdAt: T0 });
      expect(db.raw("tenants", "ten_A")).toMatchObject({ organisationId: "org_ten_A", orgPlan: "pro" });
      expect(kinds(db)).toEqual(["brand.joined", "plan.changed"]);
    });

    it("gives conflict when org_<id> lists other brands, and writes nothing", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_X"] }));

      expect(await ensureBrandOrganisation("ten_A", { plan: "pro", createdBy: "backfill" }, db)).toEqual({ status: "conflict", organisationId: "org_ten_A" });
      expect(db.raw("tenants", "ten_A")?.organisationId).toBeUndefined();
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.brandIds).toEqual(["ten_X"]);
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
    });

    it("gives conflict when another brand's record names org_<id>, whatever its list says, and writes nothing", async () => {
      for (const kept of [org("org_ten_A", { brandIds: [] }), { brandIds: "damaged" }, null]) {
        const db = new FakeFirestore();
        db.seed("tenants", "ten_A", brand());
        db.seed("tenants", "ten_X", brand({ organisationId: "org_ten_A" }));
        if (kept) db.seed(ORGANISATIONS, "org_ten_A", kept);
        expect(await ensureBrandOrganisation("ten_A", { plan: "free", createdBy: "backfill" }, db)).toEqual({ status: "conflict", organisationId: "org_ten_A" });
        expect((await getTenantById("ten_A", db))?.organisationId).toBeUndefined();
        expect(changes(db)).toEqual([]);
      }
    });

    it("gives conflict to who cleared it too, when another brand's record names it by then", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: [] }));
      const hold = (await holdOrganisationId("org_ten_A", db))!;
      db.seed("tenants", "ten_X", brand({ organisationId: "org_ten_A" }));
      expect(await ensureBrandOrganisation("ten_A", { plan: "free", createdBy: "usr_maker", hold }, db)).toEqual({ status: "conflict", organisationId: "org_ten_A" });
      expect((await getTenantById("ten_A", db))?.organisationId).toBeUndefined();
      expect(changes(db)).toEqual([]);
    });

    it("relinks a brand its organisation lists, on the organisation's plan", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "pro", brandIds: ["ten_A"] }));

      expect(await ensureBrandOrganisation("ten_A", { plan: "free", createdBy: "backfill" }, db)).toEqual({ status: "exists", organisationId: "org_ten_A" });
      expect(db.raw("tenants", "ten_A")).toMatchObject({ organisationId: "org_ten_A", orgPlan: "pro" });
    });

    it("says missing_brand for an unknown id, and refuses an unknown plan", async () => {
      const db = new FakeFirestore();
      expect(await ensureBrandOrganisation("ten_nope", { plan: "free", createdBy: "backfill" }, db)).toEqual({ status: "missing_brand" });
      expect(db.dump(ORGANISATIONS)).toHaveLength(0);
      db.seed("tenants", "ten_A", brand());
      await expect(ensureBrandOrganisation("ten_A", { plan: "platinum" as never, createdBy: "backfill" }, db)).rejects.toThrow(/unknown plan/);
    });
  });

  it("writes two change rows for two brands joined in the same millisecond", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    const db = new FakeFirestore();
    db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));
    db.seed("tenants", "ten_B", brand());
    db.seed("tenants", "ten_C", brand());

    expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "script:ops" }, db)).toBe("moved");
    expect(await attachBrandToOrganisation("ten_C", "org_ten_A", { actor: "script:ops" }, db)).toBe("moved");

    const joined = changes(db).filter((c) => c.kind === "brand.joined");
    expect(joined.map((c) => c.tenantId).sort()).toEqual(["ten_B", "ten_C"]);
    expect(new Set(joined.map((c) => c.at)).size).toBe(1);
    expect(db.raw(ORGANISATIONS, "org_ten_A")?.brandIds).toEqual(["ten_A", "ten_B", "ten_C"]);
  });

  describe("setOrganisationPlan", () => {
    it("puts the organisation and every brand it lists on the plan, in one transaction", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A", "ten_B"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_C", brand({ organisationId: "org_ten_C", orgPlan: "ultra" }));
      const tx = vi.spyOn(db, "runTransaction");

      const res = await setOrganisationPlan("org_ten_A", "free", "script:ops", db);

      expect(tx).toHaveBeenCalledTimes(1);
      expect(res?.organisation.plan).toBe("free");
      expect(res?.organisation.planSince).not.toBe(T0);
      expect(res?.missingBrands).toEqual([]);
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.plan).toBe("free");
      expect(db.raw("tenants", "ten_A")?.orgPlan).toBe("free");
      expect(db.raw("tenants", "ten_B")?.orgPlan).toBe("free");
      expect(db.raw("tenants", "ten_C")?.orgPlan).toBe("ultra");
      expect(db.writeCountFor("tenants", "ten_C")).toBe(0);
      const logged = changes(db);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ kind: "plan.changed", from: "ultra", to: "free", actor: "script:ops", organisationId: "org_ten_A" });
    });

    it("skips and reports a missing brand, and one that points elsewhere", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A", "ten_gone", "ten_D"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_D", brand({ organisationId: "org_ten_D", orgPlan: "ultra" }));

      const res = await setOrganisationPlan("org_ten_A", "pro", "script:ops", db);

      expect(res?.missingBrands).toEqual(["ten_gone"]);
      expect(res?.unlinkedBrands).toEqual(["ten_D"]);
      expect(db.raw("tenants", "ten_A")?.orgPlan).toBe("pro");
      expect(db.raw("tenants", "ten_D")?.orgPlan).toBe("ultra");
      expect(db.raw("tenants", "ten_gone")).toBeUndefined();
    });

    it("repairs the copies and logs nothing when the plan is the same", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "pro", brandIds: ["ten_A"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "free" }));

      const res = await setOrganisationPlan("org_ten_A", "pro", "script:ops", db);

      expect(res?.organisation.planSince).toBe(T0);
      expect(db.raw("tenants", "ten_A")?.orgPlan).toBe("pro");
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
    });

    it("returns null for a missing organisation", async () => {
      const db = new FakeFirestore();
      expect(await setOrganisationPlan("org_nope", "pro", "script:ops", db)).toBeNull();
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
    });
  });

  describe("attachBrandToOrganisation", () => {
    it("moves a brand: the old organisation loses it and is kept, the new one gains it and its plan", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "pro", brandIds: ["ten_A"] }));
      db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { plan: "ultra", brandIds: ["ten_B"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "pro" }));
      db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_B", orgPlan: "ultra" }));

      expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "script:ops", maxBrands: 3 }, db)).toBe("moved");

      expect(db.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: [] });
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.brandIds).toEqual(["ten_A", "ten_B"]);
      expect(db.raw("tenants", "ten_B")).toMatchObject({ organisationId: "org_ten_A", orgPlan: "pro" });
      const logged = changes(db);
      expect(logged.find((c) => c.kind === "brand.left")).toMatchObject({ organisationId: "org_ten_B", tenantId: "ten_B", to: "org_ten_A" });
      expect(logged.find((c) => c.kind === "brand.joined")).toMatchObject({ organisationId: "org_ten_A", tenantId: "ten_B", from: "org_ten_B" });
      expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "script:ops" }, db)).toBe("already");
    });

    it("refuses at the brands allowance with no writes", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "free", brandIds: ["ten_A"] }));
      db.seed("tenants", "ten_B", brand());

      expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "script:ops", maxBrands: 1 }, db)).toBe("full");
      expect(db.writeCountFor(ORGANISATIONS, "org_ten_A")).toBe(0);
      expect(db.writeCountFor("tenants", "ten_B")).toBe(0);
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
    });

    it("says missing for an unknown brand or organisation", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_B", brand());
      expect(await attachBrandToOrganisation("ten_B", "org_nope", { actor: "script:ops" }, db)).toBe("missing");
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));
      expect(await attachBrandToOrganisation("ten_nope", "org_ten_A", { actor: "script:ops" }, db)).toBe("missing");
    });

    describe("with Bring in's guards (Connectors 3 group 4)", () => {
      function seeded() {
        const db = new FakeFirestore();
        db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A"] }));
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { plan: "enterprise", brandIds: ["ten_B"] }));
        db.seed(ORGANISATIONS, "org_ten_C", org("org_ten_C", { plan: "free", brandIds: [] }));
        db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
        db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_B", orgPlan: "enterprise" }));
        return db;
      }
      const noWrites = (db: FakeFirestore) => {
        expect(db.writeCountFor(ORGANISATIONS, "org_ten_A")).toBe(0);
        expect(db.writeCountFor(ORGANISATIONS, "org_ten_B")).toBe(0);
        expect(db.writeCountFor("tenants", "ten_B")).toBe(0);
        expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
      };

      it("refuses a brand that moved since the owners were checked, with no writes", async () => {
        const db = seeded();
        expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "usr_priya", expectFrom: "org_ten_C" }, db)).toBe("changed");
        noWrites(db);
      });

      it("refuses as narrower, judged on the brand and the target's plan inside the transaction, with no writes", async () => {
        const db = seeded();
        const seen: Array<[string, string]> = [];
        const narrower = (b: { id: string }, plan: string) => {
          seen.push([b.id, plan]);
          return plan !== "enterprise";
        };
        expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "usr_priya", expectFrom: "org_ten_B", narrower }, db)).toBe("narrower");
        expect(seen).toEqual([["ten_B", "ultra"]]);
        noWrites(db);
      });

      it("counts a brand record that doesn't read as narrower", async () => {
        const db = seeded();
        db.seed("tenants", "ten_B", { organisationId: "org_ten_B", tenantName: 7 });
        expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "usr_priya", expectFrom: "org_ten_B", narrower: () => false }, db)).toBe("narrower");
      });

      it("moves when the brand is still where the owners were checked and nothing narrows", async () => {
        const db = seeded();
        expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "usr_priya", expectFrom: "org_ten_B", narrower: () => false, maxBrands: 3 }, db)).toBe("moved");
        expect(db.raw("tenants", "ten_B")).toMatchObject({ organisationId: "org_ten_A", orgPlan: "ultra" });
        expect(db.raw(ORGANISATIONS, "org_ten_B")?.brandIds).toEqual([]);
        expect(changes(db).find((c) => c.kind === "brand.joined")).toMatchObject({ organisationId: "org_ten_A", tenantId: "ten_B", from: "org_ten_B", actor: "usr_priya" });
      });
    });
  });

  describe("setOrganisationCredits", () => {
    it("sets an organisation's own AI credits a month and takes them off again, each change logged", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A"] }));
      expect(await setOrganisationCredits("org_ten_A", 2600, "script:ops", db)).toMatchObject({ aiCreditsOverride: 2600 });
      expect((await getOrganisation("org_ten_A", db))?.aiCreditsOverride).toBe(2600);
      // The same again: no write, no row.
      await setOrganisationCredits("org_ten_A", 2600, "script:ops", db);
      expect(await setOrganisationCredits("org_ten_A", null, "script:ops", db)).not.toHaveProperty("aiCreditsOverride");
      expect(db.raw(ORGANISATIONS, "org_ten_A")).not.toHaveProperty("aiCreditsOverride");
      expect(changes(db).map((c) => [c.kind, c.from, c.to, c.actor])).toEqual([
        ["credits.changed", "plan", "2600", "script:ops"],
        ["credits.changed", "2600", "plan", "script:ops"],
      ]);
      expect(await setOrganisationCredits("org_nope", 10, "script:ops", db)).toBeNull();
      await expect(setOrganisationCredits("org_ten_A", -1, "script:ops", db)).rejects.toThrow();
      await expect(setOrganisationCredits("org_ten_A", 1.5, "script:ops", db)).rejects.toThrow();
    });
  });

  describe("a brand that leaves this month (AI credits)", () => {
    const credits = () => {
      vi.stubEnv("USAGE_METER_ENABLED", "true");
      vi.stubEnv("PLANS_ENABLED", "true");
      vi.stubEnv("AI_CREDITS_ENABLED", "true");
    };
    const world = () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A", "ten_B"], formerBrands: [{ brandId: "ten_Z", region: "us", month: "2020-01" }] }));
      db.seed(ORGANISATIONS, "org_ten_C", org("org_ten_C", { plan: "ultra", brandIds: ["ten_C"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_B", brand({ tenantName: "Beta", region: "eu", organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_C", brand({ organisationId: "org_ten_C", orgPlan: "ultra" }));
      return db;
    };
    afterEach(() => vi.unstubAllEnvs());

    it("is kept on the organisation it leaves, in the same transaction, with only this month's", async () => {
      credits();
      const month = new Date().toISOString().slice(0, 7);
      const db = world();
      expect(await attachBrandToOrganisation("ten_B", "org_ten_C", { actor: "script:ops" }, db)).toBe("moved");
      // Its name as it is when it leaves: a later rename by its new organisation never reaches this one.
      expect((await getOrganisation("org_ten_A", db))?.formerBrands).toEqual([{ brandId: "ten_B", region: "eu", month, name: "Beta" }]);
      const out = world();
      expect((await moveBrandToNewOrganisation("ten_B", { plan: "pro", actor: "script:ops" }, out))?.moved).toBe(true);
      expect((await getOrganisation("org_ten_A", out))?.formerBrands).toEqual([{ brandId: "ten_B", region: "eu", month, name: "Beta" }]);
    });

    it("keeps an organisation's agreed AI credits when a brand takes it up again, and its former brands only for the owners who had them", async () => {
      credits();
      const month = new Date().toISOString().slice(0, 7);
      const left = [{ brandId: "ten_X", region: "us", month, name: "Xeno" }];
      const world2 = () => {
        const db = world();
        // org_ten_B, emptied when Beta was combined into Acme's, had 2,600 a month agreed and a brand that left this month.
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { plan: "ultra", ownerIds: ["usr_1"], aiCreditsOverride: 2600, formerBrands: left }));
        return db;
      };
      const kept = world2();
      expect(await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "script:ops", takeUp: "org_ten_B" }, kept)).toMatchObject({ organisationId: "org_ten_B", moved: true });
      expect(await getOrganisation("org_ten_B", kept)).toMatchObject({ aiCreditsOverride: 2600, formerBrands: left, ownerIds: ["usr_1"] });
      // Taken up by someone who wasn't an owner: the agreement stays with the organisation, its former brands don't.
      const fresh = world2();
      await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "script:ops", takeUp: "org_ten_B", ownerIds: ["usr_new"] }, fresh);
      const taken = await getOrganisation("org_ten_B", fresh);
      expect(taken).toMatchObject({ aiCreditsOverride: 2600, ownerIds: ["usr_new"] });
      expect(taken?.formerBrands).toBeUndefined();
      // Nothing changed hands, so nothing about credits is logged.
      expect(changes(kept).map((c) => c.kind)).not.toContain("credits.changed");

      // The same for a brand given its own organisation again by the backfill.
      const back = world2();
      back.seed("tenants", "ten_B", brand({ tenantName: "Beta", region: "eu" }));
      back.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A"] }));
      const hold = (await holdOrganisationId("org_ten_B", back))!;
      expect(await ensureBrandOrganisation("ten_B", { plan: "ultra", createdBy: "backfill", hold }, back)).toEqual({ status: "created", organisationId: "org_ten_B" });
      expect(await getOrganisation("org_ten_B", back)).toMatchObject({ aiCreditsOverride: 2600, formerBrands: left });
    });

    it("writes nothing new while AI credits are off", async () => {
      const db = world();
      expect(await attachBrandToOrganisation("ten_B", "org_ten_C", { actor: "script:ops" }, db)).toBe("moved");
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.formerBrands).toEqual([{ brandId: "ten_Z", region: "us", month: "2020-01" }]);
    });
  });

  describe("moveBrandToNewOrganisation", () => {
    it("splits a brand out into its own empty org_<id>, keeping the one it leaves", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A", "ten_B"] }));
      db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { plan: "ultra", brandIds: [] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_B", brand({ tenantName: "Beta", organisationId: "org_ten_A", orgPlan: "ultra" }));

      expect(await moveBrandToNewOrganisation("ten_B", { plan: "pro", actor: "script:ops" }, db)).toEqual({ organisationId: "org_ten_B", moved: true });

      expect(db.raw(ORGANISATIONS, "org_ten_A")?.brandIds).toEqual(["ten_A"]);
      // org_ten_B was the backfill's; the operator chose this plan, so --replan must leave it.
      expect(await getOrganisation("org_ten_B", db)).toMatchObject({ name: "Beta", plan: "pro", brandIds: ["ten_B"], createdBy: "script:ops", createdAt: T0 });
      expect(db.raw("tenants", "ten_B")).toMatchObject({ organisationId: "org_ten_B", orgPlan: "pro" });
      expect(kinds(db)).toEqual(["brand.joined", "brand.left", "plan.changed"]);
    });

    it("makes a suffixed id when org_<id> lists other brands", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A", "ten_B"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
      db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));

      const res = await moveBrandToNewOrganisation("ten_A", { plan: "free", actor: "script:ops" }, db);

      expect(res?.organisationId).toMatch(/^org_ten_A_[a-z0-9]{6}$/);
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.brandIds).toEqual(["ten_B"]);
      expect(await getOrganisation(res!.organisationId, db)).toMatchObject({ plan: "free", brandIds: ["ten_A"], createdBy: "script:ops" });
      expect(db.raw("tenants", "ten_A")).toMatchObject({ organisationId: res!.organisationId, orgPlan: "free" });
      expect(kinds(db)).toEqual(["brand.joined", "brand.left", "organisation.created"]);
    });

    describe("with Move out's guards (Connectors 3 group 4)", () => {
      function seeded() {
        const db = new FakeFirestore();
        db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { plan: "ultra", brandIds: ["ten_A", "ten_B"], ownerIds: ["usr_old", "usr_priya"] }));
        db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));
        db.seed("tenants", "ten_B", brand({ tenantName: "Beta", organisationId: "org_ten_A", orgPlan: "ultra" }));
        return db;
      }

      it("leaves a brand that moved since the owners were checked where it is, with no writes", async () => {
        const db = seeded();
        expect(await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", ownerIds: ["usr_priya"], expectFrom: "org_ten_C", takeUp: null }, db)).toEqual({ organisationId: "org_ten_A", moved: false, changed: true });
        expect(db.writeCountFor("tenants", "ten_B")).toBe(0);
        expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
      });

      it("passes over an empty org_<id> it wasn't told it may take up, for a new id", async () => {
        const db = seeded();
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { brandIds: [], ownerIds: ["usr_old"] }));
        const res = await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", ownerIds: ["usr_priya"], expectFrom: "org_ten_A", takeUp: null }, db);
        expect(res?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        expect(db.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: [], ownerIds: ["usr_old"] });
        expect(await getOrganisation(res!.organisationId, db)).toMatchObject({ plan: "ultra", brandIds: ["ten_B"], ownerIds: ["usr_priya"] });
      });

      it("takes up the empty org_<id> it was told it may, with the mover as its only owner", async () => {
        const db = seeded();
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { brandIds: [], ownerIds: ["usr_old"] }));
        expect(await reusableOrganisationId("ten_B", db)).toBe("org_ten_B");
        const res = await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", ownerIds: ["usr_priya"], expectFrom: "org_ten_A", takeUp: "org_ten_B" }, db);
        expect(res).toEqual({ organisationId: "org_ten_B", moved: true });
        expect(await getOrganisation("org_ten_B", db)).toMatchObject({ brandIds: ["ten_B"], ownerIds: ["usr_priya"] });
        expect(db.raw(ORGANISATIONS, "org_ten_A")).toMatchObject({ brandIds: ["ten_A"], ownerIds: ["usr_old", "usr_priya"] });
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
      });

      it("finds no id to take up while a brand's record names it, so what is kept there is never cleared", async () => {
        // Its own organisation, whose list was damaged: its Work is still kept under it.
        const db = new FakeFirestore();
        db.seed("tenants", "ten_B", brand({ organisationId: "org_ten_B", orgPlan: "pro" }));
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { brandIds: [] }));
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
        expect(await organisationIsEmpty("org_ten_B", db)).toBe(false);
        // So it moves to a new one, for its Work to be taken along to.
        const moved = await moveBrandToNewOrganisation("ten_B", { plan: "pro", actor: "script:ops", takeUp: null }, db);
        expect(moved?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        // Nobody names the old one now.
        expect(await organisationIsEmpty("org_ten_B", db)).toBe(true);
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { brandIds: [] }));
        expect(await reusableOrganisationId("ten_B", db)).toBe("org_ten_B");
        // Another brand's record is reason enough.
        db.seed("tenants", "ten_X", brand({ organisationId: "org_ten_B" }));
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
      });

      it("finds no id to take up in the 5 minutes after a brand left it, when a move of it to there may still be writing", async () => {
        const db = seeded();
        vi.useFakeTimers({ now: new Date("2026-11-20T10:00:00.000Z"), toFake: ["Date"] });
        const out = () => moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", expectFrom: "org_ten_A", takeUp: null }, db);
        expect(await out()).toEqual({ organisationId: "org_ten_B", moved: true });
        expect(await attachBrandToOrganisation("ten_B", "org_ten_A", { actor: "usr_priya" }, db)).toBe("moved");
        vi.setSystemTime(Date.now() + WORK_LOOK_AFTER_MS - 1);
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
        vi.setSystemTime(Date.now() + 1);
        expect(await reusableOrganisationId("ten_B", db)).toBe("org_ten_B");
        // One whose record doesn't say when is as good as one left long ago.
        db.seed(ORGANISATIONS, "org_ten_B", { ...org("org_ten_B"), updatedAt: undefined });
        expect(await reusableOrganisationId("ten_B", db)).toBe("org_ten_B");
      });

      it("finds no id to take up when org_<id> is absent, lists brands or is going with one that is being deleted", async () => {
        const db = seeded();
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
        expect(await reusableOrganisationId("ten_A", db)).toBeNull();
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { closingFor: "ten_C" }));
        expect(await reusableOrganisationId("ten_B", db)).toBeNull();
        expect((await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", expectFrom: "org_ten_A", takeUp: null }, db))?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
      });

      it.each([
        ["as Move out does", { takeUp: null }],
        ["as an operator's own call does", {}],
      ])("passes over an id that another brand's record names when its own record is lost, %s", async (_how, opts) => {
        // Gamma is in Beta's first organisation by its own record, and its Work is kept under that id.
        const db = seeded();
        db.seed("tenants", "ten_C", brand({ tenantName: "Gamma", organisationId: "org_ten_B" }));
        const res = await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", ...opts }, db);
        expect(res?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        expect(db.raw(ORGANISATIONS, "org_ten_B")).toBeUndefined();
      });

      it("passes it over when the brand's own record names it too", async () => {
        const db = seeded();
        for (const id of ["ten_B", "ten_C"]) db.seed("tenants", id, brand({ organisationId: "org_ten_B" }));
        expect(await isNamedByABrand("org_ten_B", db, "ten_B")).toBe(true);
        expect((await moveBrandToNewOrganisation("ten_B", { plan: "ultra", actor: "usr_priya", takeUp: null }, db))?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
      });
    });

    describe("one at a time takes an empty id up again", () => {
      const MIN = 60_000;
      const priya = { plan: "ultra" as const, actor: "usr_priya", ownerIds: ["usr_priya"], expectFrom: "org_ten_A", takeUp: "org_ten_B" };
      /** Beta is in Acme's organisation, and its own first one is empty. */
      function seeded() {
        vi.useFakeTimers({ now: new Date(T0) });
        const db = new FakeFirestore();
        db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A", "ten_B"] }));
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B"));
        db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A" }));
        db.seed("tenants", "ten_B", brand({ tenantName: "Beta", organisationId: "org_ten_A" }));
        return db;
      }
      const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

      it("gives the first to ask a hold, and nobody else one until it is dropped or has run out", async () => {
        const db = seeded();
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        expect(await hasOrganisationHold("org_ten_B", hold, db)).toBe(true);
        expect(await holdOrganisationId("org_ten_B", db)).toBeNull();
        // Only its own hold can be dropped.
        await dropOrganisationHold("org_ten_B", "somebody else's", db);
        expect(await holdOrganisationId("org_ten_B", db)).toBeNull();
        await dropOrganisationHold("org_ten_B", hold, db);
        expect(db.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");

        const second = (await holdOrganisationId("org_ten_B", db))!;
        later(HOLD_MS - 1);
        expect(await holdOrganisationId("org_ten_B", db)).toBeNull();
        later(1);
        const third = (await holdOrganisationId("org_ten_B", db))!;
        expect(new Set([hold, second, third]).size).toBe(3);
        expect([await hasOrganisationHold("org_ten_B", second, db), await hasOrganisationHold("org_ten_B", third, db)]).toEqual([false, true]);
      });

      it("gives none on an id that isn't empty, isn't there, or goes with a brand that is being deleted", async () => {
        const db = seeded();
        expect(await holdOrganisationId("org_ten_A", db)).toBeNull();
        expect(await holdOrganisationId("org_ten_nope", db)).toBeNull();
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { closingFor: "ten_C" }));
        expect(await holdOrganisationId("org_ten_B", db)).toBeNull();
        // Its list is damaged: a brand's own record names it all the same.
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B"));
        db.seed("tenants", "ten_C", brand({ organisationId: "org_ten_B" }));
        expect(await holdOrganisationId("org_ten_B", db)).toBeNull();
        expect(db.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");
        // A brand joins just after the brands' own records were looked through.
        const joined = seeded();
        joined.onBeforeCommit = async () => void (await attachBrandToOrganisation("ten_A", "org_ten_B", { actor: "script:ops" }, joined));
        expect(await holdOrganisationId("org_ten_B", joined)).toBeNull();
        expect(joined.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: ["ten_A"] });
        expect(joined.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");
      });

      it("takes it up with that hold, which is gone then", async () => {
        const db = seeded();
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        expect(await moveBrandToNewOrganisation("ten_B", { ...priya, hold }, db)).toEqual({ organisationId: "org_ten_B", moved: true });
        expect(db.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");
        expect(await hasOrganisationHold("org_ten_B", hold, db)).toBe(false);
      });

      it("passes over one that somebody else holds, or has taken over meanwhile, for a new id", async () => {
        const held = seeded();
        const theirs = await holdOrganisationId("org_ten_B", held);
        expect((await moveBrandToNewOrganisation("ten_B", { ...priya, takeUp: undefined }, held))?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        expect(held.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: [], clearing: { hold: theirs } });

        const over = seeded();
        const mine = (await holdOrganisationId("org_ten_B", over))!;
        later(HOLD_MS);
        await holdOrganisationId("org_ten_B", over);
        expect((await moveBrandToNewOrganisation("ten_B", { ...priya, hold: mine }, over))?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
      });

      it("still takes it up when its own hold has run out and nobody else has asked", async () => {
        const db = seeded();
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        later(HOLD_MS + MIN);
        expect(await moveBrandToNewOrganisation("ten_B", { ...priya, hold }, db)).toEqual({ organisationId: "org_ten_B", moved: true });
      });

      it("gives a brand without one its organisation only to the caller who cleared it", async () => {
        const db = seeded();
        db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));
        db.seed("tenants", "ten_B", brand({ tenantName: "Beta" }));
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        const given = (o: { hold?: string }) => ensureBrandOrganisation("ten_B", { plan: "free", createdBy: "usr_priya", ...o }, db);
        expect(await given({})).toEqual({ status: "conflict", organisationId: "org_ten_B" });
        expect(await given({ hold: "an older one" })).toEqual({ status: "conflict", organisationId: "org_ten_B" });
        expect(db.raw("tenants", "ten_B")).not.toHaveProperty("organisationId");
        expect(await given({ hold })).toEqual({ status: "created", organisationId: "org_ten_B" });
        expect(db.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");
      });

      it("lets no brand join it meanwhile, and one with brands in it is never held", async () => {
        const db = seeded();
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        expect(await attachBrandToOrganisation("ten_A", "org_ten_B", { actor: "script:ops" }, db)).toBe("held");
        expect(db.raw("tenants", "ten_A")).toMatchObject({ organisationId: "org_ten_A" });
        await dropOrganisationHold("org_ten_B", hold, db);
        expect(await attachBrandToOrganisation("ten_A", "org_ten_B", { actor: "script:ops" }, db)).toBe("moved");
        // What an earlier version, or a damaged record, left on one that is in use stands in nobody's way.
        Object.assign(db.raw(ORGANISATIONS, "org_ten_B")!, { clearing: { hold: "left over", until: "2999-01-01T00:00:00.000Z" } });
        expect(await attachBrandToOrganisation("ten_B", "org_ten_B", { actor: "script:ops" }, db)).toBe("moved");
      });

      it("ends a hold that ran out when a brand joins, so whoever is still clearing finds that it isn't theirs", async () => {
        const db = seeded();
        const hold = (await holdOrganisationId("org_ten_B", db))!;
        later(HOLD_MS);
        expect(await attachBrandToOrganisation("ten_A", "org_ten_B", { actor: "script:ops" }, db)).toBe("moved");
        expect(await hasOrganisationHold("org_ten_B", hold, db)).toBe(false);
        expect(db.raw(ORGANISATIONS, "org_ten_B")).not.toHaveProperty("clearing");
      });

      it("reads a damaged hold as none", async () => {
        const db = seeded();
        Object.assign(db.raw(ORGANISATIONS, "org_ten_B")!, { clearing: { hold: 5 } });
        expect((await getOrganisation("org_ten_B", db))?.clearing).toBeUndefined();
        expect(await holdOrganisationId("org_ten_B", db)).toEqual(expect.any(String));
      });
    });

    describe("for a brand that is being deleted (Work task 81)", () => {
      const going = { status: "suspended", stoppedAt: T0, deletingAt: "2026-11-02T00:00:00.000Z" };
      const ops = { plan: "free", actor: "script:ops" } as const;
      function seeded() {
        const db = new FakeFirestore();
        db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A", "ten_B"] }));
        db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A" }));
        db.seed("tenants", "ten_B", brand({ tenantName: "Beta", organisationId: "org_ten_A", ...going }));
        return db;
      }

      it("makes one for it to leave for, empty, found again by its id, that nobody else can join or take up", async () => {
        const db = seeded();
        const made = await makeOrganisationToLeaveFor("ten_B", "script:ops", db);
        expect(made).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        expect(await getOrganisation(made, db)).toMatchObject({ name: "Beta", plan: "free", brandIds: [], ownerIds: [], closingFor: "ten_B" });
        expect(changes(db)).toEqual([expect.objectContaining({ organisationId: made, kind: "organisation.created", tenantId: "ten_B", actor: "script:ops" })]);
        // It is still where it was.
        expect([db.raw("tenants", "ten_B")?.organisationId, db.raw(ORGANISATIONS, "org_ten_A")?.brandIds]).toEqual(["org_ten_A", ["ten_A", "ten_B"]]);
        expect(await attachBrandToOrganisation("ten_A", made, { actor: "script:ops" }, db)).toBe("going");
        // Only for one whose deletion has begun.
        await expect(makeOrganisationToLeaveFor("ten_A", "script:ops", db)).rejects.toThrow(/never began/);
        await expect(makeOrganisationToLeaveFor("ten_nope", "script:ops", db)).rejects.toThrow(/never began/);
      });

      it("moves it there, and closes whichever one it goes to", async () => {
        const db = seeded();
        const made = await makeOrganisationToLeaveFor("ten_B", "script:ops", db);
        expect(await moveBrandToNewOrganisation("ten_B", { ...ops, takeUp: made, toDelete: true }, db)).toEqual({ organisationId: made, moved: true });
        expect(db.raw(ORGANISATIONS, made)).toMatchObject({ brandIds: ["ten_B"], closingFor: "ten_B" });
        expect(db.raw(ORGANISATIONS, "org_ten_A")).toMatchObject({ brandIds: ["ten_A"] });
        expect(db.raw(ORGANISATIONS, "org_ten_A")).not.toHaveProperty("closingFor");

        // Its first one, open until now.
        const again = seeded();
        again.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B"));
        expect(await moveBrandToNewOrganisation("ten_B", { ...ops, takeUp: "org_ten_B", toDelete: true }, again)).toEqual({ organisationId: "org_ten_B", moved: true });
        expect(again.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: ["ten_B"], closingFor: "ten_B" });
      });

      it("never takes up one that goes with another brand, or this one's own for anything but its deletion", async () => {
        const db = seeded();
        db.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { closingFor: "ten_C" }));
        const res = await moveBrandToNewOrganisation("ten_B", { ...ops, takeUp: "org_ten_B", toDelete: true }, db);
        expect(res?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
        expect(db.raw(ORGANISATIONS, "org_ten_B")).toMatchObject({ brandIds: [], closingFor: "ten_C" });

        // A brand that isn't going, whose first one says it goes with that same brand.
        const odd = seeded();
        Object.assign(odd.raw("tenants", "ten_B")!, { deletingAt: undefined });
        odd.seed(ORGANISATIONS, "org_ten_B", org("org_ten_B", { closingFor: "ten_B" }));
        expect((await moveBrandToNewOrganisation("ten_B", ops, odd))?.organisationId).toMatch(/^org_ten_B_[a-z0-9]{6}$/);
      });
    });

    it("makes the record of a brand's own organisation again when that was lost, under the same id", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "pro" }));
      expect(await moveBrandToNewOrganisation("ten_A", { plan: "pro", actor: "script:ops" }, db)).toEqual({ organisationId: "org_ten_A", moved: true });
      expect(db.raw(ORGANISATIONS, "org_ten_A")).toMatchObject({ brandIds: ["ten_A"], plan: "pro" });
    });

    it("leaves a brand that is already alone where it is, and gives null for an unknown brand", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra" }));

      expect(await moveBrandToNewOrganisation("ten_A", { plan: "free", actor: "script:ops" }, db)).toEqual({ organisationId: "org_ten_A", moved: false });
      expect(db.dump(ORGANISATION_CHANGES)).toHaveLength(0);
      expect(await moveBrandToNewOrganisation("ten_nope", { plan: "free", actor: "script:ops" }, db)).toBeNull();
    });
  });

  describe("the note a move puts on a brand's record of what it left (workLeft)", () => {
    const at = (minute: number) => `2026-11-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
    const noteOf = async (db: FakeFirestore, id = "ten_A") => (await getTenantById(id, db))!.workLeft;
    function world(over: Record<string, unknown> = {}) {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand({ organisationId: "org_ten_A", orgPlan: "ultra", ...over }));
      db.seed(ORGANISATIONS, "org_group", org("org_group", { brandIds: ["ten_B"] }));
      db.seed(ORGANISATIONS, "org_other", org("org_other", { brandIds: ["ten_C"] }));
      vi.useFakeTimers({ now: new Date(at(0)) });
      return db;
    }
    function withItsOwn() {
      const db = world();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));
      return db;
    }

    it("names the organisation it left, and says to look there 5 minutes on", async () => {
      const db = withItsOwn();
      expect(await attachBrandToOrganisation("ten_A", "org_group", { actor: "usr_owner" }, db)).toBe("moved");
      expect(await noteOf(db)).toEqual({ from: [{ organisationId: "org_ten_A", at: at(0) }], nextAt: at(5) });
    });

    it("names the id a brand with no organisation kept its Work under, but not when it joins that one", async () => {
      const db = world({ organisationId: undefined });
      expect(await attachBrandToOrganisation("ten_A", "org_group", { actor: "script:ops" }, db)).toBe("moved");
      expect((await noteOf(db))!.from).toEqual([{ organisationId: "org_ten_A", at: at(0) }]);

      const own = world({ organisationId: undefined });
      own.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A"));
      expect(await attachBrandToOrganisation("ten_A", "org_ten_A", { actor: "script:ops" }, own)).toBe("moved");
      expect(own.raw("tenants", "ten_A")).not.toHaveProperty("workLeft");
    });

    it("is written by a move to an organisation of its own too, from the screen or by an operator, and for a brand that had none", async () => {
      const notedBy = async (db: FakeFirestore, opts: Partial<Parameters<typeof moveBrandToNewOrganisation>[1]>) => {
        expect(await moveBrandToNewOrganisation("ten_A", { plan: "ultra", actor: "usr_owner", ...opts }, db)).toMatchObject({ moved: true });
        return noteOf(db);
      };
      const from = (organisationId: string) => ({ from: [{ organisationId, at: at(0) }], nextAt: at(5) });
      const inGroup = () => {
        const db = world({ organisationId: "org_group" });
        db.seed(ORGANISATIONS, "org_group", org("org_group", { brandIds: ["ten_B", "ten_A"] }));
        return db;
      };
      expect(await notedBy(inGroup(), { takeUp: null, expectFrom: "org_group", ownerIds: ["usr_owner"] })).toEqual(from("org_group"));
      expect(await notedBy(inGroup(), {})).toEqual(from("org_group"));
      // Its Work was kept under its first id, which it isn't given: somebody else has it.
      const none = world({ organisationId: undefined });
      none.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_X"] }));
      expect(await notedBy(none, { takeUp: null })).toEqual(from("org_ten_A"));
    });

    it("keeps an earlier one that wasn't looked through yet, and drops the one the brand is back in", async () => {
      const db = withItsOwn();
      await attachBrandToOrganisation("ten_A", "org_group", { actor: "usr_owner" }, db);
      vi.setSystemTime(new Date(at(1)));
      await attachBrandToOrganisation("ten_A", "org_other", { actor: "usr_owner" }, db);
      const [own, group] = [{ organisationId: "org_ten_A", at: at(0) }, { organisationId: "org_group", at: at(1) }];
      expect(await noteOf(db)).toEqual({ from: [own, group], nextAt: at(6) });
      vi.setSystemTime(new Date(at(2)));
      expect(await moveBrandToNewOrganisation("ten_A", { plan: "ultra", actor: "usr_owner", takeUp: "org_ten_A" }, db)).toEqual({ organisationId: "org_ten_A", moved: true });
      expect(await noteOf(db)).toEqual({ from: [group, { organisationId: "org_other", at: at(2) }], nextAt: at(7) });
    });

    it("lists the organisation it left once, as of now, when it names that one already", async () => {
      const db = withItsOwn();
      db.raw("tenants", "ten_A")!.workLeft = { from: [{ organisationId: "org_ten_A", at: "2026-11-01T00:00:00.000Z" }], nextAt: "2026-11-01T00:05:00.000Z" };
      await attachBrandToOrganisation("ten_A", "org_group", { actor: "usr_owner" }, db);
      expect(await noteOf(db)).toEqual({ from: [{ organisationId: "org_ten_A", at: at(0) }], nextAt: at(5) });
    });

    it("isn't written when the brand stays where it is, or is being deleted", async () => {
      const db = world({ organisationId: "org_group" });
      // Only its organisation's list lacked it.
      expect(await attachBrandToOrganisation("ten_A", "org_group", { actor: "script:ops" }, db)).toBe("moved");
      expect(await attachBrandToOrganisation("ten_A", "org_group", { actor: "script:ops" }, db)).toBe("already");
      expect(db.raw("tenants", "ten_A")).not.toHaveProperty("workLeft");
      Object.assign(db.raw("tenants", "ten_A")!, { status: "suspended", stoppedAt: T0, deletingAt: at(0) });
      const home = await makeOrganisationToLeaveFor("ten_A", "script:ops", db);
      expect(await moveBrandToNewOrganisation("ten_A", { plan: "free", actor: "script:ops", takeUp: home, toDelete: true }, db)).toEqual({ organisationId: home, moved: true });
      expect(db.raw("tenants", "ten_A")).not.toHaveProperty("workLeft");
    });

    describe("once they were looked through", () => {
      const own = { organisationId: "org_ten_A", at: at(0) };
      const group = { organisationId: "org_group", at: at(1) };
      const settled = (db: FakeFirestore, o: Partial<Parameters<typeof settleWorkLeft>[1]>) => settleWorkLeft("ten_A", { through: [], broughtTo: "org_other", nextAt: at(40), now: at(10), ...o }, db);
      const noted = (over: Record<string, unknown> = {}) => world({ organisationId: "org_other", workLeft: { from: [own, group], nextAt: at(6) }, ...over });

      it("takes those off, and then the note itself", async () => {
        const db = noted();
        expect(await settled(db, { through: [own] })).toEqual(["org_group"]);
        expect(await noteOf(db)).toEqual({ from: [group], nextAt: at(40) });
        expect(await settled(db, { through: [group] })).toEqual([]);
        expect(db.raw("tenants", "ten_A")).not.toHaveProperty("workLeft");
        expect(await settled(db, { through: [group] })).toEqual([]);
        expect(await settleWorkLeft("ten_nope", { through: [], broughtTo: null, nextAt: at(40), now: at(10) }, db)).toEqual([]);
      });

      it("keeps one the brand left again since, and adds where its Work was just brought when it moved on meanwhile", async () => {
        const db = noted();
        expect(await settled(db, { through: [{ ...own, at: "2026-11-01T00:00:00.000Z" }] })).toEqual(["org_ten_A", "org_group"]);
        // Its Work came into org_third while the brand was leaving that.
        expect(await settled(db, { through: [own, group], broughtTo: "org_third" })).toEqual(["org_third"]);
        expect(await noteOf(db)).toEqual({ from: [{ organisationId: "org_third", at: at(10) }], nextAt: at(15) });
        // The move noted that one itself.
        expect(await settled(db, { broughtTo: "org_third" })).toEqual(["org_third"]);
        // A brand in no organisation was brought nowhere.
        expect(await settled(db, { broughtTo: null })).toEqual(["org_third"]);
      });

      it("can be put off, whatever the note says, and never makes one", async () => {
        const db = noted();
        await putOffWorkLeft("ten_A", at(30), db);
        expect(await noteOf(db)).toEqual({ from: [own, group], nextAt: at(30) });
        // One that doesn't read is due like any other, so it is put off like any other.
        const damaged = noted({ workLeft: { from: [{ organisationId: 5 }], nextAt: at(6) } });
        expect(await noteOf(damaged)).toBeUndefined();
        await putOffWorkLeft("ten_A", at(30), damaged);
        expect(damaged.raw("tenants", "ten_A")!.workLeft).toEqual({ from: [{ organisationId: 5 }], nextAt: at(30) });
        db.seed("tenants", "ten_plain", brand());
        for (const id of ["ten_plain", "ten_nope"]) await putOffWorkLeft(id, at(30), db);
        expect(db.raw("tenants", "ten_plain")).not.toHaveProperty("workLeft");
        expect(db.raw("tenants", "ten_nope")).toBeUndefined();
      });

      it("finds the brands that are due, the longest due first, and no other", async () => {
        const db = noted();
        for (const [id, nextAt] of [["ten_1", at(9)], ["ten_2", at(3)], ["ten_3", at(11)]]) db.seed("tenants", id!, brand({ workLeft: { from: [own], nextAt } }));
        db.seed("tenants", "ten_none", brand());
        expect(await listBrandsWithWorkLeft(new Date(at(10)), 20, db)).toEqual(["ten_2", "ten_A", "ten_1"]);
        expect(await listBrandsWithWorkLeft(new Date(at(10)), 2, db)).toEqual(["ten_2", "ten_A"]);
      });
    });
  });

  describe("setOrganisationOwners and setOrganisationName", () => {
    it("adds and removes owners, and logs the change", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"], ownerIds: ["usr_1", "usr_2"] }));

      const o = await setOrganisationOwners("org_ten_A", { add: ["usr_3", "usr_1"], remove: ["usr_2"] }, "script:ops", db);

      expect(o).not.toBe("too_many");
      expect((o as { ownerIds: string[] }).ownerIds).toEqual(["usr_1", "usr_3"]);
      expect(db.raw(ORGANISATIONS, "org_ten_A")?.ownerIds).toEqual(["usr_1", "usr_3"]);
      expect(changes(db)[0]).toMatchObject({ kind: "owners.changed", from: ["usr_1", "usr_2"], to: ["usr_1", "usr_3"] });
      expect(await setOrganisationOwners("org_ten_A", { add: ["usr_3"] }, "script:ops", db)).toMatchObject({ ownerIds: ["usr_1", "usr_3"] });
      expect(changes(db)).toHaveLength(1);
    });

    it("refuses more than 20 owners with no writes", async () => {
      const db = new FakeFirestore();
      const twenty = Array.from({ length: 20 }, (_, i) => `usr_${i}`);
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"], ownerIds: twenty }));

      expect(await setOrganisationOwners("org_ten_A", { add: ["usr_new"] }, "script:ops", db)).toBe("too_many");
      expect(db.writeCountFor(ORGANISATIONS, "org_ten_A")).toBe(0);
      expect(await setOrganisationOwners("org_nope", { add: ["usr_new"] }, "script:ops", db)).toBeNull();
    });

    it("renames an organisation and logs it", async () => {
      const db = new FakeFirestore();
      db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));

      expect((await setOrganisationName("org_ten_A", "  Acme Group ", "script:ops", db))?.name).toBe("Acme Group");
      expect(changes(db)[0]).toMatchObject({ kind: "organisation.renamed", from: "Acme", to: "Acme Group" });
      await expect(setOrganisationName("org_ten_A", " ", "script:ops", db)).rejects.toThrow();
      expect(await setOrganisationName("org_nope", "Name", "script:ops", db)).toBeNull();
    });
  });

  describe("organisationUserIds", () => {
    it("counts a person in two brands once", async () => {
      const db = new FakeFirestore();
      db.seed("tenant_users", "ten_A_usr_1", { userId: "usr_1", tenantId: "ten_A", role: "admin", joinedAt: T0 });
      db.seed("tenant_users", "ten_B_usr_1", { userId: "usr_1", tenantId: "ten_B", role: "member", joinedAt: T0 });
      db.seed("tenant_users", "ten_B_usr_2", { userId: "usr_2", tenantId: "ten_B", role: "member", joinedAt: T0 });
      db.seed("tenant_users", "ten_X_usr_3", { userId: "usr_3", tenantId: "ten_X", role: "admin", joinedAt: T0 });

      expect([...(await organisationUserIds({ brandIds: ["ten_A", "ten_B"] }, db))].sort()).toEqual(["usr_1", "usr_2"]);
    });

    it("reads more than 30 brands in chunks", async () => {
      const db = new FakeFirestore();
      const ids = Array.from({ length: 65 }, (_, i) => `ten_${i}`);
      for (const [i, id] of ids.entries()) db.seed("tenant_users", `${id}_u`, { userId: `usr_${i % 40}`, tenantId: id, role: "admin", joinedAt: T0 });
      const where = vi.fn();
      const spied = { ...db, collection: (name: string) => {
        const c = db.collection(name);
        return { ...c, where: (f: string, op: never, v: unknown) => (where(v), c.where(f, op, v)) } as never;
      }, runTransaction: db.runTransaction.bind(db) };

      expect((await organisationUserIds({ brandIds: ids }, spied as never)).size).toBe(40);
      expect(where.mock.calls.map(([v]) => (v as string[]).length)).toEqual([30, 30, 5]);
    });
  });

  describe("scriptActor", () => {
    it("records <tool>:<label> for a plain label", () => {
      expect(scriptActor("script", "ops")).toBe("script:ops");
      expect(scriptActor("backfill", "jo_2-b")).toBe("backfill:jo_2-b");
    });

    it.each([undefined, "", "Jo", "jo@example.com", "example.test", "-jo", "a".repeat(41), "jo smith"])("refuses %s, so no email or domain is stored", (label) => {
      expect(() => scriptActor("script", label)).toThrow(/--by/);
      if (label) expect(OPERATOR_LABEL.test(label)).toBe(false);
    });
  });

  describe("organisationDrift", () => {
    const o = (id: string, over: Record<string, unknown> = {}) => OrganisationSchema.parse({ id, ...org(id, over) });

    it("is clean when every brand and organisation agree", () => {
      const d = organisationDrift(
        [
          { id: "ten_A", organisationId: "org_ten_A", orgPlan: "ultra" },
          { id: "ten_B", organisationId: "org_ten_A", orgPlan: "ultra" },
        ],
        [o("org_ten_A", { brandIds: ["ten_A", "ten_B"], ownerIds: ["usr_owner"] })],
      );
      expect(hasDrift(d)).toBe(false);
      expect(d.ownerless).toEqual([]);
    });

    it("reports open brands, broken links both ways, plan copies and conflicts", () => {
      const d = organisationDrift(
        [
          { id: "ten_open" },
          { id: "ten_conflict" },
          { id: "ten_gone_org", organisationId: "org_missing", orgPlan: "pro" },
          { id: "ten_unlisted", organisationId: "org_ten_A", orgPlan: "ultra" },
          { id: "ten_A", organisationId: "org_ten_A", orgPlan: "pro" },
          { id: "ten_elsewhere", organisationId: "org_ten_elsewhere", orgPlan: "free" },
        ],
        [
          o("org_ten_A", { brandIds: ["ten_A", "ten_deleted", "ten_elsewhere"] }),
          o("org_ten_conflict", { brandIds: ["ten_other"] }),
          o("org_ten_elsewhere", { plan: "free", brandIds: ["ten_elsewhere"] }),
        ],
      );
      expect(hasDrift(d)).toBe(true);
      expect(d.open).toEqual(["ten_open", "ten_conflict"]);
      expect(d.conflicts).toEqual([{ tenantId: "ten_conflict", organisationId: "org_ten_conflict" }]);
      expect(d.missingOrganisation).toEqual([{ tenantId: "ten_gone_org", organisationId: "org_missing" }]);
      expect(d.notListed).toEqual([{ tenantId: "ten_unlisted", organisationId: "org_ten_A" }]);
      expect(d.planDrift).toEqual([{ tenantId: "ten_A", organisationId: "org_ten_A", orgPlan: "pro", plan: "ultra" }]);
      expect(d.missingBrands).toEqual([
        { organisationId: "org_ten_A", tenantId: "ten_deleted" },
        { organisationId: "org_ten_conflict", tenantId: "ten_other" },
      ]);
      expect(d.listedElsewhere).toEqual([{ organisationId: "org_ten_A", tenantId: "ten_elsewhere", linkedTo: "org_ten_elsewhere" }]);
      expect(d.ownerless).toEqual(["org_ten_A"]);
    });

    it("counts a missing or damaged plan copy as drift, and an empty org_<id> as no conflict", () => {
      const d = organisationDrift(
        [{ id: "ten_A", organisationId: "org_ten_A" }, { id: "ten_B" }],
        [o("org_ten_A", { brandIds: ["ten_A"] }), o("org_ten_B", { brandIds: [] })],
      );
      expect(d.planDrift).toEqual([{ tenantId: "ten_A", organisationId: "org_ten_A", orgPlan: null, plan: "ultra" }]);
      expect(d.open).toEqual(["ten_B"]);
      expect(d.conflicts).toEqual([]);
    });

    it("warns, without drift, about a combined organisation nobody owns", () => {
      const d = organisationDrift(
        [
          { id: "ten_A", organisationId: "org_ten_A", orgPlan: "ultra" },
          { id: "ten_B", organisationId: "org_ten_A", orgPlan: "ultra" },
        ],
        [o("org_ten_A", { brandIds: ["ten_A", "ten_B"] })],
      );
      expect(hasDrift(d)).toBe(false);
      expect(d.ownerless).toEqual(["org_ten_A"]);
    });

    it("agrees with ensureBrandOrganisation after a backfill", async () => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", brand());
      db.seed("tenants", "ten_B", brand({ tenantName: "Beta" }));
      for (const id of ["ten_A", "ten_B"]) await ensureBrandOrganisation(id, { plan: "ultra", createdBy: "backfill", actor: "backfill:ops" }, db);
      const brands = await Promise.all(["ten_A", "ten_B"].map((id) => getTenantById(id, db)));
      expect(hasDrift(organisationDrift(brands.map((b) => b!), await listOrganisations(db)))).toBe(false);
    });
  });

  it("reads a damaged organisation as none, and lists only the ones that parse", async () => {
    const db = new FakeFirestore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.seed(ORGANISATIONS, "org_bad", { name: "", plan: "platinum", brandIds: "ten_A" });
    db.seed(ORGANISATIONS, "org_ten_A", org("org_ten_A", { brandIds: ["ten_A"] }));

    expect(await getOrganisation("org_bad", db)).toBeNull();
    expect(await getOrganisation("", db)).toBeNull();
    expect(await getOrganisation("org_none", db)).toBeNull();
    expect((await listOrganisations(db)).map((o) => o.id)).toEqual(["org_ten_A"]);
    warn.mockRestore();
  });
});
