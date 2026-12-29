import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activePlanOf } from "@/lib/plans/catalog";
import { signupLinkToken, type SignupLink } from "@/lib/signupLinks/types";
import { OrganisationChangeSchema, OrganisationSchema } from "@/lib/types/organisation";
import { updateTenantConfig } from "./control";
import { getTenantById, getTenantsForUser } from "./registry";
import { brandRegions, makeSignupBrand, type SignupBrand } from "./signupBrand";
import { endSignupLink, makeSignupLink, signupBrandIdOf } from "./signupLinks";
import { seedBrand } from "./testing/brand";
import { failingFirestore, missingFirestore } from "./testing/failingFirestore";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TransactionLike } from "./types";

// Made up founders and brands.
const NOW = Date.parse("2027-01-04T10:00:00.000Z");
const AT = "2027-01-04T10:00:00.000Z";
let db: FakeFirestore;
let link: SignupLink;

const make = (over: Partial<SignupBrand> = {}, on: FakeFirestore = db) =>
  makeSignupBrand(
    { token: signupLinkToken(link), accountId: "uid_fern", name: "Fern Lane Suppers", rootDomain: "", region: "eu", terms: "a".repeat(64), privacy: "b".repeat(64), ...over },
    on,
    NOW,
  );
/** Everything in the database, to compare. */
const everything = () => JSON.stringify([...db.cols].map(([name, docs]) => [name, [...docs]]).filter(([, docs]) => docs!.length));
const used = () => db.raw("signup_links", link.id)?.used;

beforeEach(async () => {
  db = new FakeFirestore();
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  vi.stubEnv("PLANS_ENABLED", "true");
  seedBrand(db, "ten_main", { ownerId: "uid_operator" });
  link = await makeSignupLink({ name: "First five founders", places: 2, days: 30 }, "uid_operator", db, NOW);
});
afterEach(() => vi.unstubAllEnvs());

