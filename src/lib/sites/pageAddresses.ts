import { globalOriginConflict } from "@/lib/domains/ownership";
import {
  addPageTagClaim,
  getTenantById,
  getTenantsByPageTagOrigin,
  logDomainGrant,
  readPageTagClaims,
  removePageTagClaim,
  setPageTagResult,
  type TenantContext,
} from "@/lib/tenant";
import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isLiveClaim, parsePageTagClaims, type PageTagClaim, type TagDropReason, type TagResult } from "@/lib/types/pageTag";
import { forgetBrandOrigins } from "./cors";
import { checkTag, claimableOrigin, newTagToken, tagHtml, type ClaimRefusal, type HomePageReader } from "./tagVerify";

/**
 * A brand's page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED): add one, check its tag,
 * remove it, and the view the Page & widget tab shows. The brand always comes from the caller's
 * server side context; the admin routes decide who may call (src/lib/sites/pageAddressAdmin.ts),
 * and the weekly check calls `recheckPageAddress` for each proven address.
 *
 * Every address that becomes proven, or stops being proven, gets a `domain_grants` line with the
 * method `page_tag`, as verified domains do, so a page address is always traceable.
 */

export interface PageAddressDeps {
  db?: FirestoreLike;
  /** A fixed time for every step (tests). */
  now?: string;
  /** The clock a check reads after the page is read, when `now` isn't given (the weekly check). */
  clock?: () => number;
  read?: HomePageReader;
}

/** Adding addresses, per brand: each add is one write, never a read of the page. */
export const PAGE_TAG_ADD_LIMIT: RateLimitConfig = { prefix: "sites_tag_add", burstLimit: 10, hourlyLimit: 60 };
/** Checks, per brand: each reads the address's home page once. */
export const PAGE_TAG_CHECK_LIMIT: RateLimitConfig = { prefix: "sites_tag_check", burstLimit: 6, hourlyLimit: 60 };

/** Whether this brand is over its limit for adding or checking. Counts the call when it isn't. */
export function isPageTagCallLimited(ctx: TenantContext, call: "add" | "check", db?: FirestoreLike): Promise<boolean> {
  return isRateLimited(ctx.tenantId, call === "add" ? PAGE_TAG_ADD_LIMIT : PAGE_TAG_CHECK_LIMIT, db ? { db } : {});
}

/** What the Page & widget tab shows for an address. The token is no secret: it goes on a public page. */
export interface PageAddressView {
  origin: string;
  state: PageTagClaim["state"];
  /** The meta tag to put in the head of the address's home page. */
  tag: string;
  lastResult: TagResult | null;
  lastCheckAt: string | null;
  provenAt: string | null;
  droppedWhy: TagDropReason | null;
}

export function pageAddressView(claim: PageTagClaim): PageAddressView {
  return {
    origin: claim.origin,
    state: claim.state,
    tag: tagHtml(claim.token),
    lastResult: claim.lastResult ?? null,
    lastCheckAt: claim.lastCheckAt ?? null,
    provenAt: claim.provenAt ?? null,
    droppedWhy: claim.droppedWhy ?? null,
  };
}

/** The brand's addresses, in the order they were added. */
export async function listPageAddresses(ctx: TenantContext, deps: PageAddressDeps = {}): Promise<PageAddressView[]> {
  return (await readPageTagClaims(ctx.tenantId, deps.db)).map(pageAddressView);
}

/**
 * Whether another brand holds `origin`: as a verified domain, or as a page address proven by a tag
 * whose proof is fresh. When this brand's own claim (`mine`) is proven and fresh too, the brand that
 * proved it first keeps it (the lower brand id on a tie), so two brands whose tags are both on one
 * page settle the same way whichever is checked first.
 */
async function heldByOther(origin: string, selfTenantId: string, opts: { db?: FirestoreLike; nowMs: number; mine?: PageTagClaim }): Promise<boolean> {
  if (await globalOriginConflict(origin, selfTenantId, opts.db)) return true;
  const mineAt = opts.mine && isLiveClaim(opts.mine, opts.nowMs) && opts.mine.provenAt ? Date.parse(opts.mine.provenAt) : Number.NaN;
  for (const other of await getTenantsByPageTagOrigin(origin, opts.db)) {
    if (other.id === selfTenantId) continue;
    const theirs = parsePageTagClaims(other.pageTagClaims).find((c) => c.origin === origin);
    if (!theirs || !isLiveClaim(theirs, opts.nowMs)) continue;
    if (!Number.isFinite(mineAt)) return true;
    const theirsAt = Date.parse(theirs.provenAt ?? "");
    if (theirsAt < mineAt || (theirsAt === mineAt && other.id < selfTenantId)) return true;
  }
  return false;
}

export type AddPageAddressRefusal = ClaimRefusal | "taken" | "too_many" | "no_brand";

/**
 * Add an address from what a person typed. It starts pending, with the tag to put on its home page;
 * nothing is read until they check it. Refused when it can't be claimed (see claimableOrigin), the
 * brand already has it as a verified domain, another brand holds it, or the brand has its fill.
 */
