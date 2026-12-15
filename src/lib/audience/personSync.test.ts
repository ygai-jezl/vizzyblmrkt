import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { suppressEmail } from "@/lib/email/suppression";
import { recordSignupContactStatus, upsertContactFromSignup } from "@/lib/crm/contactService";
import { CONNECTION_ID, T0, TENANT_ID, ctx, seedUser, seedWorld, system } from "@/lib/lifecycle/testing/fixtures";
import type { Campaign } from "@/lib/types/campaign";
import type { Contact } from "@/lib/types/contact";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { Signup } from "@/lib/types/signup";
import { markNeedsSync, personIdOf, syncPerson, syncProductLink } from "./personSync";
import { personAfterProductErase } from "./personHooks";
import { saveFieldListChange } from "./fieldList";
import { setRecordFieldValues } from "@/lib/tenant";
import { deterministicListEntryId } from "@/lib/crm/identifiers";

/**
 * The person record across launches and products. Addresses are .test; phone numbers
 * are from Ofcom's drama range.
 */

const DAY = 86_400_000;
const NOW = T0 + 3_600_000;
const ISO0 = new Date(T0).toISOString();

function seedConnection(db: FakeFirestore, id: string, over: Record<string, unknown> = {}) {
  const base = db.raw("product_connections", CONNECTION_ID) as Record<string, unknown>;
  db.seed("product_connections", id, { ...base, name: id, ...over });
}

function seedSignup(db: FakeFirestore, id: string, over: Partial<Signup> = {}): Signup {
  const doc = {
    tenantId: TENANT_ID,
    campaignId: "camp1",
    email: "ada@customer.test",
    phone: null,
    firstName: "Ada",
    lastName: "Lovelace",
    verified: true,
    captchaValid: true,
    isSpam: false,
    status: "verified_active" as const,
    amountReferred: 0,
    referralToken: `ref_${id}`,
    referralLink: `https://example.test/r/${id}`,
    score: 0,
    createdAt: ISO0,
    ...over,
  };
  db.seed("signups", id, doc);
  return { id, ...doc } as Signup;
}

function person(db: FakeFirestore, key: string): Contact | undefined {
  const raw = db.raw("contacts", personIdOf(TENANT_ID, key));
  return raw ? ({ id: personIdOf(TENANT_ID, key), ...raw } as Contact) : undefined;
}

async function connection(db: FakeFirestore, id = CONNECTION_ID): Promise<ProductConnection> {
  return { id, ...(db.raw("product_connections", id) as object) } as ProductConnection;
}

