import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import type { AdminGate } from "@/lib/connect/admin";
import { resolvePrivacyUrl } from "@/lib/email/footer";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { availableMeasures } from "@/lib/metrics/measureReader";
import { MEASURE_KEYS, isMeasureKey, measureOf } from "@/lib/metrics/measures";
import { platformOrigin } from "@/lib/platform/origin";
import { canUseRaiseKit } from "@/lib/raise/docs/adminApi";
import { allowedCurrencies, currenciesIn } from "@/lib/raise/docs/currencies";
import { isRaiseMoreCurrenciesEnabled } from "@/lib/raise/docs/flags";
import { requestFor } from "@/lib/raise/docs/draft";
import { blockName, fillBlock, metricReader, typedBlock, type MetricDeps } from "@/lib/raise/docs/metrics";
import { labelWords } from "@/lib/raise/docs/text";
import { BLOCK_UNITS, CURRENCIES, MetricBlockSchema, PERIOD_MONTH, TYPED_ABOUT, type Currency, type MetricBlock } from "@/lib/raise/docs/types";
import { OP_ISSUES } from "@/lib/raise/docs/words";
import { getTenantById, isRateLimited } from "@/lib/tenant";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { updateChecks, type UpdateChecks } from "./checks";
import { draftUpdate, type UpdateDraftDeps } from "./draft";
import { isRaiseUpdatesEnabled } from "./flags";
import { findList, listPageUrl, listPeople, setUpList } from "./list";
import { comparisonsCurrent, noFigureNote, refreshNumbers, withWas } from "./numbers";
import { brandOf, fromLine, sendCopy, sendState, sendTestUpdate, sendUpdate, type SendDeps } from "./send";
import { deleteUpdate, lastSentOf, listAllUpdates, readUpdate, saveUpdate, summaryOf, type UpdateResult, type UpdateStoreDeps } from "./store";
import { RAISE_UPDATE_LIMITS as L, type RaiseUpdate, type RaiseUpdateSummary, type UpdateNumber } from "./types";

/**
 * Investor updates' admin APIs (Content › Raise kit › Updates, RAISE_UPDATES_ENABLED): origin,
 * switch, sign-in and role, in that order. Any member reads, drafts and edits; setting up the list,
 * a test and Send are for admins. A draft by Vizzy also asks brandCanUse(raise_kit) and a rate
 * limit. Off, every route answers 404. The tenant always comes from the session, and an update is
 * looked up through it, so another brand's id is simply not found.
 */

export const UPDATE_DRAFT_LIMIT: RateLimitConfig = { prefix: "raise_update_draft", burstLimit: 2, hourlyLimit: 10 };
export const UPDATE_SEND_LIMIT: RateLimitConfig = { prefix: "raise_update_send", burstLimit: 3, hourlyLimit: 20 };
export const UPDATE_SAVE_LIMIT: RateLimitConfig = { prefix: "raise_update_save", burstLimit: 20, hourlyLimit: 300 };

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

async function gate(req: Request, admin: boolean): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isRaiseUpdatesEnabled()) return { ok: false, response: json({ error: "raise_updates_disabled" }, 404) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json({ error: "unauthorized" }, 401) };
  if (admin && ctx.role !== "admin") return { ok: false, response: json({ error: "forbidden" }, 403) };
  return { ok: true, ctx };
}

/** Reading, drafting and editing: any signed-in member of the brand. */
export const updatesMember = (req: Request) => gate(req, false);
/** Setting up the list, a test and Send: admins only. */
export const updatesAdmin = (req: Request) => gate(req, true);

export interface UpdatesApiDeps extends UpdateStoreDeps, SendDeps {
  metrics?: MetricDeps;
  draft?: Omit<UpdateDraftDeps, keyof UpdateStoreDeps>;
  /** brandCanUse(ctx, "raise_kit"), for tests. */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  /** isRateLimited, for tests. */
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Where the list's link points; the platform's own address by default. */
  origin?: string;
}

const overLimit = (ctx: TenantContext, limit: RateLimitConfig, deps: Pick<UpdatesApiDeps, "limited" | "db">) =>
  (deps.limited ?? ((c, l) => isRateLimited(`tenant:${c.tenantId}`, l, { db: deps.db })))(ctx, limit);

