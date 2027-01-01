import { describe, it, expect, vi, beforeEach } from "vitest";

// Keep forTenant/TenantIsolationError real; stub only the control-plane tenant read.
const getTenantById = vi.fn();
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  getTenantById: (...a: unknown[]) => getTenantById(...a),
}));

const enrichCompany = vi.fn();
vi.mock("@/lib/agents/marketIntel", () => ({
  enrichCompany: (...a: unknown[]) => enrichCompany(...a),
}));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { EmailJob } from "@/lib/types/emailJob";
import type { Tenant } from "@/lib/types/tenant";
import { deterministicCompanyId, deterministicContactId } from "./identifiers";
import { processContactEnrichJob } from "./enrichWorker";
import { buildSearchTokens } from "./searchTokens";
import { ActionTally } from "@/lib/plans/meter";

const ctx: TenantContext = { tenantId: "ten_a", region: "us", source: "system" };
const DOMAIN = "acme.com";
const companyId = deterministicCompanyId(ctx.tenantId, DOMAIN);

function enrichJob(): EmailJob {
  return {
    id: `enrich:company:${companyId}`,
    tenantId: ctx.tenantId,
    campaignId: "camp1",
    type: "contact_enrich",
    status: "processing",
    dedupeKey: `enrich:company:${companyId}`,
    scheduledAt: "t0",
    attempts: 1,
    payload: { companyId, domain: DOMAIN, sampleEmail: "jo@acme.com" },
    createdAt: "t0",
  } as EmailJob;
}

async function seedContact(db: FakeFirestore, over: Record<string, unknown> = {}, key = "jo@acme.com") {
  const repo = forTenant(ctx, db);
  const id = deterministicContactId(ctx.tenantId, key);
  await repo.contacts.create(id, {
    contactKey: "jo@acme.com",
    email: "jo@acme.com",
    firstName: "Jo",
    status: "active",
    verified: true,
    consentStatus: "verified_active",
    emailDomain: DOMAIN,
    isCorporateDomain: true,
    companyId: null,
    campaigns: [],
    campaignIds: ["camp1"],
    totalReferred: 0,
    enrichment: { status: "pending", companyId, domain: DOMAIN },
    searchTokens: [],
    firstSeenAt: "t0",
    updatedAt: "t0",
    createdAt: "t0",
    ...over,
  } as never);
  return id;
}

function tenantWith(crmConfig: Tenant["crmConfig"]): Tenant {
  return { id: ctx.tenantId, region: "us", crmConfig } as Tenant;
}

beforeEach(() => {
  getTenantById.mockReset();
  enrichCompany.mockReset();
});