describe("syncPerson", () => {
  it("makes one person of one address across two launches and two products", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedConnection(db, "pcn_two");
    seedSignup(db, "sig_1");
    seedSignup(db, "sig_2", { campaignId: "camp2", status: "unverified", createdAt: new Date(T0 + 1000).toISOString() });
    const a = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    db.seed("product_users", "pu_two", { ...db.raw("product_users", a.id), connectionId: "pcn_two", externalUserId: "ada-2" });

    const res = await syncPerson(ctx, "Ada@Customer.test", { db, nowMs: NOW });
    expect(res.outcome).toBe("created");
    const p = person(db, "ada@customer.test")!;
    expect(p.campaignIds.sort()).toEqual(["camp1", "camp2"]);
    expect(p.products?.map((l) => l.connectionId)).toEqual([CONNECTION_ID, "pcn_two"]);
    expect(p.memberOf).toEqual(
      expect.arrayContaining(["all", "launch:camp1", "launch:camp2", "via:form", `product:${CONNECTION_ID}`, "product:pcn_two", `stage:${CONNECTION_ID}:new`]),
    );
    expect(p).toMatchObject({ reach: "yes", consentStatus: "verified_active", status: "active", needsSync: false, firstName: "Ada" });
    expect(res.added).toEqual(p.memberOf);
  });

  it("keeps the contact the sign-up made and adds the product to it", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const s = seedSignup(db, "sig_1");
    await upsertContactFromSignup(ctx, {} as Campaign, s, { db, now: ISO0 });
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("updated");
    const p = person(db, "ada@customer.test")!;
    expect(p.createdAt).toBe(ISO0);
    expect(p.products).toHaveLength(1);
    expect(p.campaigns[0]).toMatchObject({ campaignId: "camp1", signupId: "sig_1", joinedVia: "form" });
  });

  it("writes nothing when nothing changed", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    const before = person(db, "ada@customer.test")!.updatedAt;
    const res = await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW + 60_000 });
    expect(res).toMatchObject({ outcome: "unchanged", added: [], removed: [] });
    expect(person(db, "ada@customer.test")!.updatedAt).toBe(before);
  });

  it("keeps a phone-only sign-up its own person, and a sign-up with an address on the address", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_p", { email: null, phone: "+447700900123" });
    seedSignup(db, "sig_e", { campaignId: "camp2", email: "ada@customer.test", phone: "+447700900123" });
    await syncPerson(ctx, "+447700900123", { db, nowMs: NOW });
    expect(person(db, "+447700900123")!.campaigns.map((c) => c.signupId)).toEqual(["sig_p"]);
  });

  it("leaves an unconfirmed sign-up from the brand's own site out until it's confirmed", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_site", { joinedVia: "site", status: "unverified" });
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("none");
    db.seed("signups", "sig_site", { ...db.raw("signups", "sig_site"), status: "verified_active" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    expect(person(db, "ada@customer.test")!.memberOf).toEqual(expect.arrayContaining(["via:site", "launch:camp1"]));
  });

  it("leaves sandbox test users out", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedConnection(db, CONNECTION_ID, { kind: "sandbox" });
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("none");
  });

  it("can't email anyone after a brand-wide unsubscribe, whatever their sources say", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    await suppressEmail(system, { email: "ada@customer.test", reason: "unsubscribe", source: "footer" }, db);
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    expect(person(db, "ada@customer.test")).toMatchObject({ reach: "no", optOuts: { blocked: "unsubscribe", categories: [] } });
  });

  it("removes a person who only used a product once their last product user goes, and keeps one with sign-ups", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const bea = seedUser(db, "bea");
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    expect(person(db, "bea@customer.test")).toMatchObject({ consentStatus: "none", memberOf: expect.arrayContaining(["all", "product:any"]) });
    db.seed("product_users", bea.id, { ...db.raw("product_users", bea.id), status: "deleted" });
    const res = await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    expect(res.outcome).toBe("deleted");
    expect(person(db, "bea@customer.test")).toBeUndefined();

    seedSignup(db, "sig_1");
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    db.seed("product_users", ada.id, { ...db.raw("product_users", ada.id), status: "deleted" });
    db.seed("signups", "sig_1", { ...db.raw("signups", "sig_1"), status: "deleted" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    expect(person(db, "ada@customer.test")).toMatchObject({ status: "deleted", memberOf: [], products: [] });
  });

  it("leaves another brand's records alone", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_other", { tenantId: "ten_other" } as Partial<Signup>);
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("none");
    expect((await syncPerson({ ...ctx, tenantId: "ten_other" }, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("created");
    expect(person(db, "ada@customer.test")).toBeUndefined();
  });

  it("never copies a product's name onto a contact from a sign-up, and keeps a product-only person's name in step", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1", { firstName: null, lastName: null });
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test", firstName: "Ada", lastName: "Product" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    expect(person(db, "ada@customer.test")).toMatchObject({ firstName: null, lastName: null });

    const bea = seedUser(db, "bea", { firstName: "Bea" });
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    expect(person(db, "bea@customer.test")!.firstName).toBe("Bea");
    db.seed("product_users", bea.id, { ...db.raw("product_users", bea.id), firstName: "Beatrice" });
    expect((await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW })).outcome).toBe("updated");
    expect(person(db, "bea@customer.test")!.firstName).toBe("Beatrice");
  });

  it("clears a sync someone owed", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    await markNeedsSync(ctx, "ada@customer.test", db);
    expect(person(db, "ada@customer.test")!.needsSync).toBe(true);
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW })).outcome).toBe("updated");
    expect(person(db, "ada@customer.test")!.needsSync).toBe(false);
  });
});