function failed(r: Extract<UpdateResult<unknown>, { ok: false }> & { blocks?: string[] }): Response {
  return json({ error: r.error, ...(r.version !== undefined ? { version: r.version } : {}), ...(r.blocks ? { blocks: r.blocks } : {}) }, r.status);
}

const invalid = (issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) =>
  json({ error: "invalid_input", issues: issues.slice(0, 10).map((i) => ({ path: i.path.map(String).join("."), message: i.message })) }, 400);

const loadTenantOf = (deps: UpdatesApiDeps) => (id: string) => (deps.loadTenant ?? getTenantById)(id).catch(() => null);

// ----- The overview ------------------------------------------------------------------------------

export interface UpdatesOverview {
  list: { id: string; url: string; confirmed: number; waiting: number; unsubscribed: number; optedOut: number } | null;
  updates: RaiseUpdateSummary[];
  canAdmin: boolean;
}

/** The Updates tab: the list's link and counts, and every update, newest first. */
export async function loadOverview(ctx: TenantContext, deps: UpdatesApiDeps = {}): Promise<UpdatesOverview> {
  const [list, updates] = await Promise.all([findList(ctx, deps.db), listAllUpdates(ctx, deps)]);
  const people = list ? await listPeople(ctx, list.id, deps.db) : null;
  const origin = deps.origin || platformOrigin();
  return {
    list: list && people ? { id: list.id, url: listPageUrl(ctx, list.id, origin), confirmed: people.confirmed.length, waiting: people.waiting, unsubscribed: people.unsubscribed, optedOut: people.optedOut } : null,
    updates: updates.map(summaryOf),
    canAdmin: ctx.role === "admin",
  };
}

export async function overviewFromRequest(ctx: TenantContext, deps: UpdatesApiDeps = {}): Promise<Response> {
  return json(await loadOverview(ctx, deps));
}

/** Set up updates: the brand's private list and its page. Admins only; a second press finds the first. */
export async function setUpFromRequest(ctx: TenantContext, deps: UpdatesApiDeps = {}): Promise<Response> {
  const tenant = await loadTenantOf(deps)(ctx.tenantId);
  const { list, made } = await setUpList(ctx, brandOf(tenant), { db: deps.db, now: deps.now?.(), buttonColor: tenant?.emailStyle?.accentColor ?? null });
  return json({ ok: true, made, list: { id: list.id, url: listPageUrl(ctx, list.id, deps.origin || platformOrigin()) } }, made ? 201 : 200);
}

// ----- Drafting --------------------------------------------------------------------------------

const DraftBody = z.object({ brief: z.string().max(L.brief).optional(), ai: z.boolean().optional() }).strict();

/** Draft this month's update. With Vizzy (the default), the plan and a rate limit are asked first. */
export async function draftFromRequest(ctx: TenantContext, body: unknown, deps: UpdatesApiDeps = {}): Promise<Response> {
  const p = DraftBody.safeParse(body ?? {});
  if (!p.success) return invalid(p.error.issues);
  const ai = p.data.ai !== false;
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, UPDATE_DRAFT_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const r = await draftUpdate(ctx, { brief: p.data.brief ?? null, ai, by: ctx.userId ?? "member" }, { db: deps.db, now: deps.now, loadTenant: deps.loadTenant, metrics: deps.metrics, ...deps.draft });
  if (!r.ok) return failed(r);
  return json({ ok: true, update: summaryOf(r.value.update), drafted: r.value.drafted, dropped: r.value.dropped }, 201);
}

// ----- One update ------------------------------------------------------------------------------

/** A number a person can add: one the brand holds now. */
export interface AddableNumber {
  key: string;
  name: string;
  launchId?: string;
  productId?: string;
  connectionId?: string;
}