describe("processContactEnrichJob", () => {
  it("enriches and associates contacts when the tenant has opted in (US)", async () => {
    const db = new FakeFirestore();
    const contactId = await seedContact(db);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
    enrichCompany.mockResolvedValue({
      profile: { name: "Acme Inc", industry: "SaaS", confidence: 0.9 },
      source: "agent1",
      model: "gemini-3.8-flash",
      groundingUsed: true,
    });

    const outcome = await processContactEnrichJob(ctx, enrichJob(), db);
    expect(outcome).toBe("done");
    expect(enrichCompany).toHaveBeenCalledOnce();

    const repo = forTenant(ctx, db);
    const company = await repo.companies.getById(companyId);
    expect(company?.enrichmentStatus).toBe("enriched");
    expect(company?.name).toBe("Acme Inc");
    expect(company?.contactCount).toBe(1);

    const contact = await repo.contacts.getById(contactId);
    expect(contact?.companyId).toBe(companyId);
    expect(contact?.enrichment.status).toBe("enriched");
    expect(contact?.enrichment.confidence).toBe(0.9);
  });

  it("keeps the name a pasted list gave the company when the look-up finds none, and takes the one it finds", async () => {
    for (const [found, name] of [[null, "Acme Tools"], ["Acme Inc", "Acme Inc"]] as const) {
      const db = new FakeFirestore();
      const repo = forTenant(ctx, db);
      await repo.companies.create(companyId, { domain: DOMAIN, name: "Acme Tools", enrichmentStatus: "pending", profile: null, contactCount: 0, searchTokens: [], updatedAt: "t0", createdAt: "t0" } as never);
      getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
      enrichCompany.mockResolvedValue({ profile: { name: found, industry: "Hardware", confidence: 0.4 }, source: "agent1", model: "gemini-3.8-flash", groundingUsed: true });
      expect(await processContactEnrichJob(ctx, enrichJob(), db)).toBe("done");
      const company = await repo.companies.getById(companyId);
      expect(company).toMatchObject({ name, enrichmentStatus: "enriched" });
      expect(company!.searchTokens).toEqual(expect.arrayContaining(buildSearchTokens([name])));
    }
  });

  it("keeps the name a pasted list gave the company while the look-up ran", async () => {
    const db = new FakeFirestore();
    const repo = forTenant(ctx, db);
    await repo.companies.create(companyId, { domain: DOMAIN, name: null, enrichmentStatus: "pending", profile: null, contactCount: 0, searchTokens: [], updatedAt: "t0", createdAt: "t0" } as never);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
    enrichCompany.mockImplementationOnce(async () => {
      await repo.companies.update(companyId, { name: "Acme Tools" } as never);
      return { profile: { name: null, industry: "Hardware", confidence: 0.4 }, source: "agent1", model: "gemini-3.8-flash", groundingUsed: true };
    });
    expect(await processContactEnrichJob(ctx, enrichJob(), db)).toBe("done");
    expect(await repo.companies.getById(companyId)).toMatchObject({ name: "Acme Tools", enrichmentStatus: "enriched" });
  });

  it("leaves someone linked to another company there, and counts everyone linked to this one", async () => {
    const db = new FakeFirestore();
    const jo = await seedContact(db);
    // At a firm an admin added them to, though their address is on this domain.
    const lee = await seedContact(db, { contactKey: "lee@acme.com", email: "lee@acme.com", companyId: "co_firm", enrichment: { status: "none", companyId: "co_firm", domain: DOMAIN } }, "lee@acme.com");
    // Linked by hand, and known only by their LinkedIn page.
    for (const key of ["li:kim-sample", "li:ana-demo"]) await seedContact(db, { contactKey: key, email: null, emailDomain: null, companyId, enrichment: { status: "none", companyId, domain: null } }, key);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
    enrichCompany.mockResolvedValue({ profile: { name: "Acme Inc", industry: "SaaS", confidence: 0.9 }, source: "agent1", model: "gemini-3.8-flash", groundingUsed: true });
    await processContactEnrichJob(ctx, enrichJob(), db);
    const repo = forTenant(ctx, db);
    expect(await repo.contacts.getById(jo)).toMatchObject({ companyId, enrichment: { status: "enriched", companyId } });
    expect(await repo.contacts.getById(lee)).toMatchObject({ companyId: "co_firm", enrichment: { status: "none", companyId: "co_firm" } });
    expect((await repo.companies.getById(companyId))?.contactCount).toBe(3);
  });

  it("puts the company back in line at the month's web search cap", async () => {
    const db = new FakeFirestore();
    await seedContact(db);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
    enrichCompany.mockResolvedValue({ profile: null, source: "unavailable", model: null, groundingUsed: false, reason: "search_limit" });
    expect(await processContactEnrichJob(ctx, enrichJob(), db)).toBe("drop");
    const company = await forTenant(ctx, db).companies.getById(companyId);
    expect(company).toMatchObject({ enrichmentStatus: "pending", lastError: "search_limit" });
    expect(enrichCompany.mock.calls[0]![0]).toHaveProperty("usage");
  });

  it("materialises a pending company and associates WITHOUT spending when not opted in", async () => {
    const db = new FakeFirestore();
    const contactId = await seedContact(db);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: false } as never));

    const outcome = await processContactEnrichJob(ctx, enrichJob(), db);
    expect(outcome).toBe("done");
    expect(enrichCompany).not.toHaveBeenCalled();

    const repo = forTenant(ctx, db);
    const company = await repo.companies.getById(companyId);
    expect(company?.enrichmentStatus).toBe("pending");
    const contact = await repo.contacts.getById(contactId);
    expect(contact?.companyId).toBe(companyId); // still linked for the Companies tab
  });

  it("does NOT enrich an EU tenant without a DPA acknowledgement", async () => {
    const db = new FakeFirestore();
    await seedContact(db);
    const euCtx: TenantContext = { ...ctx, region: "eu" };
    getTenantById.mockResolvedValue(
      tenantWith({ enrichmentEnabled: true, gdprDpaVerified: false } as never),
    );

    const outcome = await processContactEnrichJob(euCtx, enrichJob(), db);
    expect(outcome).toBe("done");
    expect(enrichCompany).not.toHaveBeenCalled();
    const company = await forTenant(euCtx, db).companies.getById(companyId);
    expect(company?.enrichmentStatus).toBe("pending");
  });

  it("drops (frees the key) when the daily cap is reached", async () => {
    const db = new FakeFirestore();
    await seedContact(db);
    getTenantById.mockResolvedValue(
      tenantWith({ enrichmentEnabled: true, dailyEnrichCap: 1 } as never),
    );
    // Pre-seed one company already enriched today → cap of 1 is hit.
    await forTenant(ctx, db).companies.create("co_other", {
      domain: "other.com",
      enrichmentStatus: "enriched",
      contactCount: 0,
      searchTokens: [],
      enrichedAt: new Date().toISOString(),
      updatedAt: "t0",
      createdAt: "t0",
    } as never);

    const outcome = await processContactEnrichJob(ctx, enrichJob(), db);
    expect(outcome).toBe("drop");
    expect(enrichCompany).not.toHaveBeenCalled();
  });
});