export async function addPageAddress(
  ctx: TenantContext,
  input: string,
  deps: PageAddressDeps = {},
): Promise<{ ok: true; address: PageAddressView; added: boolean } | { ok: false; error: AddPageAddressRefusal }> {
  const tenant = await getTenantById(ctx.tenantId, deps.db);
  if (!tenant) return { ok: false, error: "no_brand" };
  const claimable = claimableOrigin(input, tenant.allowedOrigins);
  if (!claimable.ok) return claimable;
  const now = deps.now ?? new Date().toISOString();
  if (await heldByOther(claimable.origin, ctx.tenantId, { db: deps.db, nowMs: Date.parse(now) })) return { ok: false, error: "taken" };
  const r = await addPageTagClaim(
    ctx.tenantId,
    { origin: claimable.origin, token: newTagToken(), ...(ctx.userId ? { addedBy: ctx.userId } : {}), now },
    deps.db,
  );
  if (!r.ok) return r;
  return { ok: true, address: pageAddressView(r.claim), added: r.added };
}

/** Read the address's home page for its tag, keep what was found, and record a change of proof. */
async function runCheck(
  tenantId: string,
  claim: PageTagClaim,
  actorUid: string | undefined,
  deps: PageAddressDeps,
): Promise<{ claim: PageTagClaim; result: TagResult } | null> {
  let result: TagResult = await checkTag(claim.origin, claim.token, deps.read);
  // The time is taken after the page is read, which can take seconds, so who holds the origin and
  // whether a proof has lapsed are judged as they are when this check writes.
  const now = deps.now ?? new Date((deps.clock ?? Date.now)()).toISOString();
  const nowMs = Date.parse(now);
  const audit = async (action: "grant" | "revoke") => {
    await logDomainGrant(
      { tenantId, host: new URL(claim.origin).hostname, action, method: "page_tag", ...(actorUid ? { actorUid } : {}), createdAt: now },
      deps.db,
    );
  };
  if (result === "found" && (await heldByOther(claim.origin, tenantId, { db: deps.db, nowMs, mine: claim }))) result = "taken";
  let kept = await setPageTagResult(tenantId, { origin: claim.origin, token: claim.token, result, now }, deps.db);
  if (!kept) return null;
  // Live now and not as stored just before this write (newly proven, a lapsed proof found again, or
  // a proof a DNS grant dropped while the page was being read): ask once more who holds the origin,
  // now that this proof is written, and give way to any other holder at all. A DNS grant or another
  // brand's proof that landed while the page was being read is seen here, or that brand sees this
  // proof itself. Two brands racing may both give way, never both keep it; a person checks again
  // and the first to do so keeps it.
  if (isLiveClaim(kept.claim, nowMs) && !kept.wasLive && (await heldByOther(claim.origin, tenantId, { db: deps.db, nowMs }))) {
    result = "taken";
    const dropped = await setPageTagResult(tenantId, { origin: claim.origin, token: claim.token, result, now }, deps.db);
    if (!dropped) return null;
    if (!dropped.wasProven) {
      // A DNS grant dropped it between this check's two writes, and logged that revoke itself: only
      // this check's own proof, when it was new, still needs its grant line before it.
      forgetBrandOrigins(tenantId);
      if (!kept.wasProven) await audit("grant");
      return { claim: dropped.claim, result };
    }
    kept = { ...kept, claim: dropped.claim };
  }
  const proven = kept.claim.state === "proven";
  if (proven !== kept.wasProven) {
    forgetBrandOrigins(tenantId);
    await audit(proven ? "grant" : "revoke");
  }
  return { claim: kept.claim, result };
}

/** Check one address's tag now, for a person on the Page & widget tab. */
export async function checkPageAddress(
  ctx: TenantContext,
  origin: string,
  deps: PageAddressDeps = {},
): Promise<{ ok: true; address: PageAddressView; result: TagResult } | { ok: false; error: "not_found" }> {
  const claim = (await readPageTagClaims(ctx.tenantId, deps.db)).find((c) => c.origin === origin);
  if (!claim) return { ok: false, error: "not_found" };
  const r = await runCheck(ctx.tenantId, claim, ctx.userId, deps);
  if (!r) return { ok: false, error: "not_found" };
  return { ok: true, address: pageAddressView(r.claim), result: r.result };
}

/** The weekly check of one proven address (src/lib/sites/pageCheckLane.ts). No person acts. */
export async function recheckPageAddress(
  tenantId: string,
  claim: PageTagClaim,
  deps: PageAddressDeps = {},
): Promise<{ claim: PageTagClaim; result: TagResult } | null> {
  return runCheck(tenantId, claim, undefined, deps);
}

/** Remove an address. Pages there stop taking sign-ups within a minute. */
export async function removePageAddress(
  ctx: TenantContext,
  origin: string,
  deps: PageAddressDeps = {},
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const now = deps.now ?? new Date().toISOString();
  const gone = await removePageTagClaim(ctx.tenantId, { origin, now }, deps.db);
  if (!gone) return { ok: false, error: "not_found" };
  if (gone.state === "proven") {
    forgetBrandOrigins(ctx.tenantId);
    await logDomainGrant(
      { tenantId: ctx.tenantId, host: new URL(origin).hostname, action: "revoke", method: "page_tag", ...(ctx.userId ? { actorUid: ctx.userId } : {}), createdAt: now },
      deps.db,
    );
  }
  return { ok: true };
}
