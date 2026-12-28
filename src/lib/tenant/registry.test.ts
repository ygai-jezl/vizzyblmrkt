import { describe, it, expect } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import {
  domainGrantedElsewhere,
  getTenantByOrigin,
  getTenantById,
  getTenantsForUser,
  getTenantMembership,
  listAllTenants,
  sendingDomainHeldElsewhere,
} from "./registry";

function tenant(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tenantName: "Vizzybl AI",
    rootDomain: "vizzybl.ai",
    status: "active",
    region: "us",
    allowedOrigins: ["https://vizzybl.ai", "https://waitlist.vizzybl.ai"],
    billingTier: "mvp_free",
    ownerId: "usr_owner",
    createdAt: "2026-06-15T16:00:00Z",
    updatedAt: "2026-06-15T16:00:00Z",
    ...over,
  };
}

describe("tenant registry", () => {
  it("resolves a tenant from an allow-listed origin", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant());

    expect((await getTenantByOrigin("https://waitlist.vizzybl.ai", db))?.id).toBe(
      "ten_A",
    );
  });

  it("returns null for an origin that is not allow-listed (no tenant leak)", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant());

    expect(await getTenantByOrigin("https://evil.example", db)).toBeNull();
  });

  it("getTenantById returns null for an unknown id", async () => {
    const db = new FakeFirestore();
    expect(await getTenantById("nope", db)).toBeNull();
  });

  it("listAllTenants enumerates every tenant across regions (for the scheduled worker)", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_us", tenant({ region: "us" }));
    db.seed("tenants", "ten_eu", tenant({ region: "eu", rootDomain: "yougrow.ai" }));
    db.seed("tenants", "ten_asia", tenant({ region: "asia" }));

    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_asia", "ten_eu", "ten_us"]);
    expect(all.map((t) => t.region).sort()).toEqual(["asia", "eu", "us"]);
  });

  it("a damaged emailStyle reads as none and never breaks a tenant read (the crons use listAllTenants)", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyle: { headerColor: "red" } }));
    db.seed("tenants", "ten_B", tenant());

    const one = await getTenantById("ten_A", db);
    expect(one?.id).toBe("ten_A");
    expect(one?.emailStyle).toBeUndefined();
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B"]);
    expect(all.every((t) => t.emailStyle === undefined)).toBe(true);
  });

  it("a damaged header option drops alone: the Email style still loads with its colours and logo", async () => {
    const style = {
      logo: { id: "logo_1", filename: "0f8fad5b-d9cb-469f-a165-70867728950e.png", width: 120, height: 40 },
      companyName: null,
      headerColor: "#7c3aed",
      accentColor: "#ff6b35",
    };
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyle: { ...style, headerGradientColor: "purple", headerText: "white" } }));
    db.seed("tenants", "ten_B", tenant({ emailStyle: { ...style, headerGradientColor: "#4f46e5", headerText: "pink" } }));

    const a = (await getTenantById("ten_A", db))?.emailStyle;
    expect(a).toMatchObject({ ...style, headerText: "white" });
    expect(a?.headerGradientColor).toBeUndefined();
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B"]);
    const b = all.find((t) => t.id === "ten_B")?.emailStyle;
    expect(b).toMatchObject({ ...style, headerGradientColor: "#4f46e5" });
    expect(b?.headerText).toBeUndefined();
  });

  it("a damaged header image drops alone: the Email style still loads with its colours and logo", async () => {
    const style = {
      logo: { id: "logo_1", filename: "0f8fad5b-d9cb-469f-a165-70867728950e.png", width: 120, height: 40 },
      companyName: null,
      headerColor: "#7c3aed",
      accentColor: "#ff6b35",
    };
    const image = { id: "hdr_1", filename: "3f2504e0-4f89-41d3-9a0c-0305e82c3301.jpg", width: 1200, height: 300 };
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyle: { ...style, headerImage: { ...image, filename: "x.webp" } } }));
    db.seed("tenants", "ten_B", tenant({ emailStyle: { ...style, headerImage: image } }));

    const a = (await getTenantById("ten_A", db))?.emailStyle;
    expect(a).toMatchObject(style);
    expect(a?.headerImage).toBeUndefined();
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B"]);
    expect(all.find((t) => t.id === "ten_A")?.emailStyle).toMatchObject(style);
    expect(all.find((t) => t.id === "ten_A")?.emailStyle?.headerImage).toBeUndefined();
    expect(all.find((t) => t.id === "ten_B")?.emailStyle).toMatchObject({ ...style, headerImage: image });
  });

  it("reads the organisation link and the plan copy", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ organisationId: "org_ten_A", orgPlan: "pro" }));

    const one = await getTenantById("ten_A", db);
    expect(one?.organisationId).toBe("org_ten_A");
    expect(one?.orgPlan).toBe("pro");
  });

  it("a damaged plan copy or organisation link reads as none (open), and every brand still lists", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ organisationId: "org_ten_A", orgPlan: "platinum" }));
    db.seed("tenants", "ten_B", tenant({ organisationId: 42, orgPlan: "free" }));
    db.seed("tenants", "ten_C", tenant());

    const a = await getTenantById("ten_A", db);
    expect(a?.orgPlan).toBeUndefined();
    expect(a?.organisationId).toBe("org_ten_A");
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B", "ten_C"]);
    const b = all.find((t) => t.id === "ten_B");
    expect(b?.organisationId).toBeUndefined();
    expect(b?.orgPlan).toBe("free");
    expect(all.find((t) => t.id === "ten_C")?.orgPlan).toBeUndefined();
  });

  it("a brand written without billingTier still parses (nothing reads it)", async () => {
    const db = new FakeFirestore();
    const { billingTier: _unused, ...rest } = tenant();
    db.seed("tenants", "ten_A", rest);

    const one = await getTenantById("ten_A", db);
    expect(one?.id).toBe("ten_A");
    expect(one?.billingTier).toBeUndefined();
  });

  it("a damaged emailStyleSuggestion reads as none and the tenant still loads", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyleSuggestion: { headerColor: "navy", brief: "x".repeat(4000) } }));

    const one = await getTenantById("ten_A", db);
    expect(one?.id).toBe("ten_A");
    expect(one?.emailStyleSuggestion).toBeUndefined();
    expect((await listAllTenants(db)).map((t) => t.id)).toEqual(["ten_A"]);
  });

  it("a suggestion with a damaged header option reads as none (it's strict) and the tenant still loads", async () => {
    const suggestion = {
      logoId: null,
      companyName: null,
      headerColor: "#7c3aed",
      accentColor: "#ff6b35",
      source: "chat",
      brief: "Make the header a gradient",
      notes: [],
      suggestedBy: "usr_admin",
      suggestedAt: "2026-09-28T10:00:00.000Z",
    };
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyleSuggestion: { ...suggestion, headerGradientColor: "purple" } }));
    db.seed("tenants", "ten_B", tenant({ emailStyleSuggestion: { ...suggestion, headerGradientColor: "#4f46e5", headerText: "white" } }));

    const one = await getTenantById("ten_A", db);
    expect(one?.id).toBe("ten_A");
    expect(one?.emailStyleSuggestion).toBeUndefined();
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B"]);
    expect(all.find((t) => t.id === "ten_B")?.emailStyleSuggestion).toMatchObject({
      headerGradientColor: "#4f46e5",
      headerText: "white",
    });
  });

  it("a suggestion with a bad header image id reads as none (it's strict) and the tenant still loads", async () => {
    const suggestion = {
      logoId: null,
      companyName: null,
      headerColor: "#7c3aed",
      accentColor: "#ff6b35",
      source: "chat",
      brief: "Use my Spring banner as the email header",
      notes: [],
      suggestedBy: "usr_admin",
      suggestedAt: "2026-09-28T10:00:00.000Z",
    };
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant({ emailStyleSuggestion: { ...suggestion, headerImageId: "../hdr" } }));
    db.seed("tenants", "ten_B", tenant({ emailStyleSuggestion: { ...suggestion, headerImageId: "hdr_spring" } }));

    const one = await getTenantById("ten_A", db);
    expect(one?.id).toBe("ten_A");
    expect(one?.emailStyleSuggestion).toBeUndefined();
    const all = await listAllTenants(db);
    expect(all.map((t) => t.id).sort()).toEqual(["ten_A", "ten_B"]);
    expect(all.find((t) => t.id === "ten_A")?.emailStyleSuggestion).toBeUndefined();
    expect(all.find((t) => t.id === "ten_B")?.emailStyleSuggestion).toMatchObject({ headerImageId: "hdr_spring" });
  });

  it("listAllTenants returns an empty list when there are no tenants", async () => {
    expect(await listAllTenants(new FakeFirestore())).toEqual([]);
  });

  it("lists all tenant associations for a user", async () => {
    const db = new FakeFirestore();
    db.seed("tenant_users", "tu1", {
      userId: "usr_1",
      tenantId: "ten_A",
      role: "admin",
      joinedAt: "2026-06-15T16:00:00Z",
    });
    db.seed("tenant_users", "tu2", {
      userId: "usr_1",
      tenantId: "ten_B",
      role: "member",
      joinedAt: "2026-06-15T16:00:00Z",
    });
    db.seed("tenant_users", "tu3", {
      userId: "usr_2",
      tenantId: "ten_A",
      role: "admin",
      joinedAt: "2026-06-15T16:00:00Z",
    });

    const got = await getTenantsForUser("usr_1", db);
    expect(got.map((t) => t.tenantId).sort()).toEqual(["ten_A", "ten_B"]);
  });

  it("getTenantMembership returns the membership for an existing user↔tenant pair", async () => {
    const db = new FakeFirestore();
    db.seed("tenant_users", "tu1", {
      userId: "usr_1",
      tenantId: "ten_A",
      role: "admin",
      joinedAt: "2026-06-15T16:00:00Z",
    });
    db.seed("tenant_users", "tu2", {
      userId: "usr_1",
      tenantId: "ten_B",
      role: "member",
      joinedAt: "2026-06-15T16:00:00Z",
    });

    const m = await getTenantMembership("usr_1", "ten_B", db);
    expect(m).toMatchObject({ userId: "usr_1", tenantId: "ten_B", role: "member" });
  });

  it("getTenantMembership returns null when the user is not a member of that tenant", async () => {
    const db = new FakeFirestore();
    db.seed("tenant_users", "tu1", {
      userId: "usr_1",
      tenantId: "ten_A",
      role: "admin",
      joinedAt: "2026-06-15T16:00:00Z",
    });

    expect(await getTenantMembership("usr_1", "ten_B", db)).toBeNull();
    expect(await getTenantMembership("usr_2", "ten_A", db)).toBeNull();
  });
});