describe("a brand made with a sign-up link", () => {
  it("has its Free plan, its owner, what they agreed to and its place on the link, all at once", async () => {
    expect(await make({ name: "  Fern Lane Suppers " })).toEqual({ ok: true, tenantId: "ten_fern-lane-suppers", made: true });
    const brand = (await getTenantById("ten_fern-lane-suppers", db))!;
    expect(brand).toMatchObject({
      tenantName: "Fern Lane Suppers",
      rootDomain: "",
      faviconUrl: "",
      status: "active",
      region: "eu",
      allowedOrigins: [],
      ownerId: "uid_fern",
      signupLink: { id: link.id, agreed: { at: AT, terms: "a".repeat(64), privacy: "b".repeat(64) } },
      mailchimpConfig: { requiresOwnApiKey: true },
      organisationId: "org_ten_fern-lane-suppers",
      createdAt: AT,
      updatedAt: AT,
    });
    expect(activePlanOf(brand)?.id).toBe("free");
    expect(OrganisationSchema.parse({ id: "org_ten_fern-lane-suppers", ...db.raw("organisations", "org_ten_fern-lane-suppers") })).toMatchObject({
      name: "Fern Lane Suppers",
      plan: "free",
      brandIds: ["ten_fern-lane-suppers"],
      ownerIds: ["uid_fern"],
      createdBy: "uid_fern",
    });
    const rows = db.dump("organisation_changes").map((r) => OrganisationChangeSchema.parse(r));
    expect(rows.map((r) => [r.kind, r.actor]).sort()).toEqual([["brand.joined", "uid_fern"], ["organisation.created", "uid_fern"]]);
    expect(await getTenantsForUser("uid_fern", db)).toMatchObject([{ tenantId: "ten_fern-lane-suppers", role: "admin", joinedAt: AT }]);
    expect(await signupBrandIdOf("uid_fern", db)).toBe("ten_fern-lane-suppers");
    expect(used()).toBe(1);
  });

  it("keeps their site when they have one", async () => {
    await make({ rootDomain: "fernlane.example" });
    expect(await getTenantById("ten_fern-lane-suppers", db)).toMatchObject({ rootDomain: "fernlane.example", faviconUrl: expect.stringContaining("fernlane.example") });
  });

  it("says nothing of an agreement on a copy that shows no such pages, and names only the one it shows", async () => {
    await make({ terms: null, privacy: null });
    expect((await getTenantById("ten_fern-lane-suppers", db))?.signupLink).toEqual({ id: link.id });
    await make({ accountId: "uid_kiln", name: "Harbour Kiln", terms: null });
    expect((await getTenantById("ten_harbour-kiln", db))?.signupLink?.agreed).toEqual({ at: AT, privacy: "b".repeat(64) });
  });

  it("isn't made with a link that isn't open, and nothing is written", async () => {
    const before = everything();
    expect(await make({ token: "x".repeat(40) })).toEqual({ ok: false, why: "closed" });
    expect(await make({ token: undefined })).toEqual({ ok: false, why: "closed" });
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect(await make()).toEqual({ ok: false, why: "closed" });
    expect(everything()).toBe(before);
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    await endSignupLink(link.id, "uid_operator", db, NOW);
    expect(await make()).toEqual({ ok: false, why: "closed" });
    expect(db.dump("signup_places")).toEqual([]);
  });

  it("is the same one when they press twice, also once the link has ended", async () => {
    const done = await Promise.all([make(), make()]);
    expect(done.map((d) => d.ok && d.made).sort()).toEqual([false, true]);
    expect(await make({ name: "Another name" })).toEqual({ ok: true, tenantId: "ten_fern-lane-suppers", made: false });
    await endSignupLink(link.id, "uid_operator", db, NOW);
    expect(await make()).toEqual({ ok: true, tenantId: "ten_fern-lane-suppers", made: false });
    expect(used()).toBe(1);
    expect(db.dump("tenants")).toHaveLength(2);
  });

  it("is there when only the answer of the write was lost", async () => {
    db.answerLost = () => {};
    expect(await make()).toMatchObject({ ok: true, tenantId: "ten_fern-lane-suppers" });
    expect(used()).toBe(1);
    expect(db.dump("organisations")).toHaveLength(1);
  });

  it("goes to one of two founders who press at once for the last place", async () => {
    await make();
    const done = await Promise.all([make({ accountId: "uid_kiln", name: "Harbour Kiln" }), make({ accountId: "uid_bikes", name: "Tidewell Bikes" })]);
    expect(done.filter((d) => d.ok)).toHaveLength(1);
    expect(done.find((d) => !d.ok)).toEqual({ ok: false, why: "closed" });
    expect(db.dump("tenants")).toHaveLength(3);
    expect(db.dump("tenant_users")).toHaveLength(2);
  });
});

describe("its id", () => {
  it("gets a number when the name is taken, whoever has it, and the name stays as they typed it", async () => {
    seedBrand(db, "ten_fern-lane-suppers", { tenantName: "Fern Lane Suppers", ownerId: "uid_somebody" });
    expect(await make()).toMatchObject({ tenantId: "ten_fern-lane-suppers-2" });
    expect(await make({ accountId: "uid_kiln", name: "Fern lane: suppers!" })).toMatchObject({ tenantId: "ten_fern-lane-suppers-3" });
    expect(await getTenantById("ten_fern-lane-suppers-3", db)).toMatchObject({ tenantName: "Fern lane: suppers!", ownerId: "uid_kiln" });
    expect(await getTenantById("ten_fern-lane-suppers", db)).toMatchObject({ ownerId: "uid_somebody" });
  });

  it("is each one's own when two founders pick a name at the same moment", async () => {
    const done = await Promise.all([make(), make({ accountId: "uid_kiln" })]);
    expect(done.map((d) => d.ok && d.tenantId).sort()).toEqual(["ten_fern-lane-suppers", "ten_fern-lane-suppers-2"]);
  });

  it("is never a deleted brand's, or one an organisation was left behind under", async () => {
    db.seed("organisation_changes", "brand_deleted_ten_fern-lane-suppers", { kind: "brand.deleted", tenantId: "ten_fern-lane-suppers" });
    db.seed("organisations", "org_ten_fern-lane-suppers-2", { name: "Fern", plan: "ultra", brandIds: [] });
    expect(await make()).toMatchObject({ tenantId: "ten_fern-lane-suppers-3" });
    expect(db.raw("organisations", "org_ten_fern-lane-suppers-2")).toMatchObject({ plan: "ultra", brandIds: [] });
  });

  it("has letters nobody else will have once nine are taken", async () => {
    for (let n = 1; n <= 9; n++) seedBrand(db, n === 1 ? "ten_fern" : `ten_fern-${n}`);
    expect(await make({ name: "Fern" })).toMatchObject({ tenantId: expect.stringMatching(/^ten_fern-[0-9a-f]{8}$/) });
  });

  it("is a plain one for a name it can't hold", async () => {
    expect(await make({ name: "窯の家" })).toMatchObject({ tenantId: "ten_brand" });
    expect(await make({ accountId: "uid_kiln", name: "الفخار" })).toMatchObject({ tenantId: "ten_brand-2" });
    expect(await getTenantById("ten_brand", db)).toMatchObject({ tenantName: "窯の家" });
  });
});