export interface UpdateView {
  /** The update as the page shows it: with its comparisons as they are now, and without who it went to or the kept email. */
  update: RaiseUpdate;
  /**
   * The update sent last changed since this draft was saved, so `update`'s comparisons are new and
   * not saved yet: the page asks for a save before Send. Opening never writes.
   */
  comparisonsStale: boolean;
  /** The hash of the email Send would freeze now (sendCopy); the page sends it back with Send. */
  sendHash: string | null;
  /** Each number's source and date, as the page says it to the founder. */
  labels: Record<string, string>;
  checks: UpdateChecks;
  from: { line: string; verified: boolean };
  privacyUrl: boolean;
  recipients: number;
  waiting: number;
  listSetUp: boolean;
  canAdmin: boolean;
  addable: AddableNumber[];
  typedAbout: Array<{ key: string; name: string; unit: string }>;
  /** The currencies a typed amount can be in: GBP, USD and EUR, all of them with RAISE_MORE_CURRENCIES_ENABLED, and any the update already holds. */
  currencies: Currency[];
  /** Whether RAISE_MORE_CURRENCIES_ENABLED is on, so the page's own terms check matches the server's. */
  moreCurrencies: boolean;
}

async function addableOf(ctx: TenantContext, deps: UpdatesApiDeps): Promise<AddableNumber[]> {
  try {
    const reader = metricReader(ctx, { db: deps.db, ...deps.metrics });
    const held = (await availableMeasures(reader.measures)).filter((a) => a.state === "held" || a.state === "readable");
    return held.slice(0, 20).map((a) => {
      const scope = measureOf(a.key).scope;
      const source = a.value.source;
      return {
        key: a.key,
        name: blockName(a.key, "total", a.value.subject?.name),
        ...(scope === "launch" && a.value.subject ? { launchId: a.value.subject.id } : {}),
        ...(scope === "product" && a.value.subject ? { productId: a.value.subject.id } : {}),
        ...(source.kind === "connected" ? { connectionId: source.connectionId } : a.coverage?.state === "measured" ? { connectionId: a.coverage.connectionId } : {}),
      };
    });
  } catch {
    return [];
  }
}

/** An update for its page. Reads only: a draft's comparisons are made with the update sent last as of now, and saved with its next save. */
export async function viewOf(ctx: TenantContext, u: RaiseUpdate, deps: UpdatesApiDeps = {}): Promise<UpdateView> {
  const state = await sendState(ctx, u, { ...deps, loadTenant: loadTenantOf(deps) });
  const now = deps.now?.() ?? new Date();
  const last = u.status === "draft" ? lastSentOf(await listAllUpdates(ctx, deps), u.id) : null;
  const stale = u.status === "draft" && u.numbers.length > 0 && !comparisonsCurrent(u.numbers, last);
  const numbers = stale ? withWas(u.numbers.map((n) => n.block), last) : u.numbers;
  const sent = u.sent ? (({ to: _to, html: _html, text: _text, ...rest }) => rest)(u.sent) : undefined;
  const shown: RaiseUpdate = { ...u, numbers, ...(sent ? { sent } : {}) };
  return {
    update: shown,
    comparisonsStale: stale,
    sendHash: u.status === "draft" && ctx.role === "admin" && state.list ? sendCopy(u, state.tenant, state.list, now).hash : null,
    labels: Object.fromEntries(numbers.map((n) => [n.block.id, labelWords(n.block, now)])),
    checks: state.checks,
    from: fromLine(state.tenant, state.list),
    privacyUrl: Boolean(resolvePrivacyUrl(state.tenant)),
    recipients: state.recipients,
    waiting: state.waiting,
    listSetUp: Boolean(state.list),
    canAdmin: ctx.role === "admin",
    addable: u.status === "draft" ? await addableOf(ctx, deps) : [],
    typedAbout: TYPED_ABOUT.map((k) => ({ key: k, name: blockName(k, "total"), unit: measureOf(k).unit })),
    currencies: allowedCurrencies(currenciesIn(u.numbers.map((n) => n.block))),
    moreCurrencies: isRaiseMoreCurrenciesEnabled(),
  };
}

export async function getFromRequest(ctx: TenantContext, id: string, deps: UpdatesApiDeps = {}): Promise<Response> {
  const u = await readUpdate(ctx, id, deps);
  if (!u) return json({ error: "not_found" }, 404);
  return json(await viewOf(ctx, u, deps));
}

