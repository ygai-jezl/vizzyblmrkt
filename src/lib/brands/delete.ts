import { agentLocation } from "@/lib/agents/agentRuntime";
import { memoryBankId } from "@/lib/agents/memoryBank";
import { brandViewsStore } from "@/lib/analytics/brandViews";
import { isShareAccessConfigured } from "@/lib/connectors/shareAccess";
import {
  beginBrandDeletion,
  builtPageStoreOf,
  countBrandWork,
  DRAFT_BUCKET_ENV,
  findDeletedBrand,
  gcsAuditSink,
  getTenantById,
  googleNow,
  hasLivePages,
  hasTranscripts,
  isStoppedBrand,
  livePageStoreOf,
  organisationsOfBrand,
  provisionedRegions,
  scriptActor,
  TRANSCRIPT_BUCKET_ENV,
  transcriptStoreOf,
  wholeBrandRows,
  writeAuditObject,
  writeAuditOutcome,
  type BrandDeletionAudit,
} from "@/lib/tenant";
import { bucketsElsewhere } from "@/lib/tenant/builtPageStore";
import { Region, type Tenant } from "@/lib/types/tenant";
import { brandFolderStore } from "@/lib/workspace/assetStore";
import { byHandWords, connectionsThatGo } from "./deleteByHand";
import { rowsPlace } from "./deletePlan";
import { byPlace, homelessWords, keepsChats, LAST_LOOK, leftBehindByOthers, peopleOf, STEPS, tangledWords, type DeleteRun, type DeleteStores, type Found, type LeftBehind, type PeopleLeaving, type StepName } from "./deleteSteps";
import { mainBrandInTheWay, STOP_REFUSAL_WORDS } from "./stop";

/**
 * Delete a brand for good (Work task 81, scripts/delete-brand.ts), and everything ./deletePlan.ts says
 * goes with it. It has to have been stopped for a day first (./stop.ts), and it is never the copy's
 * main brand.
 *
 * lookAtBrand only reads. deleteBrand writes to the audit log before it touches anything, and again
 * when it ends. Once it has begun, the brand can't be started again. Stopped half way, for whatever
 * reason, running it again carries on: every step looks for what is still there.
 */

/** How long a brand has to have been stopped: time to change your mind, and for its last emails' answers to come in. */
export const STOPPED_FOR_MS = 24 * 60 * 60 * 1000;

const AUDIT_LOG = "AUDIT_LOG_BUCKET";
const REGIONS = Region.options;
const viewsSetting = (region: Region) => `BQ_DATASET_${region.toUpperCase()}`;

/** Every setting that says where this copy keeps something. On the emulators none of them may be set. */
export const STORE_SETTINGS: readonly string[] = [
  AUDIT_LOG,
  "EMAIL_ASSET_BUCKET",
  "SITES_LIVE_BUCKET",
  "VIZZY_MEMORY_BANK_ID",
  "ROOT_AGENT_RESOURCE_ID",
  "CONNECTORS_IDENTITIES_PROJECT",
  ...REGIONS.flatMap((region) => [DRAFT_BUCKET_ENV[region], TRANSCRIPT_BUCKET_ENV[region], viewsSetting(region)]),
];

export interface LookOptions {
  /** Settings this copy doesn't have, said by whoever runs this. */
  without?: readonly string[];
  /** On the emulators: nothing of a real copy's is asked for, and there is no day's wait. */
  local?: boolean;
  stores?: DeleteStores;
}

interface Setting {
  name: string;
  holds: string;
  set: boolean;
  /** Kept in a bucket this deletes from. */
  bucket?: true;
  /** Whether the brand's own records say there is some of it. */
  used?: () => Promise<boolean>;
}