describe("a sending domain another brand has, or had", () => {
  const listing = (domain: string, status = "pending") => ({ emailSenderConfig: { domains: [{ domain, status }] } });

  it("is seen whether it is verified or not, however it was typed, and a brand's own never counts", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant(listing("Mail.Fernhill.example.")));
    db.seed("tenants", "ten_B", tenant(listing("mail.fernhill.example", "verified")));
    expect(await sendingDomainHeldElsewhere(["mail.fernhill.example"], "ten_B", db)).toBe(true);
    expect(await sendingDomainHeldElsewhere(["mail.fernhill.example"], "ten_C", db)).toBe(true);
    expect(await sendingDomainHeldElsewhere(["fernhill.example"], "ten_B", db)).toBe(false);
    await db.collection("tenants").doc("ten_A").delete();
    expect(await sendingDomainHeldElsewhere(["mail.fernhill.example"], "ten_B", db)).toBe(false);
  });

  it("reads past brands with no domains, or a damaged list", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenant());
    db.seed("tenants", "ten_B", tenant({ emailSenderConfig: { domains: "none" } }));
    db.seed("tenants", "ten_C", tenant({ emailSenderConfig: { domains: [null, {}, { domain: 7 }] } }));
    expect(await sendingDomainHeldElsewhere(["mail.fernhill.example"], "ten_me", db)).toBe(false);
  });

  it("stays on the log after the brand is gone, over more names than one query takes", async () => {
    const db = new FakeFirestore();
    db.seed("domain_grants", "g1", { tenantId: "ten_gone", host: "fernhill.example", action: "revoke", createdAt: "2026-12-01T00:00:00Z" });
    const deep = Array.from({ length: 40 }, (_, i) => `n${i}.fernhill.example`);
    expect(await domainGrantedElsewhere([...deep, "fernhill.example"], "ten_me", db)).toBe(true);
    expect(await domainGrantedElsewhere(["fernhill.example"], "ten_gone", db)).toBe(false);
    expect(await domainGrantedElsewhere(deep, "ten_me", db)).toBe(false);
  });
});
