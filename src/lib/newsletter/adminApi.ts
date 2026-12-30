import { z } from "zod";
import { forTenant, getTenantById } from "@/lib/tenant";
import { getBrandNewsletter, makeBrandNewsletter, saveNewsletterSettings } from "@/lib/tenant/newsletter";
import { listRecentContentPlans } from "@/lib/tenant/workspaceContent";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { resolveMailchimpConfig } from "@/lib/mailchimp/config";
import { isMailchimpConnectable, mailchimpConfigCode } from "@/lib/mailchimp/connectable";
import { tagSizes } from "@/lib/mailchimp/client";
import { weeklyTag } from "@/lib/mailchimp/sync";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";
import { brandHasWhatsNew } from "@/lib/whatsNew/access";
import { isWhatsNewOn } from "@/lib/types/whatsNew";
import { resolveSender } from "@/lib/email/sender";
import type { Tenant } from "@/lib/types/tenant";
import { NEWSLETTER_MAX_LISTS, NEWSLETTER_MAX_PRODUCTS, NEWSLETTER_SECTION_KINDS, type Workspace } from "@/lib/types/workspace";
import { welcomeJourney } from "@/lib/journey/launchJourney";
import { weeklyStepOf, type WeeklyStep } from "@/lib/journey/weeklyStep";
import { isOneNewsletterEnabled } from "./flags";
import { suggestNewsletterHome, type PickCandidate } from "./pick";
import { defaultNewsletterName, normalizeNewsletterSettings, normalizeSections, type NewsletterSettingsView } from "./settings";
import type { SETTINGS_WORDS } from "./words";

/**
 * The brand's newsletter's admin API (Work task 57), behind /api/admin/newsletter and
 * /api/admin/newsletter/settings. Each returns a status and a body; the routes check the origin,
 * the switch, sign-in and the role first. Members read; only admins make the newsletter or save
 * its Settings. Counts are Mailchimp's tag sizes, never people.
 */

export type ApiResult = { status: number; body: unknown };

export interface NewsletterApiDeps {
  db?: FirestoreLike;
  now?: string;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Tests pass the brand's Mailchimp settings (null: none) and the tag reader. */
  mailchimp?: { config?: ResolvedMailchimpConfig | null; sizes?: typeof tagSizes };
}

const err = (status: number, error: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { error, ...extra } });

/** The switch, read first by every route. */
export function newsletterGate(): ApiResult | null {
  return isOneNewsletterEnabled() ? null : err(503, "newsletter_disabled");
}

/** Programmes read for the one-time pick, and plans read in each. */
const PICK_PROGRAMMES = 30;
const PICK_PLANS = 20;

export interface NewsletterLaunch {
  id: string;
  name: string;
  archived: boolean;
  /** It takes sign-ups from the brand's own site (an active site key), which join its lists too. */
  siteSignups: boolean;
  /** People on its weekly list, or null when Mailchimp couldn't say. */
  count: number | null;
  /** Whether new people reach that list. Null when it wasn't asked: an archived launch, or no newsletter yet. */
  feed: ListFeed | null;
}

export interface NewsletterProduct {
  id: string;
  name: string;
  whatsNewOn: boolean;
}

/** Whether new people reach a launch's list, and where its welcome journey is edited. */
export interface ListFeed {
  state: "ok" | keyof typeof SETTINGS_WORDS.notFilling;
  href: string;
}

export type CountsState = { ok: true } | { ok: false; why: "no_mailchimp" | "unreadable" };

export interface NewsletterView {
  newsletter: { id: string; name: string; settings: NewsletterSettingsView; updatedAt: string | null } | null;
  launches: NewsletterLaunch[];
  /** Products with What's new to offer; empty when the brand doesn't have What's new. */
  products: NewsletterProduct[];
  counts: CountsState;
  /** An admin can connect the brand's own Mailchimp account on Settings › Connections. */
  mailchimpConnect: boolean;
  /** Why an issue can't send for want of Mailchimp: the code a send is refused with. Null when it's set up, or with no newsletter yet. */
  mailchimpProblem: string | null;
  /** Only while there is no newsletter: the programmes that already have newsletter hubs. */
  pick: { suggested: string | null; programmes: PickCandidate[] } | null;
  /** The name a new newsletter gets. */
  defaultName: string;
  /** Who issues come from, from the brand's email settings (null: the app's default sender). */
  sendsAs: { name: string | null; replyTo: string | null };
}

function loader(deps: NewsletterApiDeps) {
  return deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db));
}

async function launchesOf(ctx: TenantContext, db?: FirestoreLike) {
  const repo = forTenant(ctx, db);
  const [campaigns, keys] = await Promise.all([
    repo.campaigns.find({ limit: 500 }),
    repo.siteKeys.find({ where: [["status", "==", "active"]], limit: 500 }).catch(() => []),
  ]);
  const withKey = new Set(keys.map((k) => k.campaignId));
  return campaigns
    .filter((c) => !c.linkOnly)
    .map((c) => ({ id: c.id, name: c.waitlistName, archived: !!c.archivedAt, siteSignups: withKey.has(c.id), engine: c.waitlistEngine }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name));
}