const TextBody = z.object({
  title: z.string().max(L.subject),
  intro: z.string().max(L.intro),
  wins: z.array(z.string().max(L.item)).max(L.items),
  hard: z.array(z.string().max(L.item)).max(L.items),
  help: z.array(z.string().max(L.item)).max(L.items),
});

/** A number on a save: one already there (by id), one the brand holds to add, or one typed. */
const NumberEdit = z.union([
  z.object({ keep: z.string().regex(/^mb_[a-z0-9]{8}$/) }).strict(),
  z
    .object({
      add: z.object({
        key: z.enum(MEASURE_KEYS),
        launchId: z.string().max(64).optional(),
        productId: z.string().max(64).optional(),
        connectionId: z.string().max(64).optional(),
      }),
    })
    .strict(),
  z
    .object({
      typed: z.object({
        name: z.string().trim().min(1).max(60),
        value: z.number().finite(),
        unit: z.enum(BLOCK_UNITS),
        currency: z.enum(CURRENCIES).optional(),
        about: z.string().refine(isMeasureKey).optional(),
        period: z.string().regex(PERIOD_MONTH).optional(),
        from: z.string().max(60).optional(),
      }),
    })
    .strict(),
]);

const SaveBody = z.object({ baseVersion: z.number().int().min(1), text: TextBody.optional(), numbers: z.array(NumberEdit).max(L.numbers).optional() }).strict();

/** The numbers a save asks for: stored ones kept as they were, added ones filled now (`warnings` says why one has no figure), typed ones stamped. */
async function numbersOf(ctx: TenantContext, u: RaiseUpdate, edits: z.infer<typeof NumberEdit>[], deps: UpdatesApiDeps): Promise<{ numbers: UpdateNumber[]; warnings: string[] } | null> {
  const stored = new Map(u.numbers.map((n) => [n.block.id, n.block]));
  const now = deps.now?.() ?? new Date();
  const reader = metricReader(ctx, { db: deps.db, ...deps.metrics, now: () => now });
  const blocks: MetricBlock[] = [];
  const warnings = new Set<string>();
  for (const e of edits) {
    if ("keep" in e) {
      const b = stored.get(e.keep);
      if (!b) return null;
      blocks.push(b);
    } else if ("add" in e) {
      const f = await fillBlock(reader, requestFor({ ref: "", meaning: e.add.key, launchId: e.add.launchId, productId: e.add.productId, connectionId: e.add.connectionId }, {}), { held: currenciesIn(u.numbers.map((n) => n.block)) });
      const note = noFigureNote(f);
      if (note) warnings.add(note);
      blocks.push(f.block);
    } else {
      const t = e.typed;
      blocks.push(typedBlock({ ...t, about: t.about as never, currency: t.unit === "money" ? (t.currency ?? "GBP") : undefined }, { typedBy: ctx.userId ?? "member" }, now));
    }
  }
  if (!blocks.every((b) => MetricBlockSchema.safeParse(b).success)) return null;
  const last = lastSentOf(await listAllUpdates(ctx, deps), u.id);
  // Every number is compared with the update sent last as of now, kept ones too.
  return { numbers: withWas(blocks, last), warnings: [...warnings] };
}

/** What a save or a refresh has to say about its numbers, only when there is something. */
const withWarnings = (warnings: readonly string[] | undefined) => (warnings?.length ? { warnings } : {});

