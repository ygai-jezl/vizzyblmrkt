import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { T0, TENANT_ID, ctx, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { setRecordFieldValues } from "@/lib/tenant";
import { saveFieldListChange } from "./fieldList";
import { personIdOf } from "./personSync";
import { FIRM_OTHERS_SHOWN, loadWholePerson } from "./wholePerson";
import { ALL_FIRM_STRINGS, FIRM_WORDS } from "./firmWords";
import { companyHref, isCompanyId } from "./paths";
import { isPersonFirmPanelEnabled } from "./peopleFlags";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/** The firm on a person's page (PERSON_FIRM_PANEL_ENABLED). Made-up people and funds at .test only. */

const AT = new Date(T0).toISOString();
const by = { type: "member", id: "u_admin" } as const;
const FIRM = "co_0000000000000000000000000000000000000001";

function person(db: FakeFirestore, email: string, extra: Record<string, unknown> = {}, minutes = 0): string {
  const id = personIdOf(TENANT_ID, email);
  db.seed("contacts", id, {
    tenantId: TENANT_ID,
    email,
    firstSeenAt: AT,
    createdAt: new Date(T0 + minutes * 60_000).toISOString(),
    reach: "no",
    ...extra,
  });
  return id;
}

async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  db.seed("companies", FIRM, { tenantId: TENANT_ID, domain: "meadowseed.test", name: "Meadow Seed Fund", enrichmentStatus: "pending", contactCount: 0, searchTokens: [] });
  await saveFieldListChange(ctx, "company", { baseRev: 0, change: { op: "add", label: "Investments made", type: "number" }, by, nowIso: AT, newFieldId: () => "fld_00000000c001" }, db);
  await saveFieldListChange(ctx, "company", { baseRev: 1, change: { op: "add", label: "Old note", type: "text" }, by, nowIso: AT, newFieldId: () => "fld_00000000c002" }, db);
  await setRecordFieldValues(ctx, { object: "company", recordId: FIRM, changes: { fld_00000000c001: 448, fld_00000000c002: "kept on the record" }, by, source: "editor", nowIso: AT }, { db });
  await saveFieldListChange(ctx, "company", { baseRev: 2, change: { op: "archive", key: "fld_00000000c002" }, by, nowIso: AT }, db);
  const jo = person(db, "jo@meadowseed.test", { firstName: "Jo", lastName: "Example", companyId: FIRM });
  return { db, jo };
}

