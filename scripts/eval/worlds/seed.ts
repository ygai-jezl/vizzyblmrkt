import { bridge, fakeVector } from "./bridge";
import type { BrandSeed, CompetitorSeed, Person } from "./seeds";
import { WORLD_NOW, WORLD_ORIGIN } from "./harness";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { attachBrandToOrganisation, ensureBrandOrganisation } from "@/lib/tenant/organisations";
import { appendTurns, confirmLearned, endConversation, saveLearned, startConversation } from "@/lib/onboarding/store";
import { upsertPostMetricSnapshot, writePostMeasurement } from "@/lib/tenant/postPerformance";
import { postPerformanceDocId } from "@/lib/types/postPerformance";
import { CampaignSettingsSchema, defaultCampaignSettings } from "@/lib/admin/campaignSettings";
import { createLaunch } from "@/lib/admin/createLaunch";
import { createSignup } from "@/lib/waitlist/signupService";
import { recordSignupContact } from "@/lib/crm/contactService";
import { consentOnSignup } from "@/lib/consent/record";
import { workScopeFor } from "@/lib/work/scope";
import { addTask } from "@/lib/work/service";
import { addLogEntry } from "@/lib/work/log";
import { monitorCompetitor } from "@/lib/competitors/store";
import { advanceCompetitor } from "@/lib/competitors/steps";
import { indexSources } from "@/lib/search/indexer";
import { createConnection } from "@/lib/connect/keys";
import { patchUser } from "@/lib/connect/v2/users";
import { productUserDocId } from "@/lib/connect/profile";
import { createLifecycleJourney } from "@/lib/lifecycle/service";
import { createWorkspace } from "@/lib/admin/workspaces";
import { createListRequest } from "@/lib/lists/adminApi";
import { faqAgentChange } from "@/lib/raise/said/faqApi";
import { composeNextAction } from "@/lib/nextAction/service";
import { countWidgetView } from "@/lib/metrics/dailyCounts";
import { optionFor, resultOptions } from "@/lib/results/options";
import { runResultWeeks } from "@/lib/results/tick";
import { setTenantResultPick } from "@/lib/tenant/control";

/**
 * Each made-up brand written into the fake databases through each feature's own store functions,
 * as the app writes them when people use it. The brand's own record and its team's rows are the
 * one exception: they are the registry every store reads first, written as the app's tests write
 * them (FakeFirestore.seed), since no store function makes a brand from nothing.
 */

/** Moves the frozen clock while seeding, so a record can be written days before the world's now. */
export interface Clock {
  at(iso: string): void;
  reset(): void;
}

/** What the families need of a seeded brand: the ids its records got. */
export interface Seeded {
  launchId: string;
  /** The founder's first chat with Vizzy, kept in About your business. */
  conversationId: string;
  connectionId: string;
  journeyId: string;
  /** The product user in view on a person's page. */
  personId: string;
  workspaceId: string;
}

