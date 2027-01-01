import { builderKeyOff } from "@/lib/connect/builders/on";
import { readRequestBytesCapped } from "@/lib/http/readBody";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { lookOriginFrom } from "@/lib/looks/view";
import { forTenant, isRateLimited, organisationIdFor, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import type { Tenant } from "@/lib/types/tenant";
import { actingKeyNow } from "@/lib/work/keys/auth";
import { keyAccessOf, type WorkKeyHttpDeps } from "@/lib/work/keys/http";
import { isSignInConnection, signInEnding, type WorkKey } from "@/lib/work/keys/types";
import { isSitesHostingEnabled } from "../flags";
import { tenantMayHost } from "./access";
import { cannotSave, checkPage, draftAnswer, getBuiltPage, passStillWorks, saveDraft, type BuiltDeps } from "./drafts";
import { readUploadPass } from "./pass";
import { takeRoom } from "./room";
import { unpackPage } from "./unpack";
import { builtLine, SAVED_WORDS, UNPACK_WORDS, UPLOAD_WORDS as W } from "./words";

/**
 * PUT /api/sites/draft: the door an editor sends a built page through (Work task 28,
 * SITES_HOSTING_ENABLED). In order, each step before the next one's cost:
 *
 * 1. The switch, else 404, and the origin, as on the editor's other doors.
 * 2. The pass from save_page_draft: this app's own signature and its time, with no read. The brand
 *    and the idea come from it, never from the request.
 * 3. The key it was given to, read live: revoked, expired, off the team or read only, and it stops.
 * 4. The brand still may host, and the idea is still there.
 * 5. The record still waits for this very pass, so a used or replaced one never costs a read.
 * 6. The brand's limit, then one of a few places: each upload is held in memory, and the app has
 *    little of it, so a few run at once, never all of them one brand's, and the rest are asked to
 *    come back in seconds.
 * 7. The zip, capped and timed, then its files (./unpack.ts), then the checks, then the save, which
 *    uses the pass up. A zip that is refused leaves the pass working, so the editor can try again.
 *
 * Every upload writes one log line, site_draft_upload, with ids, sizes and the outcome, never the
 * pass or a file's name.
 */

export interface UploadDeps extends WorkKeyHttpDeps, BuiltDeps {
  /** Runs the checks on a page (tests pass their own). */
  check?: typeof checkPage;
}

/** A brand's uploads: far more than anyone builds, few enough that a loop can't keep the app busy. */
export const UPLOAD_LIMIT: RateLimitConfig = { prefix: "site_draft_upload", burstLimit: 10, hourlyLimit: 120 };
/** How long a zip may take to arrive. */
const ARRIVES_WITHIN_MS = 120_000;
const RETRY_SECONDS = 5;

type Said = { status: number; error: string; message: string; retryAfter?: number };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}

const say = (status: number, error: string, message: string, retryAfter?: number): Said => ({ status, error, message, ...(retryAfter ? { retryAfter } : {}) });

/** The pass, to the brand and the idea it lets one page in for, or why not: steps 2 to 5. */
async function letIn(req: Request, now: Date, deps: UploadDeps): Promise<{ ok: true; ctx: TenantContext; brand: Tenant; key: WorkKey; campaignId: string; name: string; hash: string } | { ok: false; said: Said; tenantId?: string }> {
  const read = readUploadPass(req.headers.get("authorization"), now);
  if (!read.ok) {
    const said = { missing: say(401, "pass_missing", W.passMissing), invalid: say(401, "pass_invalid", W.passInvalid), expired: say(401, "pass_over", W.passOver) }[read.why];
    return { ok: false, said };
  }
  const { tenantId, campaignId, keyId, ending } = read.pass;
  const no = (said: Said) => ({ ok: false as const, said, tenantId });
  const auth = await actingKeyNow(keyId, "sites", { controlDb: deps.controlDb, account: deps.account, now: deps.now });
  // The key's own brand, read now, must be the pass's: the context below is the key's, as on a call.
  if (!auth.ok || auth.brand.id !== tenantId) return no(say(401, "key_stopped", W.keyStopped));
  const { ctx, brand, key } = auth;
  // Turning an app builder's AI off stops all its keys at once, and the passes they were given.
  if (builderKeyOff(key)) return no(say(401, "key_stopped", W.keyStopped));
  // Signing out of the editor ends a sign in's tokens but keeps its connection: the pass ends with them.
  if (signInEnding(key, "sites") > ending) return no(say(401, "key_stopped", W.keyStopped));
  if (!tenantMayHost(brand)) return no(say(403, "not_allowed", W.notAllowed));
  if ((await keyAccessOf(key, brand, deps)()) !== "write") return no(say(403, "read_only", W.readOnly));
  const db = dbOf(ctx, deps);
  const [campaign, page] = await Promise.all([forTenant(ctx, db).campaigns.getById(campaignId), getBuiltPage(ctx, campaignId, { db })]);
  if (!campaign || campaign.linkOnly) return no(say(404, "idea_missing", W.ideaMissing));
  if (!passStillWorks(page, read.hash, now)) return no(say(401, "pass_over", W.passOver));
  if (cannotSave(ctx, deps) === "no_storage") return no(say(503, "no_storage", W.noStorage));
  return { ok: true, ctx, brand, key, campaignId, name: campaign.waitlistName, hash: read.hash };
}