describe("syncProductLink", () => {
  it("gives a product user with no address their own person, then moves them when an address arrives", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    const anon = seedUser(db, "anon", { email: null, emailNormalized: null });
    await syncProductLink(ctx, await connection(db), anon, { db, nowMs: NOW });
    expect(person(db, `pu:${anon.id}`)?.products?.[0]?.productUserId).toBe(anon.id);

    const named = { ...anon, email: "ada@customer.test", emailNormalized: "ada@customer.test" };
    db.seed("product_users", anon.id, { ...db.raw("product_users", anon.id), email: named.email, emailNormalized: named.emailNormalized });
    await syncProductLink(ctx, await connection(db), named, { db, nowMs: NOW, previousKey: `pu:${anon.id}` });
    expect(person(db, `pu:${anon.id}`)).toBeUndefined();
    const ada = person(db, "ada@customer.test")!;
    expect(ada.products?.map((p) => p.productUserId)).toEqual([anon.id]);
    expect(ada.campaignIds).toEqual(["camp1"]);
  });

  it("moves the link when their address changes", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const user = seedUser(db, "cal");
    await syncProductLink(ctx, await connection(db), user, { db, nowMs: NOW });
    const moved = { ...user, email: "cal.new@customer.test", emailNormalized: "cal.new@customer.test" };
    db.seed("product_users", user.id, { ...db.raw("product_users", user.id), email: moved.email, emailNormalized: moved.emailNormalized });
    await syncProductLink(ctx, await connection(db), moved, { db, nowMs: NOW, previousKey: "cal@customer.test" });
    expect(person(db, "cal@customer.test")).toBeUndefined();
    expect(person(db, "cal.new@customer.test")!.products).toHaveLength(1);
  });

  it("writes only when the stage moves, as the clocks pass", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const user = seedUser(db, "dee");
    const c = await connection(db);
    await syncProductLink(ctx, c, user, { db, nowMs: NOW });
    expect(person(db, "dee@customer.test")!.memberOf).toContain(`stage:${CONNECTION_ID}:new`);
    expect((await syncProductLink(ctx, c, user, { db, nowMs: NOW + 60_000 }))?.outcome).toBe("unchanged");
    const later = await syncProductLink(ctx, c, user, { db, nowMs: T0 + 3 * DAY });
    expect(later).toMatchObject({ outcome: "updated", added: [`stage:${CONNECTION_ID}:onboarding`], removed: [`stage:${CONNECTION_ID}:new`] });
    expect((await syncProductLink(ctx, c, user, { db, nowMs: T0 + 8 * DAY }))?.added).toEqual([`stage:${CONNECTION_ID}:stuck`]);
  });

  it("rebuilds in full when a full rebuild is owed, rather than only swapping the product", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const user = seedUser(db, "fay");
    await syncProductLink(ctx, await connection(db), user, { db, nowMs: NOW });
    // A launch sign-up arrived and its sync failed: the record owes a rebuild.
    seedSignup(db, "sig_fay", { email: "fay@customer.test" });
    await markNeedsSync(ctx, "fay@customer.test", db);
    await syncProductLink(ctx, await connection(db), user, { db, nowMs: NOW });
    expect(person(db, "fay@customer.test")).toMatchObject({ needsSync: false, campaignIds: ["camp1"] });
  });

  it("does nothing for a sandbox", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const user = seedUser(db, "eli");
    expect(await syncProductLink(ctx, { ...(await connection(db)), kind: "sandbox" }, user, { db, nowMs: NOW })).toBeNull();
    expect(person(db, "eli@customer.test")).toBeUndefined();
  });
});

/** Someone added by hand, as New person writes them: the tags summarize gives, and addedBy. */
const ADDED_AT = new Date(T0 - DAY).toISOString();
function seedHandAdded(db: FakeFirestore, key: string, over: Partial<Contact> = {}) {
  const id = personIdOf(TENANT_ID, key);
  const isEmail = key.includes("@");
  db.seed("contacts", id, {
    tenantId: TENANT_ID,
    contactKey: key,
    email: isEmail ? key : null,
    phone: isEmail ? null : key,
    firstName: "Sam",
    lastName: "Rivera",
    status: "active",
    verified: false,
    consentStatus: "none",
    emailDomain: isEmail ? "customer.test" : null,
    isCorporateDomain: false,
    companyId: null,
    campaigns: [],
    campaignIds: [],
    totalReferred: 0,
    enrichment: { status: "none" },
    searchTokens: ["rivera", "sam", key],
    retentionUntil: null,
    addedBy: { kind: "member", id: "usr_1", at: ADDED_AT, via: "form" },
    products: [],
    memberOf: ["added:hand", "all"],
    reach: "no",
    activeAt: ADDED_AT,
    sortKey: `${ADDED_AT}|${id}`,
    needsSync: false,
    firstSeenAt: ADDED_AT,
    createdAt: ADDED_AT,
    updatedAt: ADDED_AT,
    ...over,
  });
}

const GRANTED = { marketing_email: { state: "granted" as const, how: "verbal", note: null, recordedBy: "usr_1", at: ADDED_AT, agreedAt: null } };