const DAY = 86_400_000;
export const daysAgo = (n: number, hour = 9) => {
  const d = new Date(Date.parse(WORLD_NOW) - n * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

export const ctxOf = (b: { tenantId: string; region: BrandSeed["region"] }, p: Person): TenantContext => ({
  tenantId: b.tenantId,
  region: b.region,
  userId: p.uid,
  role: p.role,
  email: p.email,
  emailVerified: true,
  source: "agent",
});

/** The brand's own record and its team, in the control plane. */
function registry(b: BrandSeed): void {
  const control = bridge().dbs["(default)"]!;
  const at = daysAgo(120);
  const brands = [{ tenantId: b.tenantId, name: b.name, region: b.region, timeZone: b.timeZone, domain: b.domain }, ...b.siblings.map((s) => ({ ...s, domain: `${s.key}.test` }))];
  for (const x of brands) {
    control.seed("tenants", x.tenantId, {
      tenantName: x.name,
      rootDomain: x.domain,
      faviconUrl: "",
      ownerId: b.owner.uid,
      status: "active",
      region: x.region,
      allowedOrigins: [`https://${x.domain}`],
      timeZone: x.timeZone,
      createdAt: at,
      updatedAt: at,
    });
    for (const p of [b.owner, ...b.team]) {
      bridge().users.set(p.uid, { displayName: p.name, email: p.email });
      control.seed("tenant_users", `${p.uid}_${x.tenantId}`, { userId: p.uid, tenantId: x.tenantId, role: p.role, joinedAt: at });
    }
  }
}

async function organisation(b: BrandSeed): Promise<void> {
  const made = await ensureBrandOrganisation(b.tenantId, { plan: b.organisation.plan, createdBy: b.owner.uid, ownerIds: [b.owner.uid], name: b.organisation.name });
  if (made.status !== "created" || !made.organisationId) throw new Error(`${b.key}: no organisation (${made.status})`);
  for (const s of b.siblings) {
    const r = await attachBrandToOrganisation(s.tenantId, made.organisationId, { actor: b.owner.uid });
    if (r !== "moved") throw new Error(`${b.key}: ${s.key} did not join the organisation (${r})`);
  }
}

/** The founder's first chat with Vizzy, ended, learned from and confirmed in About your business. */
async function profile(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<string> {
  clock.at(daysAgo(60));
  const started = await startConversation(ctx, { model: "made-up-model", source: "chat" });
  if (!started.ok) throw new Error(`${b.key}: no conversation (${started.error})`);
  const id = started.value.id;
  const turns = b.profile.said.flatMap((text, i) => [
    { who: "vizzy" as const, text: i === 0 ? "Tell me about your business." : "What else should I know?", atSec: i * 40 },
    { who: "member" as const, text, atSec: i * 40 + 20 },
  ]);
  const added = await appendTurns(ctx, id, { from: 0, turns });
  if (!added.ok) throw new Error(`${b.key}: turns not kept (${added.error})`);
  const ended = await endConversation(ctx, id, { reason: "person" });
  if (!ended.ok) throw new Error(`${b.key}: conversation not ended (${ended.error})`);
  const a = b.profile.answers;
  const learned = await saveLearned(ctx, id, {
    answers: {
      who: { value: a.who, words: b.profile.said[0]! },
      run: { value: a.run, words: b.profile.said[0]! },
      stage: { value: a.stage, words: b.profile.said[0]! },
      want: { value: a.want, words: b.profile.said[3]! },
    },
    facts: b.profile.facts.map((f, i) => ({ id: `f${i}`, ...f })),
    model: "made-up-model",
    at: daysAgo(60),
  });
  if (!learned.ok) throw new Error(`${b.key}: nothing learned (${learned.error})`);
  const kept = await confirmLearned(ctx, id, { answers: a, keep: b.profile.facts.map((_, i) => `f${i}`) });
  if (!kept.ok) throw new Error(`${b.key}: profile not confirmed (${kept.error})`);
  return id;
}

/** Each post's numbers as the post statistics job keeps them: a snapshot, then the settled week. */
async function posts(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<void> {
  for (const p of b.posts) {
    const publishedAt = daysAgo(p.daysAgo, 14);
    const raw = { impressions: p.impressions, likes: p.likes, comments: p.comments, shares: p.shares, ...(p.clicks !== undefined ? { clicks: p.clicks } : {}) };
    const id = postPerformanceDocId(b.tenantId, p.channel, p.id);
    const settled = p.daysAgo >= 7;
    const at = settled ? daysAgo(p.daysAgo - 7, 14) : WORLD_NOW;
    clock.at(at);
    await upsertPostMetricSnapshot(ctx, {
      id,
      base: { channel: p.channel, sourcePostId: p.id, workspaceId: "ws_posts", contentPlanId: "plan_posts", nodeId: `node_${p.id}`, publishedAt, body: p.body },
      snapshot: { at, ageHours: (Date.parse(at) - Date.parse(publishedAt)) / 3_600_000, source: p.channel === "x" ? "x" : "linkedin_org", raw },
    });
    if (settled) {
      const actions = p.likes + p.comments + p.shares;
      await writePostMeasurement(ctx, id, { windowClosedAt: at, ageHoursAtMeasure: 168, metrics: raw, actions, ER: Math.round((actions / p.impressions) * 10_000) / 10_000, composite: actions });
    }
  }
}

/**
 * The brand's launch, made as the launch form makes it, and its first sign-ups, each kept as the
 * sign-up route keeps it (src/app/api/waitlist/[campaignId]/signup/route.ts): the person's contact,
 * then their agreement. So the audience counts and the raise evidence see the same people the
 * launch's sign-ups do.
 */
async function launch(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<string> {
  clock.at(daysAgo(45));
  // What the new launch form starts from, named and checked as the launch route checks it.
  const settings = CampaignSettingsSchema.parse({ ...defaultCampaignSettings(), waitlistName: b.launch.name, productName: b.launch.name, usesFirstnameLastname: true });
  const repo = forTenant(ctx);
  const id = await createLaunch(repo.campaigns, b.launch.slug, { ...settings, createdAt: daysAgo(45) } as Parameters<typeof createLaunch>[2], { explicit: true });
  const campaign = (await repo.campaigns.getById(id)) as Campaign | null;
  if (!campaign) throw new Error(`${b.key}: launch not made`);
  for (let i = 1; i <= b.launch.signups; i += 1) {
    const at = daysAgo(Math.max(0, 20 - i * 2), 10);
    clock.at(at);
    const made = await createSignup(ctx, campaign, { email: `reader${i}@example.com`, firstName: `Reader${i}`, lastName: "Example" } as Parameters<typeof createSignup>[2], { now: at, tenantId: b.tenantId, hostedPageBaseUrl: WORLD_ORIGIN });
    await recordSignupContact(ctx, campaign, made.signup);
    if (made.signup.status === "verified_active") await consentOnSignup(ctx, made.signup, "sign_up_form", { nowIso: at });
  }
  // A week of visits to its hosted page, by source, for get_page_results (website builder slice 2).
  const sources = ["search", "ai", "direct", "social"] as const;
  for (let d = 0; d < 7; d += 1) {
    for (let i = 0; i < 6; i += 1) {
      await countWidgetView(ctx, id, { nowMs: Date.parse(daysAgo(d, 9)), shard: i % 3, page: "hosted", source: sources[(d + i) % sources.length] });
    }
  }
  return id;
}

/** The brand's one number (BRAND_RESULT_ENABLED), picked by its owner, then counted by the job that keeps it, on the two Wednesdays before the world's now. */
async function oneNumber(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<void> {
  if (!b.number) return;
  clock.at(daysAgo(20));
  const option = optionFor(await resultOptions(ctx), b.number);
  if (!option || !(await setTenantResultPick(b.tenantId, { ...option, by: b.owner.uid }))) throw new Error(`${b.key}: no number picked`);
  // 00:24 is one of the job's own ticks (every half hour, src/lib/results/tick.ts).
  for (const day of ["2026-11-25", "2026-12-02"]) {
    clock.at(`${day}T00:24:00.000Z`);
    const run = await runResultWeeks({ deadlineMs: Date.now() + 60_000 });
    if (run.kept !== 1) throw new Error(`${b.key}: no week kept on ${day} (${JSON.stringify(run)})`);
  }
}

/** The organisation's Work: tasks through Work's own service, then the Log. */
async function work(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<void> {
  clock.at(daysAgo(10));
  const got = await workScopeFor(ctx);
  if (!got.ok) throw new Error(`${b.key}: no Work scope (${got.why})`);
  const brandIds: Record<string, string> = Object.fromEntries(b.siblings.map((s) => [s.key, s.tenantId]));
  for (const t of b.tasks) {
    const r = await addTask(got.scope, {
      title: t.title,
      ...(t.description ? { description: t.description } : {}),
      ...(t.status ? { status: t.status === "doing" ? "in_progress" : t.status } : {}),
      ...(t.mustHave ? { mustHave: true } : {}),
      brandId: t.brand ? brandIds[t.brand]! : b.tenantId,
      via: "work_page",
    });
    if (!r.ok) throw new Error(`${b.key}: task "${t.title}" not added (${r.error})`);
  }
  for (const l of b.log) {
    clock.at(daysAgo(l.daysAgo, 16));
    const scope = await workScopeFor(ctx);
    if (!scope.ok) throw new Error(`${b.key}: no Work scope`);
    const r = await addLogEntry(scope.scope, {
      workstream: l.workstream,
      state: l.state === "next" ? "waiting" : l.state,
      note: l.note,
      ...(l.task ? { ref: l.task } : {}),
      brandId: b.tenantId,
    });
    if (!r.ok) throw new Error(`${b.key}: log entry not added (${r.error})`);
  }
}

/** A made-up competitor site: robots.txt lets everyone in, the sitemap lists its pages. */
function competitorSite(c: CompetitorSeed) {
  const origin = c.site.replace(/\/$/, "");
  return async (raw: string): Promise<Response> => {
    const url = new URL(raw);
    if (`${url.protocol}//${url.host}` !== origin) return new Response("not found", { status: 404 });
    if (url.pathname === "/robots.txt") return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, { status: 200, headers: { "content-type": "text/plain" } });
    if (url.pathname === "/sitemap.xml") {
      const urls = c.paths.map((p) => `<url><loc>${origin}${p}</loc><lastmod>${daysAgo(40).slice(0, 10)}</lastmod></url>`).join("");
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { status: 200, headers: { "content-type": "application/xml" } });
    }
    if (c.paths.includes(url.pathname)) return new Response(`<html><head><title>${c.name}</title></head><body><h1>${c.name}</h1></body></html>`, { status: 200, headers: { "content-type": "text/html" } });
    return new Response("not found", { status: 404 });
  };
}

/** Each competitor monitored, then read by the competitors' own steps from a made-up site and a made-up model answer. */
async function competitors(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<void> {
  clock.at(daysAgo(30));
  for (const c of b.competitors) {
    const r = await monitorCompetitor(ctx, { website: c.site, name: c.name });
    if (!r.ok) throw new Error(`${b.key}: competitor ${c.name} not monitored (${r.error})`);
    const answer = JSON.stringify({ summary: c.summary, sections: c.sections, themes: [], notable: [], worthKnowing: c.worthKnowing, newsPath: "" });
    const done = await advanceCompetitor(ctx, r.value.competitor.id, Date.now() + 600_000, {
      fetch: competitorSite(c) as never,
      generate: async () => answer,
      grounded: async () => null,
      readWithGoogle: async () => null,
    } as Parameters<typeof advanceCompetitor>[3]);
    if (!done?.analysis) throw new Error(`${b.key}: competitor ${c.name} not read (${done?.status} ${done?.stage ?? ""} ${done?.problem ?? ""})`);
  }
}

/** The launch's knowledge, as the vector store would hold it, and the brand's search index. */
async function knowledge(b: BrandSeed, ctx: TenantContext, launchId: string, clock: Clock): Promise<void> {
  clock.at(daysAgo(14));
  bridge().chunks.set(
    `${b.tenantId}/${launchId}`,
    b.knowledge.map((k) => ({
      tenantId: b.tenantId,
      ownerKind: "campaign",
      ownerId: launchId,
      title: k.title,
      content: k.content,
      sourceUri: `https://${b.domain}/${k.path}`,
      path: k.path,
      heading: null,
      topic: null,
      tags: [],
    })),
  );
  const store = bridge().search.storeFor(ctx);
  await indexSources(
    ctx,
    b.search.map((s) => ({ kind: s.kind, ref: s.ref, title: s.title, body: s.text, url: `/admin/search/${s.ref}` })),
    { store, embed: async (items) => items.map((i) => fakeVector(i.content)), granted: true },
  );
}

/** The product the brand connected, with its catalog, its users as the product sends them, and a journey. */
async function product(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<{ connectionId: string; journeyId: string; personId: string }> {
  clock.at(daysAgo(40));
  const { connection } = await createConnection(ctx, {
    name: b.product.name,
    kind: "custom",
    environment: "production",
    catalog: {
      traits: [{ key: "plan", type: "string", label: "Plan", description: "What they pay for" }],
      onboardingSteps: b.product.steps.map((st, order) => ({ ...st, order })),
    },
    createdBy: ctx.userId ?? null,
  });
  for (const u of b.product.users) {
    const at = daysAgo(u.daysAgo, 11);
    clock.at(at);
    const r = await patchUser(ctx, connection, u.id, {
      email: u.email,
      firstName: u.firstName,
      timezone: b.timeZone,
      consent: "consent",
      signedUpAt: at,
      traits: { plan: "trial" },
      steps: Object.fromEntries(u.done.map((id, i) => [id, daysAgo(Math.max(0, u.daysAgo - i - 1), 12)])),
    });
    if ("invalid" in r) throw new Error(`${b.key}: user ${u.id} refused (${JSON.stringify(r.invalid)})`);
  }
  clock.at(daysAgo(30));
  const journey = await createLifecycleJourney(ctx, { name: `Welcome to ${b.product.name}`, connectionId: connection.id, template: "product_onboarding" });
  if (!journey.ok) throw new Error(`${b.key}: no journey (${journey.error})`);
  return { connectionId: connection.id, journeyId: journey.value.journey.id, personId: productUserDocId(connection.id, b.product.users[0]!.id) };
}

/** A content programme, the brand's list and the questions investors asked. */
async function contentListsAndRaise(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<string> {
  clock.at(daysAgo(25));
  const ws = await createWorkspace(ctx, { name: b.programme.name, description: b.programme.description });
  const list = await createListRequest(ctx, { template: b.list.template, name: b.list.name });
  if (list.status !== 200 && list.status !== 201) throw new Error(`${b.key}: no list (${JSON.stringify(list.body)})`);
  if (b.faq.length) {
    const faq = await faqAgentChange(ctx, { op: "add", questions: b.faq });
    if (faq.status !== 200) throw new Error(`${b.key}: questions not kept (${JSON.stringify(faq.body)})`);
  }
  return ws.id;
}

/**
 * Home's Your next action, composed by its own composer. The model's answer is made up here: the
 * first two actions the brand may take, each said plainly, so no model is asked.
 */
async function nextAction(b: BrandSeed, ctx: TenantContext, clock: Clock): Promise<void> {
  clock.at(daysAgo(1));
  const r = await composeNextAction(ctx, { reason: "state" }, {
    generate: async (_prompt: string, opts: { schema?: Record<string, unknown> }) => {
      const steps = opts.schema as { properties: { steps: { items: { properties: { action: { enum: string[] } } } } } };
      const offered = steps.properties.steps.items.properties.action.enum.filter((a) => a !== "none");
      return JSON.stringify({
        steps: offered.slice(0, 2).map((action, i) => ({
          title: i === 0 ? `Get ${b.launch.name} ready to share` : "Tell your first sign-ups what comes next",
          why: i === 0 ? `${b.profile.facts[0]!.text} Start where people already find you.` : "People who joined hear from you within a week.",
          action,
          button: "Plan it with Vizzy",
        })),
        note: "",
      });
    },
  } as Parameters<typeof composeNextAction>[2]);
  if (!r.composed) throw new Error(`${b.key}: Your next action not composed (${JSON.stringify({ failed: (r as { failed?: unknown }).failed, held: (r as { held?: unknown }).held })})`);
}

/** One brand, everything its cases read. */
export async function seedBrand(b: BrandSeed, clock: Clock): Promise<Seeded> {
  registry(b);
  clock.at(daysAgo(120));
  await organisation(b);
  const ctx = ctxOf(b, b.owner);
  const conversationId = await profile(b, ctx, clock);
  await posts(b, ctx, clock);
  const launchId = await launch(b, ctx, clock);
  await oneNumber(b, ctx, clock);
  await work(b, ctx, clock);
  await competitors(b, ctx, clock);
  await knowledge(b, ctx, launchId, clock);
  const p = await product(b, ctx, clock);
  const workspaceId = await contentListsAndRaise(b, ctx, clock);
  await nextAction(b, ctx, clock);
  clock.reset();
  return { launchId, conversationId, ...p, workspaceId };
}