/** The settings this needs for a brand. Without one, what it names would be left behind and nobody told. */
async function settingsFor(run: DeleteRun): Promise<Setting[]> {
  const { region, tenantId } = run.ctx;
  const { stores } = run;
  const own = run.brand ? (await organisationsOfBrand(tenantId)).own : [];
  const anyOf = async (...places: string[]) => (await Promise.all(places.map((place) => run.rows.count(rowsPlace(place))))).some(Boolean);
  const hasFiles = async () =>
    Boolean(run.brand?.brandKit?.pdfPath) ||
    (await anyOf("regional:image_assets", "regional:brand_logos", "regional:brand_fonts", "regional:brand_assets")) ||
    (await run.rows.any(rowsPlace("regional:brand_skill_versions"), ["files", "original"], ({ files, original }) => Boolean(original) || (Array.isArray(files) && files.length > 0))) ||
    (await run.rows.any(rowsPlace("regional:workspaces/{workspaceId}/idea_items"), ["screenshotPath"], ({ screenshotPath }) => Boolean(screenshotPath)));
  const settings: Setting[] = [
    { name: AUDIT_LOG, holds: "the record that it was deleted, which nobody can change", set: Boolean(stores.audit || process.env[AUDIT_LOG]) },
    { name: "EMAIL_ASSET_BUCKET", holds: "its pictures and its brand kit's files", set: (stores.files ?? brandFolderStore).ready(), bucket: true, used: hasFiles },
    { name: "SITES_LIVE_BUCKET", holds: "the pages at its own address", set: livePageStoreOf(stores).ready(), bucket: true, used: () => hasLivePages({ tenantId, region }, stores) },
    { name: DRAFT_BUCKET_ENV[region], holds: "the files of pages built in an editor", set: builtPageStoreOf(stores).ready(region), bucket: true, used: () => anyOf("regional:built_pages") },
    { name: viewsSetting(region), holds: "the views of its forms", set: (stores.views ?? brandViewsStore).ready(region) },
    { name: "VIZZY_MEMORY_BANK_ID", holds: "what Vizzy remembers about how its people edit", set: memoryBankId() !== null },
    { name: "ROOT_AGENT_RESOURCE_ID", holds: "its people's chats with Vizzy", set: keepsChats() },
    { name: "CONNECTORS_IDENTITIES_PROJECT", holds: "the Google addresses made for what it connected", set: isShareAccessConfigured(), used: async () => (await connectionsThatGo(run.ctx, own)).some((conn) => conn.serviceAccount && !conn.serviceAccount.deletedAt) },
  ];
  // The rest is found through records that go with the brand, so not once it is gone.
  if (!run.brand) return settings;
  // Its organisation may have had brands in other regions, and keep their coding sessions there.
  for (const where of provisionedRegions()) {
    const used = () => hasTranscripts(tenantId, own, where);
    const set = transcriptStoreOf(stores).ready(where);
    if (set || (await used())) settings.push({ name: TRANSCRIPT_BUCKET_ENV[where], holds: `what was said in coding sessions of ${where === region ? "its" : "its organisation"}`, set, bucket: true, used });
  }
  return settings;
}

/** What stops a brand from being deleted right now, and where this won't look because the copy is said not to have it, in words. */
interface InTheWay {
  words: string[];
  notLookedIn: string[];
}

/** Reads only. */
async function whatIsInTheWay(run: DeleteRun, opts: LookOptions): Promise<InTheWay> {
  const words: string[] = [];
  const { brand } = run;
  if (brand && !brand.deletingAt) {
    const stoppedAt = isStoppedBrand(brand) ? Date.parse(brand.stoppedAt ?? "") : NaN;
    const from = stoppedAt + STOPPED_FOR_MS;
    if (!Number.isFinite(stoppedAt)) words.push(opts.local ? "It isn't stopped. Stop it first with scripts/stop-brand.ts." : "It isn't stopped. Stop it first with scripts/stop-brand.ts, then wait a day, in case somebody changes their mind.");
    else if (!opts.local && from > (await googleNow(brand.id))) words.push(`It has to be stopped for a day first. It can be deleted from ${new Date(from).toISOString()}.`);
  }
  if (brand) {
    const { own, tangled } = await organisationsOfBrand(run.ctx.tenantId);
    words.push(...tangled.map(tangledWords), ...(await leftBehindByOthers(run, own)).flatMap(homelessWords));
  }
  if (opts.local) return { words, notLookedIn: [] };
  const without = new Set(opts.without);
  const settings = await settingsFor(run);
  if (without.has(AUDIT_LOG)) words.push(`${AUDIT_LOG} can't be left out. Nothing is deleted without a record of it that nobody can change. infra/audit-log/setup.sh makes the bucket.`);
  const unknown = [...without].filter((name) => !STORE_SETTINGS.includes(name));
  if (unknown.length) words.push(`--without doesn't know ${unknown.join(", ")}. It takes: ${settings.flatMap((s) => (s.name === AUDIT_LOG ? [] : [s.name])).join(", ")}.`);
  const notLookedIn: string[] = [];
  for (const s of settings) {
    if (s.name === AUDIT_LOG || !without.has(s.name)) continue;
    if (s.set) words.push(`${s.name} is set here, so this copy has it. Leave it out of --without.`);
    else if (await s.used?.()) words.push(`${s.name} can't be left out: by its own records, this brand has something there (${s.holds}). Set it as the copy has it. If the copy doesn't have that any more, make an empty one and set that.`);
    else notLookedIn.push(`${s.name}: ${s.holds}`);
  }
  words.push(...(await notItsOwnBuckets(settings, run.stores)));
  const missing = settings.filter((s) => !s.set && !without.has(s.name));
  if (missing.length) {
    words.push(
      `Set ${missing.length === 1 ? "this" : "these"} as the copy has ${missing.length === 1 ? "it" : "them"}, or something would be left behind:\n${missing.map((s) => `  ${s.name}: ${s.holds}`).join("\n")}${missing.some((s) => s.name !== AUDIT_LOG) ? "\nIf the copy doesn't have one, say so with --without and its name." : ""}`,
    );
  }
  return { words, notLookedIn };
}