describe("someone added by hand", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("survives a sync and the sweep's rebuild with no other source, whatever New person's switch says", async () => {
    for (const add of ["false", "true"]) {
      vi.stubEnv("AUDIENCE_ADD_PERSON_ENABLED", add);
      const db = new FakeFirestore();
      seedWorld(db);
      seedHandAdded(db, "sam@customer.test");
      seedHandAdded(db, "+447700900456");
      for (const key of ["sam@customer.test", "+447700900456"]) {
        expect((await syncPerson(ctx, key, { db, nowMs: NOW })).outcome).not.toBe("deleted");
        await markNeedsSync(ctx, key, db);
        expect((await syncPerson(ctx, key, { db, nowMs: NOW })).outcome).toBe("updated");
        expect(person(db, key)).toMatchObject({ status: "active", memberOf: ["added:hand", "all"], reach: "no", firstName: "Sam", needsSync: false });
      }
      // The backfill's dry run says the same.
      expect((await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW, dryRun: true })).outcome).toBe("unchanged");
    }
  });

  it("keeps the name, address and search words that were typed when the same address arrives from a product", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "sam@customer.test");
    seedUser(db, "sam", { firstName: "Samuel", lastName: "Product", email: "Sam@Customer.test" });
    expect((await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW })).outcome).toBe("updated");
    const p = person(db, "sam@customer.test")!;
    expect(p).toMatchObject({ firstName: "Sam", lastName: "Rivera", email: "sam@customer.test", searchTokens: ["rivera", "sam", "sam@customer.test"] });
    expect(p.products?.map((l) => l.connectionId)).toEqual([CONNECTION_ID]);
    expect(p.memberOf).toEqual(expect.arrayContaining(["added:hand", "all", "product:any", `product:${CONNECTION_ID}`]));
  });

  it("keeps their record when their product user is erased", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "sam@customer.test");
    const sam = seedUser(db, "sam");
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    db.seed("product_users", sam.id, { ...db.raw("product_users", sam.id), status: "deleted" });
    const res = await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    expect(res.outcome).toBe("updated");
    expect(person(db, "sam@customer.test")).toMatchObject({ status: "active", products: [], memberOf: ["added:hand", "all"], firstName: "Sam" });
  });

  it("can be emailed only with recorded consent and no brand-wide opt-out", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "sam@customer.test", { consent: GRANTED });
    seedHandAdded(db, "kim@customer.test");
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    await syncPerson(ctx, "kim@customer.test", { db, nowMs: NOW });
    expect(person(db, "sam@customer.test")!.reach).toBe("yes");
    expect(person(db, "kim@customer.test")!.reach).toBe("no");
    await suppressEmail(system, { email: "sam@customer.test", reason: "unsubscribe", source: "footer" }, db);
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    expect(person(db, "sam@customer.test")).toMatchObject({ reach: "no", memberOf: ["added:hand", "all"] });
  });

  it("keeps added:hand and their consent's reach on the fast path for product writes", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "sam@customer.test", { consent: GRANTED });
    const sam = seedUser(db, "sam", { consent: { basis: "none", assertedBasis: "none", source: "signup", at: new Date(T0).toISOString() } as never });
    const c = await connection(db);
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    const later = await syncProductLink(ctx, c, sam, { db, nowMs: T0 + 3 * DAY });
    expect(later?.outcome).toBe("updated");
    expect(later?.removed).not.toContain("added:hand");
    expect(person(db, "sam@customer.test")).toMatchObject({ reach: "yes", firstName: "Sam" });
    expect(person(db, "sam@customer.test")!.memberOf).toEqual(expect.arrayContaining(["added:hand", `stage:${CONNECTION_ID}:onboarding`]));
  });

  it("is never renamed by a later sign-up, nor marked deleted when that sign-up goes", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "sam@customer.test");
    const s = seedSignup(db, "sig_sam", { email: "sam@customer.test", firstName: "Samantha", lastName: "Signup" });
    await upsertContactFromSignup(ctx, {} as Campaign, s, { db, now: ISO0 });
    expect(person(db, "sam@customer.test")).toMatchObject({ firstName: "Sam", lastName: "Rivera", campaignIds: ["camp1"], status: "active" });
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    expect(person(db, "sam@customer.test")!.memberOf).toEqual(expect.arrayContaining(["added:hand", "launch:camp1"]));

    const deleted = { ...s, status: "deleted" as const };
    db.seed("signups", s.id, { ...db.raw("signups", s.id), status: "deleted" });
    await recordSignupContactStatus(ctx, deleted, { db, now: ISO0 });
    expect(person(db, "sam@customer.test")!.status).toBe("active");
    await syncPerson(ctx, "sam@customer.test", { db, nowMs: NOW });
    expect(person(db, "sam@customer.test")).toMatchObject({ status: "active", firstName: "Sam", memberOf: ["added:hand", "all"] });
  });

  it("takes a sign-up's name only when none was typed", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedHandAdded(db, "+447700900456", { firstName: null, lastName: null });
    const s = seedSignup(db, "sig_p", { email: null, phone: "+447700900456", firstName: "Pat", lastName: "Phone" });
    await upsertContactFromSignup(ctx, {} as Campaign, s, { db, now: ISO0 });
    expect(person(db, "+447700900456")).toMatchObject({ firstName: "Pat", lastName: "Phone" });
  });
});

