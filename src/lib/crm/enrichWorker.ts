import { forTenant, getTenantById } from "@/lib/tenant";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction, type ActionTally } from "@/lib/plans/meter";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { EmailJob } from "@/lib/types/emailJob";
import type { Company } from "@/lib/types/company";
import type { TenantRepositories } from "@/lib/tenant/repository";
import { enrichCompany } from "@/lib/agents/marketIntel";
import { canonicalDomain } from "./identifiers";
import { buildSearchTokens } from "./searchTokens";

/** Default per-tenant daily cap on ACTUAL Gemini enrichment spend (§H3). */
const DEFAULT_DAILY_ENRICH_CAP = 100;

type JobOutcome = "done" | "drop";

/**
 * Link every contact at this company's domain to the company, and (when the
 * company is enriched) propagate the enrichment snapshot onto each contact.
 * One already linked to another company stays there: an admin or a list put them
 * at it, whatever domain their address is on. Also refreshes the denormalised
 * contactCount, of everyone linked, as some have no address at the domain.
 */
async function associateContacts(
  repo: TenantRepositories,
  company: Company,
  confidence: number | null = null,
): Promise<void> {
  const enriched = company.enrichmentStatus === "enriched";
  const contacts = await repo.contacts.find({
    where: [["emailDomain", "==", company.domain]],
  });
  for (const c of contacts) {
    if (c.companyId && c.companyId !== company.id) continue;
    const patch: Record<string, unknown> = {};
    if (c.companyId !== company.id) patch.companyId = company.id;
    const e = c.enrichment;
    const needsEnrichment = e.companyId !== company.id || (enriched && e.status !== "enriched");
    if (needsEnrichment) {
      patch.enrichment = {
        ...e,
        companyId: company.id,
        domain: company.domain,
        status: enriched ? "enriched" : e.status === "none" ? "pending" : e.status,
        source: enriched ? "agent1" : e.source,
        confidence: enriched ? confidence : e.confidence,
        enrichedAt: enriched ? company.enrichedAt ?? null : e.enrichedAt,
      };
    }
    if (Object.keys(patch).length > 0) await repo.contacts.update(c.id, patch);
  }
  await repo.companies.update(company.id, {
    contactCount: await repo.contacts.count([["companyId", "==", company.id]]),
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Process a `contact_enrich` job. Always materialises the company doc and
 * associates contacts (so the Companies tab populates even when enrichment is
 * gated off); calls Agent 1 only when the tenant opted in, the region/DPA gate
 * passes, and the per-tenant daily cap has room. Idempotent: an already-enriched
 * company short-circuits with no Gemini spend. Returns "drop" when capped so a
 * later signup at the same company re-enqueues and retries.
 */
export async function processContactEnrichJob(
  ctx: TenantContext,
  job: EmailJob,
  db?: FirestoreLike,
  /** AI credits: the worker run's company lookups, written once per brand as the run ends. */
  tally?: ActionTally,
): Promise<JobOutcome> {
  const companyId = String(job.payload.companyId ?? "");
  const domain = canonicalDomain(String(job.payload.domain ?? ""));
  const sampleEmail = job.payload.sampleEmail ? String(job.payload.sampleEmail) : null;
  if (!companyId || !domain) return "done"; // malformed payload — nothing to enrich

  const repo = forTenant(ctx, db);
  const now = new Date().toISOString();

  let company = await repo.companies.getById(companyId);
  if (!company) {
    try {
      company = await repo.companies.create(companyId, {
        domain,
        name: null,
        enrichmentStatus: "pending",
        profile: null,
        contactCount: 0,
        searchTokens: buildSearchTokens([domain]),
        updatedAt: now,
        createdAt: now,
      } as never);
    } catch {
      company = await repo.companies.getById(companyId); // raced create — re-read
    }
  }
  if (!company) return "done";

  // Already done — just (re)associate any newly-arrived contacts, no spend.
  if (company.enrichmentStatus === "enriched" || company.enrichmentStatus === "manual") {
    await associateContacts(repo, company, company.profile?.confidence ?? null);
    return "done";
  }

  // Gating: tenant opt-in + EU DPA. When blocked, keep company pending + linked.
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const crm = tenant?.crmConfig;
  const enrichmentEnabled = crm?.enrichmentEnabled === true;
  const regionOk = ctx.region === "us" || crm?.gdprDpaVerified === true;
  // Company lookups, per brand (AI_CREDITS_ENABLED only, decision 34): a brand whose plan leaves them
  // out keeps the company pending and linked, as when it hasn't opted in.
  if (!enrichmentEnabled || !regionOk || !(await brandCanUseCostly(ctx, "company_lookup", async () => tenant))) {
    await associateContacts(repo, company);
    return "done";
  }

  // Per-tenant daily cap on real Gemini spend (count of companies enriched today).
  const cap = crm?.dailyEnrichCap ?? DEFAULT_DAILY_ENRICH_CAP;
  const startOfDay = `${now.slice(0, 10)}T00:00:00.000Z`;
  const enrichedToday = await repo.companies.count([["enrichedAt", ">=", startOfDay]]);
  if (enrichedToday >= cap) {
    await associateContacts(repo, company);
    return "drop"; // free the key → retried after the daily window resets
  }

  await repo.companies.update(companyId, {
    enrichmentStatus: "processing",
    lastEnrichAttemptAt: now,
  });

  const result = await enrichCompany({
    region: ctx.region,
    domain,
    sampleEmail,
    // Localize the enrichment prose to the brand's default content language
    // (independent of `region`); unset ⇒ English.
    language: tenant?.defaultLocale ?? null,
    usage: aiUsage(ctx, "enrichment", { tenant }),
  });

  // The brand's web searches for research are used up this month: back in line, and tried again later.
  if (result.reason === "search_limit") {
    await repo.companies.update(companyId, { enrichmentStatus: "pending", lastError: "search_limit" });
    await associateContacts(repo, company);
    return "drop";
  }

  if (result.source === "agent1" && result.profile) {
    const profile = result.profile;
    // A look-up that finds no name leaves the one a pasted list gave it, before it started or since.
    const name = profile.name ?? (await repo.companies.getById(companyId))?.name ?? null;
    await repo.companies.update(companyId, {
      name,
      enrichmentStatus: "enriched",
      profile,
      source: "agent1",
      model: result.model,
      groundingUsed: result.groundingUsed,
      searchTokens: buildSearchTokens([name, domain, profile.industry]),
      enrichedAt: new Date().toISOString(),
      lastError: null,
    });
    // Counted made where it is saved (LOOPS_ENABLED, learning loops step 5).
    await countMade(ctx, "enrichment", (await learnedFor(ctx, "enrichment")).stamp, { type: "company", db });
    // AI credits: a company looked up and saved. A lookup that failed or waits costs nothing.
    if (tally) tally.add("company_lookup");
    else await countAction(ctx, "company_lookup", 1, { db });
    const fresh = (await repo.companies.getById(companyId)) ?? company;
    await associateContacts(repo, fresh, profile.confidence ?? null);
    return "done";
  }

  // Unconfigured / parse-failed: stay pending (auto-heals on a later run once
  // Gemini is configured); never throw — enrichment is best-effort.
  await repo.companies.update(companyId, {
    enrichmentStatus: "pending",
    lastError: result.reason ?? "unavailable",
  });
  await associateContacts(repo, company);
  return "done";
}