type BrandLaunch = Awaited<ReturnType<typeof launchesOf>>[number];

/**
 * Whether each launch's welcome journey fills its list, so Settings can say when a ticked one gets
 * nobody new. An archived launch takes nobody new and its row says so already. Not asked (`ask`
 * false) while there is no newsletter to tick a list for.
 */
async function withFeeds(ctx: TenantContext, launches: BrandLaunch[], ask: boolean, db?: FirestoreLike): Promise<Array<Omit<NewsletterLaunch, "count">>> {
  return Promise.all(
    launches.map(async ({ engine, ...l }) => {
      if (!ask || l.archived) return { ...l, feed: null };
      const campaign = { id: l.id, waitlistEngine: engine };
      const weekly = await weeklyStepOf(ctx, campaign, db).catch(() => null);
      return { ...l, feed: weekly ? { state: feedState(weekly), href: weekly.href } : { state: "unreadable" as const, href: welcomeJourney(campaign, null, null).href } };
    }),
  );
}

function feedState({ running, step }: WeeklyStep): ListFeed["state"] {
  if (running) return step ? "ok" : "no_step";
  return step ? "not_running" : "neither";
}

async function productsOf(ctx: TenantContext, deps: NewsletterApiDeps): Promise<NewsletterProduct[]> {
  if (!(await brandHasWhatsNew(ctx, loader(deps)))) return [];
  const conns = await forTenant(ctx, deps.db).productConnections.find({ limit: 200 });
  return conns
    .filter((c) => c.kind === "custom" && c.status !== "revoked")
    .map((c) => ({ id: c.id, name: c.name, whatsNewOn: isWhatsNewOn(c) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

type BrandMailchimp = { config: ResolvedMailchimpConfig; problem: null } | { config: null; problem: string };

/** The brand's Mailchimp settings, or the code a send is refused with for want of them. */
function mailchimpOf(tenant: Tenant | null, deps: NewsletterApiDeps): BrandMailchimp {
  const given = deps.mailchimp && "config" in deps.mailchimp ? deps.mailchimp.config : undefined;
  if (given) return { config: given, problem: null };
  const cfg = given === null ? ({ ok: false, reason: "shared_not_configured" } as const) : resolveMailchimpConfig(tenant);
  return cfg.ok ? { config: cfg.config, problem: null } : { config: null, problem: mailchimpConfigCode(cfg.reason) };
}

/** Each launch's weekly list size, or why there are none. */
async function countLists(
  launches: Array<Omit<NewsletterLaunch, "count">>,
  config: ResolvedMailchimpConfig | null,
  deps: NewsletterApiDeps,
): Promise<{ launches: NewsletterLaunch[]; counts: CountsState }> {
  const blank = launches.map((l) => ({ ...l, count: null }));
  if (!launches.length) return { launches: blank, counts: { ok: true } };
  if (!config) return { launches: blank, counts: { ok: false, why: "no_mailchimp" } };
  const read = await (deps.mailchimp?.sizes ?? tagSizes)(config, launches.map((l) => weeklyTag(l.id))).catch(() => null);
  if (!read || !read.ok) return { launches: blank, counts: { ok: false, why: "unreadable" } };
  return { launches: launches.map((l) => ({ ...l, count: read.sizes[weeklyTag(l.id)] ?? 0 })), counts: { ok: true } };
}

/** The active programmes with newsletter hubs in their newest plans, for the one-time pick. */
async function pickCandidates(ctx: TenantContext, db?: FirestoreLike): Promise<PickCandidate[]> {
  const programmes = (await forTenant(ctx, db).workspaces.find({ limit: 200 }))
    .filter((w) => !w.archivedAt)
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
    .slice(0, PICK_PROGRAMMES);
  const out: PickCandidate[] = [];
  for (const w of programmes) {
    const plans = await listRecentContentPlans(ctx, w.id, PICK_PLANS, db).catch(() => []);
    const hubs = plans.filter((p) => p.topology?.hubChannel === "newsletter");
    if (hubs.length) out.push({ id: w.id, name: w.name, newsletterHubs: hubs.length, newestAt: hubs[0]!.createdAt ?? null });
  }
  return out;
}

function newsletterOf(ws: Workspace): NonNullable<NewsletterView["newsletter"]> {
  return { id: ws.id, name: ws.name, settings: normalizeNewsletterSettings(ws.newsletter), updatedAt: ws.newsletter?.updatedAt ?? null };
}

/** The brand's newsletter with its Settings, the lists and products it can name, and their counts. */
export async function getNewsletter(ctx: TenantContext, deps: NewsletterApiDeps = {}): Promise<ApiResult> {
  const tenant = await loader(deps)(ctx.tenantId).catch(() => null);
  if (!tenant) return err(404, "not_found");
  const ws = await getBrandNewsletter(ctx, deps.db);
  const [launches, products] = await Promise.all([launchesOf(ctx, deps.db), productsOf(ctx, deps)]);
  const fed = await withFeeds(ctx, launches, ws !== null, deps.db);
  const mailchimp = ws ? mailchimpOf(tenant, deps) : null;
  const counted = mailchimp ? await countLists(fed, mailchimp.config, deps) : { launches: fed.map((l) => ({ ...l, count: null })), counts: { ok: true } as CountsState };
  let pick: NewsletterView["pick"] = null;
  if (!ws) {
    const programmes = await pickCandidates(ctx, deps.db);
    if (programmes.length) pick = { suggested: suggestNewsletterHome(programmes), programmes };
  }
  const sender = resolveSender(tenant);
  const body: NewsletterView = {
    newsletter: ws ? newsletterOf(ws) : null,
    launches: counted.launches,
    products,
    counts: counted.counts,
    mailchimpConnect: isMailchimpConnectable(),
    mailchimpProblem: mailchimp?.problem ?? null,
    pick,
    defaultName: defaultNewsletterName(tenant.tenantName),
    sendsAs: { name: sender.fromName ?? null, replyTo: sender.replyTo ?? null },
  };
  return { status: 200, body };
}

const MakeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), name: z.string().trim().min(1).max(120).optional() }).strict(),
  z.object({ kind: z.literal("pick"), workspaceId: z.string().min(1).max(128) }).strict(),
]);