const dbOf = (ctx: TenantContext, deps: UploadDeps) => deps.db ?? deps.regionDb?.(ctx.region);

export async function handleDraftUpload(req: Request, deps: UploadDeps = {}): Promise<Response> {
  if (!isSitesHostingEnabled()) return json(404, { error: "sites_hosting_off", message: W.off });
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const started = Date.now();
  const line: Record<string, unknown> = { tenantId: null, campaignId: null };
  let said: Said | null;
  let body: Record<string, unknown> | null = null;
  try {
    const r = await take(req, deps, line);
    said = "said" in r ? r.said : null;
    if ("body" in r) body = r.body;
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[site_draft] upload failed", tenantId: line.tenantId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    said = say(503, "unavailable", W.unavailable, 30);
  }
  const status = said?.status ?? 200;
  (deps.log ?? ((l) => console.info(JSON.stringify(l))))({ severity: "INFO", message: "[site_draft] upload", event: "site_draft_upload", ...line, status, outcome: said?.error ?? "saved", ms: Date.now() - started });
  if (said) return json(status, { error: said.error, message: said.message }, said.retryAfter ? { "retry-after": String(said.retryAfter) } : {});
  return json(200, body);
}

async function take(req: Request, deps: UploadDeps, line: Record<string, unknown>): Promise<{ said: Said } | { body: Record<string, unknown> }> {
  const now = deps.now?.() ?? new Date();
  const who = await letIn(req, now, deps);
  if (!who.ok) {
    line.tenantId = who.tenantId ?? null;
    return { said: who.said };
  }
  const { ctx, brand, key, campaignId, hash } = who;
  Object.assign(line, { tenantId: ctx.tenantId, campaignId, organisationId: brand.organisationId ?? organisationIdFor(brand.id), app: key.app });
  const limit = deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: deps.controlDb }));
  if (await limit(`tenant:${ctx.tenantId}`, UPLOAD_LIMIT)) return { said: say(429, "too_many", W.tooMany, 60) };
  const giveBack = takeRoom(ctx.tenantId);
  if (!giveBack) return { said: say(503, "busy", W.busy, RETRY_SECONDS) };
  try {
    const sent = await readRequestBytesCapped(req, { maxBytes: BUILT_PAGE_LIMITS.zipBytes, withinMs: ARRIVES_WITHIN_MS });
    if (!sent.ok) return { said: { too_big: say(413, "too_big", W.tooBig), too_slow: say(408, "too_slow", W.tooSlow), cut_short: say(400, "cut_short", W.cutShort) }[sent.why] };
    line.zipBytes = sent.bytes.length;
    const unpacked = await unpackPage(sent.bytes);
    if (!unpacked.ok) return { said: say(422, unpacked.problem, builtLine(UNPACK_WORDS[unpacked.problem], { name: unpacked.name ?? "A file" })) };
    const { page } = unpacked;
    Object.assign(line, { files: page.files.size, bytes: page.bytes });
    const own = { ...deps, db: dbOf(ctx, deps) };
    const checked = await (deps.check ?? checkPage)(ctx, brand, campaignId, page.files, lookOriginFrom(req.headers), own);
    const draft = await saveDraft(ctx, campaignId, { hash, page, checked, by: ctx.userId ?? null, app: key.app, ...(isSignInConnection(key) ? { appName: key.name } : {}) }, own);
    if (draft === "pass_over") return { said: say(401, "pass_over", W.passOver) };
    if (draft === "idea_missing") return { said: say(404, "idea_missing", W.ideaMissing) };
    return {
      body: {
        saved: true,
        idea: campaignId,
        name: who.name,
        ...draftAnswer(draft),
        ...(page.leftOut.length ? { leftOut: page.leftOut, leftOutWhy: SAVED_WORDS.leftOut } : {}),
        says: SAVED_WORDS.saved,
        next: draft.checks.some((c) => c.result === "stops") ? SAVED_WORDS.fixStops : SAVED_WORDS.lookItOver,
      },
    };
  } finally {
    giveBack();
  }
}