describe("tags other writers own", () => {
  it("are kept by a sync, which writes nothing when only they differ", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    const id = personIdOf(TENANT_ID, "ada@customer.test");
    const synced = person(db, "ada@customer.test")!;
    // The field writer adds its tags in its own transaction.
    const withFields = [...synced.memberOf!, "field:fld_plan:opt_pro", "field:fld_ok:yes"].sort();
    db.seed("contacts", id, { ...db.raw("contacts", id), memberOf: withFields });
    expect((await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW + 60_000 })).outcome).toBe("unchanged");
    expect(person(db, "ada@customer.test")).toMatchObject({ memberOf: withFields, updatedAt: synced.updatedAt });
  });

  it("are kept when a launch goes and when the fast path moves a stage", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    const id = personIdOf(TENANT_ID, "ada@customer.test");
    db.seed("contacts", id, { ...db.raw("contacts", id), memberOf: [...person(db, "ada@customer.test")!.memberOf!, "field:fld_plan:opt_pro"].sort() });

    const moved = await syncProductLink(ctx, await connection(db), ada, { db, nowMs: T0 + 3 * DAY });
    expect(moved).toMatchObject({ outcome: "updated", removed: [`stage:${CONNECTION_ID}:new`] });
    expect(person(db, "ada@customer.test")!.memberOf).toContain("field:fld_plan:opt_pro");

    db.seed("signups", "sig_1", { ...db.raw("signups", "sig_1"), status: "deleted" });
    const res = await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 + 3 * DAY });
    expect(res.removed).toEqual(expect.arrayContaining(["launch:camp1", "launch:any"]));
    expect(res.removed).not.toContain("field:fld_plan:opt_pro");
    expect(person(db, "ada@customer.test")!.memberOf).toContain("field:fld_plan:opt_pro");
  });
});


describe("field values", () => {
  it("are never written by a sync or the fast path", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    const id = personIdOf(TENANT_ID, "ada@customer.test");
    // The field writer's values, as it stores them.
    const fields = { fld_000000000001: "opt_00000001", fld_000000000002: 12, fld_000000000003: ["opt_00000002"] };
    db.seed("contacts", id, { ...db.raw("contacts", id), fields });
    await syncProductLink(ctx, await connection(db), ada, { db, nowMs: T0 + 3 * DAY });
    db.seed("signups", "sig_1", { ...db.raw("signups", "sig_1"), status: "deleted" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 + 4 * DAY });
    expect(person(db, "ada@customer.test")!.fields).toEqual(fields);
  });
});