/** The buckets it would delete from that aren't this copy's, in words. The audit log is only added to, and may be anywhere. */
async function notItsOwnBuckets(settings: readonly Setting[], stores: DeleteStores): Promise<string[]> {
  const named = settings.flatMap((s) => (s.bucket && process.env[s.name]?.trim() ? [{ setting: s.name, bucket: process.env[s.name]!.trim() }] : []));
  if (!named.length) return [];
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  try {
    const elsewhere = new Set(await (stores.bucketsElsewhere ?? bucketsElsewhere)(named.map((n) => n.bucket)));
    return named.filter((n) => elsewhere.has(n.bucket)).map((n) => `${n.setting} is ${n.bucket}, which isn't in ${project}, so it may be another copy's. Set it as this copy has it.`);
  } catch (err) {
    return [`Couldn't check that the buckets are in ${project} (${codeOf(err)}), so nothing is deleted on a guess. Whoever runs this has to be able to list its buckets.`];
  }
}

/** Where this would delete from, as the settings here say, for whoever runs it to read before anything goes. */
export function placesSet(): string[] {
  const agent = process.env.VIZZY_MEMORY_BANK_ID?.trim() || process.env.ROOT_AGENT_RESOURCE_ID?.trim();
  return [
    ...STORE_SETTINGS.flatMap((name) => (process.env[name]?.trim() ? [`${name}=${process.env[name]!.trim()}`] : [])),
    ...(agent ? [`ROOT_AGENT_LOCATION=${agentLocation()}${process.env.ROOT_AGENT_LOCATION ? "" : " (not set, so this)"}`] : []),
  ];
}

type Opened = { ok: false; why: string } | { ok: true; run: DeleteRun; deletedAt: string | null };

/** The brand, or what is left of one that was deleted, ready to be looked at. */
async function openRun(tenantId: string, by: string, opts: LookOptions, gone: DeleteRun["gone"]): Promise<Opened> {
  const main = await mainBrandInTheWay(tenantId);
  if (main) return { ok: false, why: main === "main_brand" ? "That is this copy's main brand, the one its own admins are in. It can't be deleted." : STOP_REFUSAL_WORDS[main] };
  const brand = await getTenantById(tenantId);
  const before = brand ? null : await findDeletedBrand(tenantId);
  const region = brand?.region ?? before?.region;
  if (!region) return { ok: false, why: "There is no brand with that id." };
  const ctx = { tenantId, region, source: "system" as const };
  return { ok: true, deletedAt: before?.at ?? null, run: { ctx, brand, by, actor: by ? scriptActor("script", by) : "", rows: wholeBrandRows(ctx), stores: opts.stores ?? {}, gone } };
}

export interface BrandLook {
  ok: true;
  /** Null when it has been deleted already: then this looks for what arrived since. */
  brand: Tenant | null;
  deletedAt: string | null;
  /** Why it can't be deleted now. Empty when it can. */
  inTheWay: string[];
  /** Where nobody looks, since whoever runs this says the copy doesn't have it: the setting, and what it holds. */
  notLookedIn: string[];
  /** What it has, by place, and how many places hold nothing. */
  there: Array<{ place: string; n: number }>;
  empty: number;
  people: PeopleLeaving;
  /** An organisation with other brands in it. It leaves that one first, and takes this many tasks along. */
  shared: { organisationId: string; tasks: number } | null;
  /** Work other brands left in an organisation of its own. It is counted in `there`, and taken to where they are now first. */
  leftBehind: LeftBehind[];
  byHand: string[];
}