/** Make the brand's newsletter: a new one, or an existing programme picked for it. */
export async function postNewsletter(ctx: TenantContext, raw: unknown, deps: NewsletterApiDeps = {}): Promise<ApiResult> {
  const parsed = MakeSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  let input: Parameters<typeof makeBrandNewsletter>[1];
  if (parsed.data.kind === "new") {
    let name = parsed.data.name;
    if (!name) {
      const tenant = await loader(deps)(ctx.tenantId).catch(() => null);
      name = defaultNewsletterName(tenant?.tenantName);
    }
    input = { kind: "new", name };
  } else {
    input = { kind: "pick", workspaceId: parsed.data.workspaceId };
  }
  const r = await makeBrandNewsletter(ctx, input, { db: deps.db, now: deps.now });
  if (r.ok) return { status: 201, body: { newsletter: newsletterOf(r.newsletter) } };
  if (r.error === "newsletter_exists") return err(409, r.error, { newsletter: newsletterOf(r.newsletter) });
  if (r.error === "newsletter_changed") return err(409, r.error);
  return err(404, r.error === "brand_not_found" ? "not_found" : r.error);
}

const SettingsSchema = z
  .object({
    workspaceId: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(120).optional(),
    lists: z.array(z.string().min(1).max(128)).max(NEWSLETTER_MAX_LISTS),
    sections: z.array(z.object({ kind: z.enum(NEWSLETTER_SECTION_KINDS), on: z.boolean() }).strict()).max(NEWSLETTER_SECTION_KINDS.length),
    whatsNew: z
      .object({
        productIds: z.array(z.string().min(1).max(64)).max(NEWSLETTER_MAX_PRODUCTS),
        heading: z.string().trim().max(80).optional(),
      })
      .strict(),
  })
  .strict();

/**
 * Save the newsletter's name and Settings. Every list must be one of the brand's own launches, and
 * every product one of its own products with What's new on (none at all when the brand doesn't
 * have What's new).
 */
export async function putNewsletterSettings(ctx: TenantContext, raw: unknown, deps: NewsletterApiDeps = {}): Promise<ApiResult> {
  const parsed = SettingsSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  const input = parsed.data;
  const lists = [...new Set(input.lists)];
  const productIds = [...new Set(input.whatsNew.productIds)];

  const launches = await launchesOf(ctx, deps.db);
  const launchIds = new Set(launches.map((l) => l.id));
  const strayList = lists.find((id) => !launchIds.has(id));
  if (strayList) return err(400, "unknown_list", { detail: strayList });

  if (productIds.length) {
    const products = await productsOf(ctx, deps);
    const usable = new Set(products.filter((p) => p.whatsNewOn).map((p) => p.id));
    const strayProduct = productIds.find((id) => !usable.has(id));
    if (strayProduct) return err(400, "unknown_product", { detail: strayProduct });
  }

  const heading = input.whatsNew.heading?.trim();
  const r = await saveNewsletterSettings(
    ctx,
    input.workspaceId,
    {
      name: input.name,
      settings: {
        lists,
        sections: normalizeSections(input.sections),
        whatsNew: { productIds, ...(heading ? { heading } : {}) },
      },
    },
    { userId: ctx.userId ?? null, now: deps.now },
    deps.db,
  );
  if (!r.ok) return err(404, r.error);
  return { status: 200, body: { newsletter: newsletterOf(r.newsletter) } };
}