describe("a record holding the team's field values", () => {
  afterEach(() => vi.unstubAllEnvs());
  const PLAN = "fld_000000000001";
  const FREE = "opt_00000001";
  const by = { type: "member", id: "usr_1" } as const;

  /** A Plan select field, and someone's value for it set through the one writer. */
  async function withPlan(db: FakeFirestore, key: string) {
    await saveFieldListChange(ctx, "person", { baseRev: 0, change: { op: "add", label: "Plan", type: "select", options: ["Free"] }, by, newFieldId: () => PLAN, newOptionId: () => FREE }, db);
    const r = await setRecordFieldValues(ctx, { object: "person", recordId: personIdOf(TENANT_ID, key), changes: { [PLAN]: FREE }, by, source: "editor" }, { db });
    if (!r.ok) throw new Error(r.error);
  }

  it("is kept, out of Everyone, when a product is revoked, and its values and history stay", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "bea");
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    await withPlan(db, "bea@customer.test");
    expect(person(db, "bea@customer.test")!.memberOf).toContain(`field:${PLAN}:${FREE}`);
    db.seed("product_connections", CONNECTION_ID, { ...db.raw("product_connections", CONNECTION_ID), status: "revoked" });
    const res = await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW + 60_000 });
    expect(res.outcome).toBe("updated");
    // Out of Everyone and every filter, field ones included, with the values kept.
    expect(person(db, "bea@customer.test")).toMatchObject({ status: "deleted", products: [], memberOf: [], fields: { [PLAN]: FREE } });
    expect((db.dump("ontology_events") as Array<{ kind: string }>).filter((e) => e.kind === "record.field_changed")).toHaveLength(1);
  });

  it("is kept when its product user moves to a new address, and when one with no address gives one", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const cal = seedUser(db, "cal");
    await syncProductLink(ctx, await connection(db), cal, { db, nowMs: NOW });
    await withPlan(db, "cal@customer.test");
    const moved = { ...cal, email: "cal.new@customer.test", emailNormalized: "cal.new@customer.test" };
    db.seed("product_users", cal.id, { ...db.raw("product_users", cal.id), email: moved.email, emailNormalized: moved.emailNormalized });
    await syncProductLink(ctx, await connection(db), moved, { db, nowMs: NOW, previousKey: "cal@customer.test" });
    expect(person(db, "cal@customer.test")).toMatchObject({ status: "deleted", memberOf: [], fields: { [PLAN]: FREE } });
    expect(person(db, "cal.new@customer.test")!.products).toHaveLength(1);

    const anon = seedUser(db, "anon", { email: null, emailNormalized: null });
    await syncProductLink(ctx, await connection(db), anon, { db, nowMs: NOW });
    const r = await setRecordFieldValues(ctx, { object: "person", recordId: personIdOf(TENANT_ID, `pu:${anon.id}`), changes: { [PLAN]: FREE }, by, source: "editor" }, { db });
    expect(r.ok).toBe(true);
    const named = { ...anon, email: "ann@customer.test", emailNormalized: "ann@customer.test" };
    db.seed("product_users", anon.id, { ...db.raw("product_users", anon.id), email: named.email, emailNormalized: named.emailNormalized });
    await syncProductLink(ctx, await connection(db), named, { db, nowMs: NOW, previousKey: `pu:${anon.id}` });
    expect(person(db, `pu:${anon.id}`)).toMatchObject({ status: "deleted", memberOf: [], fields: { [PLAN]: FREE } });
    expect(person(db, "ann@customer.test")!.products?.map((p) => p.productUserId)).toEqual([anon.id]);
  });

  it("is kept, out of Everyone, when a product is revoked while they are in a list, and goes on an erase", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "dee");
    await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW });
    const dee = personIdOf(TENANT_ID, "dee@customer.test");
    const LIST = "lst_000000000001";
    const at = new Date(NOW).toISOString();
    db.seed("list_entries", deterministicListEntryId(TENANT_ID, LIST, dee), { tenantId: TENANT_ID, listId: LIST, object: "person", recordId: dee, personId: dee, companyId: null, stage: "opt_0000000a", stageAt: at, values: {}, addedAt: at, addedBy: by, how: "hand", updatedAt: at });
    db.seed("product_connections", CONNECTION_ID, { ...db.raw("product_connections", CONNECTION_ID), status: "revoked" });
    // A sync is not an erase: the record their list entry names stays, out of Everyone.
    const res = await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW + 60_000 });
    expect(res.outcome).not.toBe("deleted");
    expect(person(db, "dee@customer.test")).toMatchObject({ status: "deleted", memberOf: [] });
    // An erase still lets it go (its entries go with forgetGonePersonHistory).
    expect((await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW + 60_000, dryRun: true, erase: true })).outcome).toBe("deleted");
  });

  it("is kept, out of Everyone, when the team recorded messages to them, and goes on an erase", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "dee");
    await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW });
    const dee = personIdOf(TENANT_ID, "dee@customer.test");
    db.seed("person_messages", "pm_dee0000000000000001", { tenantId: TENANT_ID, personId: dee, direction: "out", channel: "email", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: new Date(NOW).toISOString(), by: "u_admin" });
    db.seed("product_connections", CONNECTION_ID, { ...db.raw("product_connections", CONNECTION_ID), status: "revoked" });
    const res = await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW + 60_000 });
    expect(res.outcome).not.toBe("deleted");
    expect(person(db, "dee@customer.test")).toMatchObject({ status: "deleted", memberOf: [] });
    expect((await syncPerson(ctx, "dee@customer.test", { db, nowMs: NOW + 60_000, dryRun: true, erase: true })).outcome).toBe("deleted");
  });

  it("goes with its values when its last product user is erased", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    const bea = seedUser(db, "bea");
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    await withPlan(db, "bea@customer.test");
    db.seed("product_users", bea.id, { ...db.raw("product_users", bea.id), status: "deleted" });
    expect((await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW, dryRun: true, erase: true })).outcome).toBe("deleted");
    await personAfterProductErase(ctx, "bea@customer.test", { db, nowMs: NOW });
    expect(person(db, "bea@customer.test")).toBeUndefined();
  });

  it("gets its field tags back from its values when it comes back into Everyone", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    await withPlan(db, "ada@customer.test");
    db.seed("signups", "sig_1", { ...db.raw("signups", "sig_1"), status: "deleted" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW + 60_000 });
    expect(person(db, "ada@customer.test")).toMatchObject({ status: "deleted", memberOf: [], fields: { [PLAN]: FREE } });
    // A value set while they are out of Everyone makes no tag either.
    await setRecordFieldValues(ctx, { object: "person", recordId: personIdOf(TENANT_ID, "ada@customer.test"), changes: { [PLAN]: null }, by, source: "editor" }, { db });
    await setRecordFieldValues(ctx, { object: "person", recordId: personIdOf(TENANT_ID, "ada@customer.test"), changes: { [PLAN]: FREE }, by, source: "editor" }, { db });
    expect(person(db, "ada@customer.test")!.memberOf).toEqual([]);
    seedSignup(db, "sig_2", { campaignId: "camp2", createdAt: new Date(NOW + 120_000).toISOString() });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW + 180_000 });
    expect(person(db, "ada@customer.test")!.memberOf).toEqual(expect.arrayContaining(["all", "launch:camp2", `field:${PLAN}:${FREE}`]));
  });
});