describe("company lookups and AI credits", () => {
  const found = { profile: { name: "Acme Inc", industry: "SaaS", confidence: 0.9 }, source: "agent1", model: "gemini-3.8-flash", groundingUsed: true };

  it("tallies each company looked up, for one write when the worker run ends", async () => {
    const db = new FakeFirestore();
    await seedContact(db);
    getTenantById.mockResolvedValue(tenantWith({ enrichmentEnabled: true } as never));
    enrichCompany.mockResolvedValue(found);
    const tally = new ActionTally();
    await processContactEnrichJob(ctx, enrichJob(), db, tally);
    expect(tally.get("company_lookup")).toBe(1);
    // Already enriched: no spend, nothing more counted.
    await processContactEnrichJob(ctx, enrichJob(), db, tally);
    expect(tally.get("company_lookup")).toBe(1);
  });

  it("writes a worker run's company lookups for the brand once, however many there were", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const { processEmailJobs } = await import("@/lib/email/delivery");
      const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
      const db = new FakeFirestore();
      getTenantById.mockResolvedValue({ ...tenantWith({ enrichmentEnabled: true } as never), orgPlan: "pro" } as Tenant);
      enrichCompany.mockResolvedValue(found);
      // Two new domains signed up: two lookup jobs due for the same brand.
      for (const domain of ["acme.com", "globex.com"]) {
        const id = deterministicCompanyId(ctx.tenantId, domain);
        db.seed("email_jobs", `enrich:company:${id}`, {
          ...enrichJob(),
          id: `enrich:company:${id}`,
          dedupeKey: `enrich:company:${id}`,
          status: "pending",
          attempts: 0,
          scheduledAt: "2026-01-01T00:00:00.000Z",
          payload: { companyId: id, domain, sampleEmail: `jo@${domain}` },
        });
      }
      const writes = vi.spyOn(db, "collection");
      expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ processed: 2, done: 2 });
      expect(enrichCompany).toHaveBeenCalledTimes(2);
      expect(writes.mock.calls.filter(([name]) => name === "usage_meters")).toHaveLength(1);
      expect((await forTenant(ctx, db).usageMeters.getById(usageMeterId(ctx.tenantId, meterMonth(new Date()))))?.actions).toEqual({ company_lookup: 2 });
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("counts nothing for a lookup that failed, waits at the cap or wasn't asked for", async () => {
    const tally = new ActionTally();
    for (const [config, result] of [
      [{ enrichmentEnabled: true }, { profile: null, source: "unavailable", model: null, groundingUsed: false, reason: "search_limit" }],
      [{ enrichmentEnabled: true }, { profile: null, source: "unavailable", model: null, groundingUsed: false, reason: "parse_failed" }],
      [{ enrichmentEnabled: false }, found],
    ] as const) {
      const db = new FakeFirestore();
      await seedContact(db);
      getTenantById.mockResolvedValue(tenantWith(config as never));
      enrichCompany.mockResolvedValue(result);
      await processContactEnrichJob(ctx, enrichJob(), db, tally);
    }
    expect(tally.get("company_lookup")).toBe(0);
  });

  it("looks up no company for a Free brand with AI credits on, and for every brand with them off (decision 34)", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    const free = { ...tenantWith({ enrichmentEnabled: true } as never), orgPlan: "free" } as Tenant;
    try {
      const db = new FakeFirestore();
      await seedContact(db);
      getTenantById.mockResolvedValue(free);
      enrichCompany.mockResolvedValue(found);
      await processContactEnrichJob(ctx, enrichJob(), db);
      expect(enrichCompany).toHaveBeenCalledOnce();

      vi.stubEnv("AI_CREDITS_ENABLED", "true");
      enrichCompany.mockClear();
      const held = new FakeFirestore();
      await seedContact(held);
      expect(await processContactEnrichJob(ctx, enrichJob(), held, new ActionTally())).toBe("done");
      expect(enrichCompany).not.toHaveBeenCalled();
      expect((await forTenant(ctx, held).companies.getById(companyId))?.enrichmentStatus).toBe("pending");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
