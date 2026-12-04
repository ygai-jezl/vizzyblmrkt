import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ALLOWANCE_LABELS, allowanceText, PER_BRAND_ALLOWANCES, planById } from "@/lib/plans/catalog";
import { organisationAllowance, organisationUsage, type UsageDeps } from "@/lib/plans/usage";
import { countListsInUse, roomForAList } from "./allowance";
import { archiveList, createList } from "./definitions";
import { FREE_NOTICE } from "./words";

const T0 = "2026-12-01T09:00:00.000Z";
const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "usr_owner" };

let control: FakeFirestore;
let eu: FakeFirestore;
let deps: UsageDeps;
let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;

function setPlan(plan: string) {
  control.seed("organisations", "org_ten_A", { name: "Loaf Lane", plan, planSince: T0, brandIds: ["ten_A"], ownerIds: ["usr_owner"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
}

beforeEach(() => {
  vi.stubEnv("PLANS_ENABLED", "true");
  control = new FakeFirestore();
  eu = new FakeFirestore();
  deps = { db: control, dataDb: () => eu };
  control.seed("tenants", "ten_A", { tenantName: "Loaf Lane", rootDomain: "loaflane.example.com", region: "eu", status: "active", organisationId: "org_ten_A", orgPlan: "free", allowedOrigins: [], ownerId: "usr_owner", createdAt: T0, updatedAt: T0 });
  control.seed("tenant_users", "ten_A_usr_owner", { userId: "usr_owner", tenantId: "ten_A", role: "admin", joinedAt: T0 });
  setPlan("free");
});

afterEach(() => vi.unstubAllEnvs());

async function lists(n: number) {
  const made = [];
  for (let i = 0; i < n; i++) {
    const r = await createList(admin, { template: "blank", currency: "GBP", label: `List ${i}`, nowIso: T0, newId: id }, eu);
    if (!r.ok) throw new Error(r.error);
    made.push(r.list);
  }
  return made;
}

describe("the plan's lists", () => {
  it("are 3 in use per brand on Free, and no plan limit on the others", () => {
    expect(planById("free")?.allowances.lists).toBe(3);
    for (const p of ["self_hosted", "pro", "ultra", "enterprise"] as const) expect(planById(p)?.allowances.lists, p).toBeNull();
    expect(PER_BRAND_ALLOWANCES).toContain("lists");
    expect(ALLOWANCE_LABELS.lists).toBe("Lists");
    expect(allowanceText(planById("pro")!, "lists")).toBe("No limit");
  });

  it("let a Free brand make a third list, then show the notice for a fourth", async () => {
    await lists(2);
    expect(await roomForAList(admin, deps)).toMatchObject({ ok: true, used: 2, limit: 3 });
    await lists(1);
    const r = await roomForAList(admin, deps);
    expect(r).toEqual({ ok: false, used: 3, limit: 3, plan: "Free", message: FREE_NOTICE });
  });

  it("count lists in use only: archiving one makes room", async () => {
    const made = await lists(3);
    await archiveList(admin, made[0]!.key, { version: 1 }, eu);
    expect(await countListsInUse(admin, eu)).toBe(2);
    expect(await roomForAList(admin, deps)).toMatchObject({ ok: true, used: 2 });
  });

  it("are open with plans off, on a plan with no limit, and with no organisation", async () => {
    await lists(3);
    setPlan("pro");
    expect(await roomForAList(admin, deps)).toMatchObject({ ok: true, limit: null });
    setPlan("free");
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(await roomForAList(admin, deps)).toMatchObject({ ok: true });
  });

  it("are counted per brand, from the brand's own lists", async () => {
    await lists(2);
    expect(await organisationAllowance({ plan: "free", brandIds: ["ten_A"] }, "lists", deps, { tenantId: "ten_A", region: "eu" })).toEqual({ used: 2, limit: 3, counted: true });
    expect(await organisationAllowance({ plan: "free", brandIds: ["ten_A"] }, "lists", deps)).toEqual({ used: null, limit: 3, counted: false });
  });

  it("show under This brand on Plan and usage while lists are on, and not while they are off", async () => {
    await lists(1);
    expect((await organisationUsage(admin, deps)).lists).toBeUndefined();
    for (const s of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "LISTS_ENABLED"]) vi.stubEnv(s, "true");
    expect((await organisationUsage(admin, deps)).lists).toEqual({ used: 1, limit: 3 });
  });
});