describe("moves on the timeline (AUDIENCE_TIMELINE_ENABLED)", () => {
  const moves = (db: FakeFirestore) =>
    (db.dump("ontology_events") as Array<{ kind: string; fieldId: string; personId: string; productUserId: string | null; properties: { before: unknown; after: unknown } }>)
      .filter((e) => e.kind === "record.field_changed" && e.fieldId.startsWith("sys."))
      .map((e) => [e.personId, e.fieldId, e.properties.before, e.properties.after, e.productUserId] as const);
  const on = () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_TIMELINE_ENABLED", "true");
  };
  afterEach(() => vi.unstubAllEnvs());

  it("records a stage move once, after the commit, with the product user it is about", async () => {
    on();
    const db = new FakeFirestore();
    seedWorld(db);
    const bea = seedUser(db, "bea");
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: T0 });
    const id = personIdOf(TENANT_ID, "bea@customer.test");
    expect(moves(db)).toEqual([
      [id, `sys.product.${CONNECTION_ID}`, false, true, bea.id],
      [id, `sys.stage.${CONNECTION_ID}`, null, "new", bea.id],
    ]);
    const res = await syncProductLink(ctx, await connection(db), bea, { db, nowMs: T0 + 3 * DAY });
    expect(res).toMatchObject({ outcome: "updated", changedAt: new Date(T0 + 3 * DAY).toISOString() });
    expect(moves(db).slice(2)).toEqual([[id, `sys.stage.${CONNECTION_ID}`, "new", "onboarding", bea.id]]);
    // The same sync again changes nothing and records nothing.
    await syncProductLink(ctx, await connection(db), bea, { db, nowMs: T0 + 3 * DAY });
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: T0 + 3 * DAY });
    expect(moves(db)).toHaveLength(3);
  });

  it("writes nothing twice when the same sync result is recorded again", async () => {
    on();
    const { appendEvents } = await import("@/lib/tenant");
    const { moveEvents, movesOf } = await import("./personMoves");
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    const res = await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    const before = db.dump("ontology_events").length;
    expect(before).toBe(1);
    const again = await appendEvents(ctx, moveEvents(res.personId as `ct_${string}`, res.changedAt!, movesOf(res)), { db });
    expect(again.written).toHaveLength(0);
    expect(again.duplicates).toHaveLength(1);
    expect(db.dump("ontology_events")).toHaveLength(before);
  });

  it("records nothing on a dry run, with moves skip, or while the switch is off", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1");
    seedSignup(db, "sig_2", { email: "kim@customer.test" });
    seedSignup(db, "sig_3", { email: "lee@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: NOW });
    on();
    await syncPerson(ctx, "kim@customer.test", { db, nowMs: NOW, dryRun: true });
    await syncPerson(ctx, "lee@customer.test", { db, nowMs: NOW, moves: "skip" });
    expect(db.dump("ontology_events")).toEqual([]);
  });

  it("records the moves of the person a product user left, under that person", async () => {
    on();
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_cal", { email: "cal@customer.test" });
    const cal = seedUser(db, "cal");
    await syncPerson(ctx, "cal@customer.test", { db, nowMs: NOW });
    const moved = { ...cal, email: "cal@new.test", emailNormalized: "cal@new.test" };
    db.seed("product_users", cal.id, { ...db.raw("product_users", cal.id), email: "cal@new.test", emailNormalized: "cal@new.test" });
    await syncProductLink(ctx, await connection(db), moved, { db, nowMs: NOW + 60_000, previousKey: "cal@customer.test" });
    const old = personIdOf(TENANT_ID, "cal@customer.test");
    const now = personIdOf(TENANT_ID, "cal@new.test");
    expect(moves(db).filter(([p, , , after]) => p === old && after === false)).toEqual([[old, `sys.product.${CONNECTION_ID}`, true, false, cal.id]]);
    expect(moves(db).filter(([p]) => p === now).map(([, f, , after]) => [f, after])).toEqual([
      [`sys.product.${CONNECTION_ID}`, true],
      [`sys.stage.${CONNECTION_ID}`, "new"],
    ]);
  });

  it("records nothing for a person who was deleted", async () => {
    on();
    const db = new FakeFirestore();
    seedWorld(db);
    const bea = seedUser(db, "bea");
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW });
    const written = db.dump("ontology_events").length;
    db.seed("product_users", bea.id, { ...db.raw("product_users", bea.id), status: "deleted" });
    expect((await syncPerson(ctx, "bea@customer.test", { db, nowMs: NOW })).outcome).toBe("deleted");
    expect(db.dump("ontology_events")).toHaveLength(written);
  });
});