describe("loadWholePerson: their firm", () => {
  it("brings the firm's values for fields in use and the others there, only when asked", async () => {
    const { db, jo } = await world();
    person(db, "sam@meadowseed.test", { firstName: "Sam", lastName: "Sample", companyId: FIRM }, 1);
    person(db, "noname@meadowseed.test", { companyId: FIRM }, 2);

    expect((await loadWholePerson(ctx, jo, db, { fields: true }))!.firm).toBeUndefined();
    expect((await loadWholePerson(ctx, jo, db, { firm: true }))!.firm).toBeUndefined();
    const p = (await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!;
    expect(p.firm).toEqual({
      id: FIRM,
      name: "Meadow Seed Fund",
      domain: "meadowseed.test",
      values: { fld_00000000c001: 448 },
      others: [{ id: personIdOf(TENANT_ID, "sam@meadowseed.test"), name: "Sam Sample" }],
      // The one with no name on their record is counted, not named.
      more: 1,
    });
    // Names only: no other person's address leaves here.
    expect(JSON.stringify(p.firm)).not.toContain("@");
  });

  it("names at most ten others, newest first, and counts the rest", async () => {
    const { db, jo } = await world();
    for (let i = 1; i <= 14; i++) person(db, `p${i}@meadowseed.test`, { firstName: `Person${i}`, companyId: FIRM }, i);
    const firm = (await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!.firm!;
    expect(firm.others).toHaveLength(FIRM_OTHERS_SHOWN);
    expect(firm.others[0]!.name).toBe("Person14");
    expect(firm.more).toBe(4);
  });

  it("names older people there when the newest have no name, and keeps the count exact", async () => {
    const { db, jo } = await world();
    for (let i = 1; i <= 3; i++) person(db, `named${i}@meadowseed.test`, { firstName: `Named${i}`, companyId: FIRM }, i);
    for (let i = 1; i <= 60; i++) person(db, `blank${i}@meadowseed.test`, { companyId: FIRM }, 100 + i);
    const firm = (await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!.firm!;
    expect(firm.others.map((o) => o.name)).toEqual(["Named3", "Named2", "Named1"]);
    expect(firm.more).toBe(60);
  });

  it("leaves another brand's people with the same company id out of the names and the count", async () => {
    const { db, jo } = await world();
    person(db, "sam@meadowseed.test", { firstName: "Sam", companyId: FIRM }, 1);
    for (let i = 1; i <= 14; i++) {
      db.seed(`contacts`, `ct_other_${i}`, { tenantId: "ten_other", email: `x${i}@other.test`, firstName: `Other${i}`, companyId: FIRM, firstSeenAt: AT, createdAt: new Date(T0 + (50 + i) * 60_000).toISOString() });
    }
    const firm = (await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!.firm!;
    expect(firm.others.map((o) => o.name)).toEqual(["Sam"]);
    expect(firm.more).toBe(0);
    for (let i = 1; i <= 12; i++) person(db, `p${i}@meadowseed.test`, { firstName: `Person${i}`, companyId: FIRM }, 10 + i);
    const full = (await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!.firm!;
    expect(full.others).toHaveLength(FIRM_OTHERS_SHOWN);
    expect(full.others.every((o) => !o.name.startsWith("Other"))).toBe(true);
    expect(full.more).toBe(3);
  });

  it("has no firm for someone with no company, or a company that isn't this brand's", async () => {
    const { db } = await world();
    const solo = person(db, "solo@example.test", { firstName: "Solo" });
    expect((await loadWholePerson(ctx, solo, db, { fields: true, firm: true }))!.firm).toBeUndefined();
    db.seed("companies", "co_00000000000000000000000000000000000000ff", { tenantId: "ten_other", domain: "other.test", name: "Another brand's fund", enrichmentStatus: "pending", contactCount: 0, searchTokens: [] });
    const stray = person(db, "stray@example.test", { firstName: "Stray", companyId: "co_00000000000000000000000000000000000000ff" });
    const p = (await loadWholePerson(ctx, stray, db, { fields: true, firm: true }))!;
    expect(p.firm).toBeUndefined();
    expect(JSON.stringify(p)).not.toContain("Another brand");
  });

  it("names the firm by its web address when it has no name", async () => {
    const { db, jo } = await world();
    db.seed("companies", FIRM, { tenantId: TENANT_ID, domain: "meadowseed.test", name: null, enrichmentStatus: "pending", contactCount: 0, searchTokens: [] });
    expect((await loadWholePerson(ctx, jo, db, { fields: true, firm: true }))!.firm!.name).toBe("meadowseed.test");
  });
});

describe("the firm's words and links", () => {
  it("are in house style, and a company link opens it on Companies", () => {
    for (const s of ALL_FIRM_STRINGS) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
    expect(FIRM_WORDS.onlyCount(1)).toBe("1 other person at this firm");
    expect(FIRM_WORDS.onlyCount(3)).toBe("3 other people at this firm");
    expect(companyHref(FIRM)).toBe(`/admin/crm?tab=companies&company=${FIRM}`);
    expect(isCompanyId(FIRM)).toBe(true);
    expect(isCompanyId("../api/admin")).toBe(false);
    expect(isCompanyId("")).toBe(false);
  });
});

describe("isPersonFirmPanelEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());
  const on = (extra: Record<string, string> = {}) => {
    for (const [k, v] of Object.entries({
      AUDIENCE_ONE_VIEW_ENABLED: "true",
      AUDIENCE_PERSON_LINKS_ENABLED: "true",
      ONTOLOGY_PERSON_IDS_ENABLED: "true",
      AUDIENCE_FIELDS_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED: "true",
      PERSON_FIRM_PANEL_ENABLED: "true",
      ...extra,
    }))
      vi.stubEnv(k, v);
  };

  it("is on only with the fields and People's tabs in the address (nav phase 3), so Open the firm lands", () => {
    on();
    expect(isPersonFirmPanelEnabled()).toBe(true);
    on({ NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED: "false" });
    expect(isPersonFirmPanelEnabled()).toBe(false);
    on({ AUDIENCE_FIELDS_ENABLED: "false" });
    expect(isPersonFirmPanelEnabled()).toBe(false);
    on({ PERSON_FIRM_PANEL_ENABLED: "1" });
    expect(isPersonFirmPanelEnabled()).toBe(false);
  });
});