/** What deleting a brand would take, and what it would leave to do by hand. Reads only. */
export async function lookAtBrand(tenantId: string, opts: LookOptions = {}): Promise<BrandLook | { ok: false; why: string }> {
  const opened = await openRun(tenantId, "", opts, () => {});
  if (!opened.ok) return opened;
  const { run, deletedAt } = opened;
  const { brand } = run;
  const { words: inTheWay, notLookedIn } = await whatIsInTheWay(run, opts);
  const found: Found[] = [];
  for (const name of brand ? (Object.keys(STEPS) as StepName[]) : LAST_LOOK) {
    const its = await STEPS[name].count(run).catch((err: unknown) => {
      throw new Error(`Couldn't look at ${STEPS[name].what}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    });
    found.push(...its);
  }
  const counts = byPlace(found);
  const there = [...counts].flatMap(([place, n]) => (n ? [{ place, n }] : []));
  const people = brand ? await peopleOf(run) : { deleted: 0, moved: 0, leaving: 0, ownerless: [] };
  const { shared: organisationId, own } = brand ? await organisationsOfBrand(tenantId) : { shared: null, own: [] };
  return {
    ok: true,
    brand,
    deletedAt,
    inTheWay,
    notLookedIn,
    there,
    empty: counts.size - there.length,
    people,
    shared: organisationId ? { organisationId, tasks: await countBrandWork(run.ctx, organisationId, run.stores) } : null,
    leftBehind: await leftBehindByOthers(run, own),
    byHand: brand ? await byHandWords(run.ctx, brand, own, people) : [],
  };
}

/** It stopped before the end. `what` is where, in words, and `cause` is why. */
export class DeletionStoppedError extends Error {
  constructor(
    readonly what: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** A code for the audit log, never the message: a message can hold anything. */
function codeOf(err: unknown): string {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code === "string" || typeof code === "number") return String(code).slice(0, 80);
  // What this app throws is often a code already, such as chat_session_delete_403.
  return typeof message === "string" && /^[a-z0-9_]{1,80}$/.test(message) ? message : "error";
}

const NOT_BEGUN = { missing: "Somebody deleted it just now.", not_stopped: "Somebody started it again just now, so nothing was deleted.", too_soon: "Somebody started it and stopped it again just now, so nothing was deleted." } as const;

export interface BrandDeleted {
  ok: true;
  /** How much this run deleted, by place. */
  deleted: Record<string, number>;
  /** False when the audit log wouldn't take the last entry. It is in the output instead, to be kept. */
  audited: boolean;
}

/**
 * Delete a brand. Throws DeletionStoppedError when it stops half way, with what is gone gone and the
 * rest where it was. Any other error came before anything went.
 */
export async function deleteBrand(tenantId: string, opts: LookOptions & { by: string; onStep?: (what: string) => void }): Promise<BrandDeleted | { ok: false; why: string }> {
  const deleted: Record<string, number> = {};
  const opened = await openRun(tenantId, opts.by, opts, (place, n) => {
    if (n) deleted[place] = (deleted[place] ?? 0) + n;
  });
  if (!opened.ok) return opened;
  const { run } = opened;
  const { words: inTheWay } = await whatIsInTheWay(run, opts);
  if (inTheWay.length) return { ok: false, why: inTheWay.join("\n") };

  const audit: Omit<BrandDeletionAudit, "status"> = { action: "brand.delete", actor: run.actor, tenantId, region: run.ctx.region, deleted, without: [...new Set(opts.without)].sort(), createdAt: new Date().toISOString() };
  const sink = run.stores.audit ?? gcsAuditSink();
  // Nothing goes before this is written. When it can't be, this throws and the brand is as it was.
  await writeAuditObject({ ...audit, status: "initiated" }, sink);
  const failed = (step: string, error: string) => writeAuditOutcome({ ...audit, status: "failed", step, error }, undefined, sink);
  if (run.brand) {
    const began = await beginBrandDeletion(tenantId, { stoppedBy: new Date((await googleNow(tenantId)) - (opts.local ? 0 : STOPPED_FOR_MS)).toISOString() }).catch(async (err: unknown) => {
      await failed("begin", codeOf(err));
      throw err;
    });
    if (!began.ok) {
      await failed("begin", began.why);
      return { ok: false, why: NOT_BEGUN[began.why] };
    }
    run.brand = { ...run.brand, deletingAt: began.at };
  }
  let at: StepName = "live_pages";
  try {
    if (run.brand) {
      for (at of Object.keys(STEPS) as StepName[]) {
        opts.onStep?.(STEPS[at].what);
        await STEPS[at].remove(run);
      }
    }
    opts.onStep?.("anything that came in meanwhile");
    run.rows = wholeBrandRows(run.ctx);
    for (at of LAST_LOOK) await STEPS[at].remove(run);
  } catch (err) {
    await failed(at, codeOf(err));
    throw new DeletionStoppedError(STEPS[at].what, err);
  }
  const { wormPersisted } = await writeAuditOutcome({ ...audit, status: "completed" }, undefined, sink);
  return { ok: true, deleted, audited: wormPersisted };
}