describe("in more than one launch (LAUNCH_IDEAS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const SAM = "sam@example.com";
  const launch = (db: FakeFirestore, id: string, idea?: Record<string, unknown>) =>
    db.seed("campaigns", id, { tenantId: TENANT_ID, waitlistName: id, createdAt: ISO0, ...(idea ? { idea } : {}) });
  function world(): FakeFirestore {
    const db = new FakeFirestore();
    seedWorld(db);
    launch(db, "camp1");
    launch(db, "camp2");
    seedSignup(db, "sig_1", { email: SAM });
    seedSignup(db, "sig_2", { email: SAM, campaignId: "camp2" });
    return db;
  }

  it("tags someone in two launches while ideas are on, and drops the tag once they're off", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    const db = world();
    await syncPerson(ctx, SAM, { db, nowMs: NOW });
    expect(person(db, SAM)!.memberOf).toContain("launches:many");

    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "false");
    const r = await syncPerson(ctx, SAM, { db, nowMs: NOW + 1000 });
    expect(r.removed).toEqual(["launches:many"]);
    expect(person(db, SAM)!.memberOf).not.toContain("launches:many");
  });

  it("leaves out a launch marked Just a list", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    const db = world();
    launch(db, "camp2", { justAList: true });
    await syncPerson(ctx, SAM, { db, nowMs: NOW });
    expect(person(db, SAM)!.memberOf).toEqual(expect.arrayContaining(["launch:camp1", "launch:camp2"]));
    expect(person(db, SAM)!.memberOf).not.toContain("launches:many");
  });

  it("reads the Just a list launches only for someone in two or more", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    const db = new FakeFirestore();
    seedWorld(db);
    seedSignup(db, "sig_1", { email: SAM });
    await syncPerson(ctx, SAM, { db, nowMs: NOW });
    expect(db.collectionCalls("campaigns")).toBe(0);
    seedSignup(db, "sig_2", { email: SAM, campaignId: "camp2" });
    await syncPerson(ctx, SAM, { db, nowMs: NOW });
    expect(db.collectionCalls("campaigns")).toBeGreaterThan(0);
  });

  it("keeps the tag on the fast path for a product write, which never changes their launches", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    const db = world();
    const user = seedUser(db, "sam", { email: SAM, emailNormalized: SAM });
    const c = await connection(db);
    await syncProductLink(ctx, c, user, { db, nowMs: NOW });
    expect(person(db, SAM)!.memberOf).toContain("launches:many");
    const later = await syncProductLink(ctx, c, user, { db, nowMs: T0 + 3 * DAY });
    expect(later?.outcome).toBe("updated");
    expect(later?.removed).not.toContain("launches:many");
    expect(person(db, SAM)!.memberOf).toContain("launches:many");
  });
});