describe("when a step fails", () => {
  it("nothing is left behind and no place is used, whichever step it was", async () => {
    // How many reads and writes a brand takes, then each of them turned down in turn.
    let calls = 0;
    let failAt = Infinity;
    const failing = Object.create(db, {
      runTransaction: {
        value: <T>(fn: (tx: TransactionLike) => Promise<T>) =>
          db.runTransaction((tx) => {
            const step = <A extends unknown[], R>(run: (...args: A) => R) => (...args: A): R => {
              calls += 1;
              if (calls === failAt) throw Object.assign(new Error("UNAVAILABLE: turned down"), { code: 14 });
              return run(...args);
            };
            return fn({ get: step((r) => tx.get(r)), create: step((r, d) => tx.create(r, d)), set: step((r, d) => tx.set(r, d)), update: step((r, d) => tx.update(r, d)), delete: step((r) => tx.delete(r)) });
          }),
      },
    }) as FakeFirestore;
    const before = everything();
    for (failAt = 1; failAt <= 12; failAt++) {
      calls = 0;
      await expect(make({}, failing), `step ${failAt}`).rejects.toThrow("UNAVAILABLE");
      expect(everything(), `step ${failAt}`).toBe(before);
    }
    // The write as a whole.
    db.writeFails = () => true;
    await expect(make()).rejects.toThrow("UNAVAILABLE");
    db.writeFails = undefined;
    expect(everything()).toBe(before);
    calls = 0;
    failAt = Infinity;
    expect(await make({}, failing)).toMatchObject({ ok: true, made: true });
    expect(calls).toBe(12);
  });

  it("a place whose brand was taken away by hand doesn't lock them out", async () => {
    await make();
    db.cols.get("tenants")!.delete("ten_fern-lane-suppers");
    // Its organisation is still there, so the new one gets a number.
    expect(await make()).toEqual({ ok: true, tenantId: "ten_fern-lane-suppers-2", made: true });
    expect(await signupBrandIdOf("uid_fern", db)).toBe("ten_fern-lane-suppers-2");
  });
});

describe("where its data can live", () => {
  const regions = (eu: FakeFirestore, asia: FakeFirestore) => brandRegions({ regionDb: (r) => (r === "eu" ? eu : r === "asia" ? asia : db) });

  it("is any region this copy has a database in, also an empty one, and never one it hasn't", async () => {
    expect(await regions(new FakeFirestore(), new FakeFirestore())).toEqual(["us", "eu", "asia"]);
    expect(await regions(new FakeFirestore(), missingFirestore())).toEqual(["us", "eu"]);
    expect(await regions(missingFirestore(), missingFirestore())).toEqual(["us"]);
  });

  it("isn't guessed when a region doesn't answer", async () => {
    await expect(regions(failingFirestore(new FakeFirestore(), { collections: ["signups"] }), new FakeFirestore())).rejects.toThrow();
  });
});

it("how it came to be never changes: a settings save can't touch it", async () => {
  await make();
  await updateTenantConfig("ten_fern-lane-suppers", { tenantName: "Fern Lane", signupLink: undefined } as Parameters<typeof updateTenantConfig>[1], db);
  await updateTenantConfig("ten_fern-lane-suppers", { signupLink: { id: "sul_other" } } as never, db);
  expect(await getTenantById("ten_fern-lane-suppers", db)).toMatchObject({ tenantName: "Fern Lane", signupLink: { id: link.id } });
});
