import { accountsOfBrand, signOutAccounts, type BrandOfAccounts } from "@/lib/auth/brandAccounts";
import { mainBrandId } from "@/lib/platform/mainBrand";
import { clockGap, forTenant, getTenantById, hasLivePages, isStoppedBrand, keepAddress, livePageStoreOf, setBrandStopped } from "@/lib/tenant";
import type { LivePageStores, TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { holdBackOverdue, StartCutShort, whatIsOverdue, type HeldBack } from "./startAgain";

/**
 * Stop a brand, and start it again (Work task 81). Stopped, nobody can open it, its pages and forms
 * are closed, its app's keys are refused and no job runs for it, except what it still owes people
 * (docs/self-host.md, "Stop or delete a brand"). Its work is kept, and Start again opens it, with
 * nothing overdue sent and its journeys paused. Once its deletion has begun (./delete.ts) it can't be
 * started again, since part of its work may be gone.
 *
 * Stop closes the brand first, then signs its people out, so nobody can sign back in between the two.
 * Its people are the ones whose own brand it is. Somebody who works in it from a brand of their own
 * stays signed in, since they may be at work there: this one answers them nothing, and says why
 * (ActiveBrandClosedError). The pages at its own address here leave it in the meantime, and Start again
 * puts them back. The main brand can't be stopped: the copy's own admins are in it, and so is whoever
 * would start it again. While it isn't clear which brand that is, no brand can be stopped.
 */

/** Why a brand can't be stopped. */
export type StopRefusal = "no_brand" | "main_brand" | "main_brand_unknown" | "main_brand_missing" | "clock_off";

/** How far this computer's clock may be from Google's for Stop to go on (SETTLE_MS). */
const CLOCK_LIMIT_MS = 30_000;

export const STOP_REFUSAL_WORDS: Record<StopRefusal, string> = {
  no_brand: "There is no brand with that id.",
  main_brand: "That is this copy's main brand, the one its own admins are in. It can't be stopped.",
  main_brand_unknown: "ADMIN_BOOTSTRAP_TENANT_ID isn't set here, so this can't tell the copy's main brand from the others. Set it to the main brand's id, as the copy has it, then try again.",
  main_brand_missing: "ADMIN_BOOTSTRAP_TENANT_ID names a brand that isn't on this copy, so this can't tell its main brand from the others. Set it to the main brand's id, as the copy has it, then try again.",
  clock_off: `This computer's clock is more than ${CLOCK_LIMIT_MS / 1000} seconds off, and people are signed out by it, so somebody could stay in. Set the clock right, then try again.`,
};

/**
 * Why a brand is never to be closed, whatever its state: it is the main one, or it isn't clear which
 * one that is. An id nobody has is as good as none: with it, the main brand would look like any other.
 * Null when neither.
 */
export async function mainBrandInTheWay(tenantId: string): Promise<Exclude<StopRefusal, "no_brand" | "clock_off"> | null> {
  const main = mainBrandId();
  if (main === null) return "main_brand_unknown";
  if (main === tenantId) return "main_brand";
  return (await getTenantById(main)) ? null : "main_brand_missing";
}

/** The copy's main brand in words, for whoever runs a script to see that it is the one they mean. "" when it isn't known. */
export async function mainBrandWords(): Promise<string> {
  const main = mainBrandId();
  const brand = main ? await getTenantById(main) : null;
  return brand ? `This copy's main brand is ${brand.id} "${brand.tenantName}".` : "";
}

/** `behindMs`: how far this computer's clock can be behind Google's. */
export type StopCheck = { ok: false; why: StopRefusal } | { ok: true; brand: Tenant; behindMs: number };

/** Whether a brand can be stopped, and the brand as it is. Reads only. */
export async function checkStop(tenantId: string): Promise<StopCheck> {
  const why = await mainBrandInTheWay(tenantId);
  if (why) return { ok: false, why };
  const brand = await getTenantById(tenantId);
  if (!brand) return { ok: false, why: "no_brand" };
  const { least, most } = (await clockGap(tenantId)) ?? { least: 0, most: 0 };
  if (least > CLOCK_LIMIT_MS || most < -CLOCK_LIMIT_MS) return { ok: false, why: "clock_off" };
  return { ok: true, brand, behindMs: Math.max(0, most) };
}

/** Who a brand's closing reaches: how many have it as their own, and how many more work in it from another. */
export async function whoIsIn(brand: Pick<Tenant, "region"> & BrandOfAccounts): Promise<{ own: number; visiting: number }> {
  const own = await accountsOfBrand(brand);
  const team = await forTenant(contextOf(brand)).members.find();
  return { own: own.length, visiting: team.filter((m) => !own.includes(m.userId)).length };
}

/**
 * How long Stop waits between closing the brand and signing people out. Firebase ends the sign-ins
 * made before a moment it keeps in whole seconds, by the clock of whoever asks. So someone who
 * signed in a moment before the brand closed would stay in without the wait. By a clock that is
 * behind, that moment is earlier still, so it waits that much longer.
 */
export const SETTLE_MS = 2_000;

/**
 * What became of the pages the brand published at its own address here (SITES_HOSTING_ENABLED): there
 * are none, they followed, or this couldn't do it and the app's daily pass will (sites/built/daily.ts).
 */
export type PagesFollow = "none" | "done" | "later";

/** Bring the pages at a brand's own address in step with whether it is open. Never throws, and safe to ask again. */
export async function followPages(brand: Pick<Tenant, "id" | "region">, stores: LivePageStores = {}): Promise<PagesFollow> {
  const who = { tenantId: brand.id, region: brand.region };
  try {
    if (!(await hasLivePages(who, stores))) return "none";
    if (!livePageStoreOf(stores).ready()) return "later";
    await keepAddress(who, Date.now(), stores);
    return "done";
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[brands] a brand's own address didn't follow", tenantId: brand.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return "later";
  }
}

export interface Stopped {
  ok: true;
  brand: Tenant;
  /** False when it was stopped already: only its pages and the signing out ran again. */
  changed: boolean;
  pages: PagesFollow;
  signedOut: number;
  /** People still signed in because Firebase refused, or null when they couldn't even be listed. */
  left: number | null;
  /** Firebase's code for that. */
  code?: string;
}

/**
 * Stop a brand. The brand is closed even when signing people out fails: the answer says how many are
 * left, and asking again signs them out.
 */
export async function stopBrand(
  tenantId: string,
  opts: { actor: string; sleep?: (ms: number) => Promise<unknown> } & LivePageStores,
): Promise<Stopped | { ok: false; why: StopRefusal }> {
  const check = await checkStop(tenantId);
  if (!check.ok) return check;
  const closed = await setBrandStopped(tenantId, { stopped: true, actor: opts.actor });
  if (closed === "missing") return { ok: false, why: "no_brand" };
  // Beside the wait and the signing out, so slow storage holds up neither.
  const pages = followPages(check.brand, opts);
  const done = { ok: true as const, brand: check.brand, changed: closed === "changed" };
  await (opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(SETTLE_MS + check.behindMs);
  let people: string[];
  try {
    people = await accountsOfBrand(check.brand);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    return { ...done, pages: await pages, signedOut: 0, left: null, code: typeof code === "string" ? code : "unknown" };
  }
  const out = await signOutAccounts(people);
  return { ...done, pages: await pages, signedOut: out.signedOut, left: out.failed, ...(out.code ? { code: out.code } : {}) };
}

/** The brand's own data, for work no person's session asks for. */
const contextOf = (brand: Pick<Tenant, "id" | "region">): TenantContext => ({ tenantId: brand.id, region: brand.region, source: "system" });

/** Why a brand can't be started again. */
export type StartRefusal = "no_brand" | "open" | "deleting";
export type StartCheck = { ok: false; why: StartRefusal } | { ok: true; brand: Tenant; held: HeldBack };
export type Started = { ok: false; why: StartRefusal } | { ok: true; brand: Tenant; held: HeldBack; pages: PagesFollow };

async function stoppedBrand(tenantId: string): Promise<{ ok: false; why: StartRefusal } | { ok: true; brand: Tenant }> {
  const brand = await getTenantById(tenantId);
  if (!brand) return { ok: false, why: "no_brand" };
  if (brand.deletingAt) return { ok: false, why: "deleting" };
  return isStoppedBrand(brand) ? { ok: true, brand } : { ok: false, why: "open" };
}

/** Whether a brand can be started again, and what that would hold back. Reads only. */
export async function checkStart(tenantId: string): Promise<StartCheck> {
  const check = await stoppedBrand(tenantId);
  return check.ok ? { ...check, held: await whatIsOverdue(contextOf(check.brand)) } : check;
}

/**
 * Start a stopped brand again. What came due while it was stopped is held back first
 * (src/lib/brands/startAgain.ts), then it opens, its pages come back and its people sign in as before.
 * When any of that fails before it opens, this throws StartCutShort with the brand still stopped and
 * what it had held back by then, and asking again carries on from there.
 */
export async function startBrand(tenantId: string, opts: { actor: string } & LivePageStores): Promise<Started> {
  const check = await stoppedBrand(tenantId);
  if (!check.ok) return check;
  const held = await holdBackOverdue(contextOf(check.brand));
  const opened = await setBrandStopped(tenantId, { stopped: false, actor: opts.actor }).catch((err: unknown) => {
    throw new StartCutShort(held, err);
  });
  if (opened === "missing") return { ok: false, why: "no_brand" };
  if (opened === "deleting") return { ok: false, why: "deleting" };
  return { ...check, held, pages: await followPages(check.brand, opts) };
}
