import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { T0, TENANT_ID, ctx, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { setRecordFieldValues } from "@/lib/tenant";
import { saveFieldListChange } from "./fieldList";
import { personIdOf } from "./personSync";
import { FIRM_OTHERS_SHOWN, loadWholePerson } from "./wholePerson";
import { ALL_FIRM_STRINGS, FIRM_WORDS } from "./firmWords";
import { companyHref, isCompanyId } from "./paths";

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
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]| - `);
    for (const s of ALL_FIRM_STRINGS) expect(s).not.toMatch(dashes);
    expect(FIRM_WORDS.onlyCount(1)).toBe("1 other person at this firm");
    expect(FIRM_WORDS.onlyCount(3)).toBe("3 other people at this firm");
    expect(companyHref(FIRM)).toBe(`/admin/crm?tab=companies&company=${FIRM}`);
    expect(isCompanyId(FIRM)).toBe(true);
    expect(isCompanyId("../api/admin")).toBe(false);
    expect(isCompanyId("")).toBe(false);
  });
});