export async function saveFromRequest(ctx: TenantContext, id: string, body: unknown, deps: UpdatesApiDeps = {}): Promise<Response> {
  const p = SaveBody.safeParse(body);
  if (!p.success) return invalid(p.error.issues);
  if (await overLimit(ctx, UPDATE_SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const u = await readUpdate(ctx, id, deps);
  if (!u) return json({ error: "not_found" }, 404);
  if (u.status !== "draft") return json({ error: "already_sent" }, 409);
  // A typed amount only in an offered currency, or one the update already holds (RAISE_MORE_CURRENCIES_ENABLED).
  const allowed = allowedCurrencies(currenciesIn(u.numbers.map((n) => n.block)));
  for (const [i, e] of (p.data.numbers ?? []).entries()) {
    if ("typed" in e && e.typed.unit === "money" && e.typed.currency && !allowed.includes(e.typed.currency)) {
      return invalid([{ path: ["numbers", i, "typed", "currency"], message: OP_ISSUES.currencyNotOffered(e.typed.currency, allowed) }]);
    }
  }
  const edited = p.data.numbers ? await numbersOf(ctx, u, p.data.numbers, deps) : undefined;
  if (edited === null) return json({ error: "invalid_input" }, 400);
  // A save with no number edits still brings each comparison up to date with the update sent last.
  const last = edited ? null : lastSentOf(await listAllUpdates(ctx, deps), u.id);
  const numbers = edited?.numbers ?? (comparisonsCurrent(u.numbers, last) ? undefined : withWas(u.numbers.map((n) => n.block), last));
  const r = await saveUpdate(ctx, id, { baseVersion: p.data.baseVersion, ...(p.data.text ? { text: p.data.text } : {}), ...(numbers ? { numbers } : {}), by: ctx.userId ?? "member" }, deps);
  if (!r.ok) return failed(r);
  return json({ ...(await viewOf(ctx, r.value.update, deps)), saved: r.value.saved, ...withWarnings(edited?.warnings) });
}

const VersionBody = z.object({ baseVersion: z.number().int().min(1) }).strict();
/** Send names the version and the hash of the email the page showed (UpdateView.sendHash). */
const SendBody = z.object({ baseVersion: z.number().int().min(1), hash: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();

/** Refresh numbers: every number YouGrow fills, as of now, compared again; `warnings` says which kept its figure or has none, and why. */
export async function refreshFromRequest(ctx: TenantContext, id: string, body: unknown, deps: UpdatesApiDeps = {}): Promise<Response> {
  const p = VersionBody.safeParse(body);
  if (!p.success) return invalid(p.error.issues);
  if (await overLimit(ctx, UPDATE_SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const u = await readUpdate(ctx, id, deps);
  if (!u) return json({ error: "not_found" }, 404);
  if (u.status !== "draft") return json({ error: "already_sent" }, 409);
  const now = deps.now?.() ?? new Date();
  const last = lastSentOf(await listAllUpdates(ctx, deps), u.id);
  const { numbers, warnings } = await refreshNumbers(metricReader(ctx, { db: deps.db, ...deps.metrics, now: () => now }), u.numbers, last);
  const r = await saveUpdate(ctx, id, { baseVersion: p.data.baseVersion, numbers, by: ctx.userId ?? "member" }, deps);
  if (!r.ok) return failed(r);
  return json({ ...(await viewOf(ctx, r.value.update, deps)), saved: r.value.saved, ...withWarnings(warnings) });
}

/** Send me a test: to the signed-in admin only. */
export async function testFromRequest(ctx: TenantContext, id: string, deps: UpdatesApiDeps = {}): Promise<Response> {
  if (await overLimit(ctx, UPDATE_SEND_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const u = await readUpdate(ctx, id, deps);
  if (!u) return json({ error: "not_found" }, 404);
  const r = await sendTestUpdate(ctx, u, { ...deps, loadTenant: loadTenantOf(deps) });
  if (!r.ok) return failed(r);
  return json({ ok: true, to: r.value.to });
}

/** Send: checked, frozen and queued for each confirmed person. A send stopped part way is finished. */
export async function sendFromRequest(ctx: TenantContext, id: string, body: unknown, deps: UpdatesApiDeps = {}): Promise<Response> {
  const p = SendBody.safeParse(body);
  if (!p.success) return invalid(p.error.issues);
  if (await overLimit(ctx, UPDATE_SEND_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const r = await sendUpdate(ctx, id, { baseVersion: p.data.baseVersion, by: ctx.userId ?? "admin", ...(p.data.hash ? { hash: p.data.hash } : {}) }, { ...deps, loadTenant: loadTenantOf(deps) });
  if (!r.ok) return failed(r);
  return json({ ok: true, queued: r.value.queued, ...(await viewOf(ctx, r.value.update, deps)) });
}

/** Delete a draft. Admins only; a sent update is kept. */
export async function deleteFromRequest(ctx: TenantContext, id: string, deps: UpdatesApiDeps = {}): Promise<Response> {
  const r = await deleteUpdate(ctx, id, deps);
  if (!r.ok) return failed(r);
  return json({ ok: true });
}

export { updateChecks };
