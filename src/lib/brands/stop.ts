import { accountsOfBrand, signOutAccounts } from "@/lib/auth/brandAccounts";
import { isMainBrand, mainBrandId } from "@/lib/platform/mainBrand";
import { getTenantById, isStoppedBrand, setBrandStopped } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { holdBackOverdue, whatIsOverdue, type HeldBack } from "./startAgain";

/**
 * Stop a brand, and start it again (Work task 81). Stopped, nobody can open it, its pages and forms
 * are closed, its app's keys are refused and no job runs for it, except what it still owes people
 * (docs/self-host.md, "Stop or delete a brand"). Its work is kept, and Start again opens it, with
 * nothing overdue sent and its journeys paused.
 *
 * Stop closes the brand first, then signs its people out, so nobody can sign back in between the two.
 * The main brand can't be stopped: the copy's own admins are in it, and so is whoever would start it
 * again. When the copy hasn't said which brand that is, no brand can be stopped.
 */

/** Why a brand can't be stopped. */
export type StopRefusal = "no_brand" | "main_brand" | "main_brand_unknown";

export const STOP_REFUSAL_WORDS: Record<StopRefusal, string> = {
  no_brand: "There is no brand with that id.",
  main_brand: "That is this copy's main brand, the one its own admins are in. It can't be stopped.",
  main_brand_unknown: "ADMIN_BOOTSTRAP_TENANT_ID isn't set here, so this can't tell the copy's main brand from the others. Set it to the main brand's id, as the copy has it, then try again.",
};

export type StopCheck = { ok: false; why: StopRefusal } | { ok: true; brand: Tenant };

/** Whether a brand can be stopped, and the brand as it is. Reads only. */
export async function checkStop(tenantId: string): Promise<StopCheck> {
  if (mainBrandId() === null) return { ok: false, why: "main_brand_unknown" };
  if (isMainBrand(tenantId)) return { ok: false, why: "main_brand" };
  const brand = await getTenantById(tenantId);
  return brand ? { ok: true, brand } : { ok: false, why: "no_brand" };
}

/**
 * How long Stop waits between closing the brand and signing people out. Firebase ends the sign-ins
 * made before a moment it keeps in whole seconds, by the clock of whoever asks. So someone who
 * signed in a moment before the brand closed would stay in without the wait.
 */
export const SETTLE_MS = 2_000;

export interface Stopped {
  ok: true;
  brand: Tenant;
  /** False when it was stopped already: only the signing out ran again. */
  changed: boolean;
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
  opts: { actor: string; sleep?: (ms: number) => Promise<unknown> },
): Promise<Stopped | { ok: false; why: StopRefusal }> {
  const check = await checkStop(tenantId);
  if (!check.ok) return check;
  const closed = await setBrandStopped(tenantId, { stopped: true, actor: opts.actor });
  if (closed === "missing") return { ok: false, why: "no_brand" };
  const done = { ok: true as const, brand: check.brand, changed: closed === "changed" };
  await (opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(SETTLE_MS);
  let people: string[];
  try {
    people = await accountsOfBrand(tenantId);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    return { ...done, signedOut: 0, left: null, code: typeof code === "string" ? code : "unknown" };
  }
  const out = await signOutAccounts(people);
  return { ...done, signedOut: out.signedOut, left: out.failed, ...(out.code ? { code: out.code } : {}) };
}

/** The brand's own data, for work no person's session asks for. */
const contextOf = (brand: Tenant): TenantContext => ({ tenantId: brand.id, region: brand.region, source: "system" });

export type StartCheck = { ok: false; why: "no_brand" | "open" } | { ok: true; brand: Tenant; held: HeldBack };

/** Whether a brand can be started again, and what that would hold back. Reads only. */
export async function checkStart(tenantId: string): Promise<StartCheck> {
  const brand = await getTenantById(tenantId);
  if (!brand) return { ok: false, why: "no_brand" };
  if (!isStoppedBrand(brand)) return { ok: false, why: "open" };
  return { ok: true, brand, held: await whatIsOverdue(contextOf(brand)) };
}

/**
 * Start a stopped brand again. What came due while it was stopped is held back first
 * (src/lib/brands/startAgain.ts), then it opens and its people sign in as before. When holding back
 * fails this throws with the brand still stopped, and asking again carries on from there.
 */
export async function startBrand(tenantId: string, opts: { actor: string }): Promise<StartCheck> {
  const brand = await getTenantById(tenantId);
  if (!brand) return { ok: false, why: "no_brand" };
  if (!isStoppedBrand(brand)) return { ok: false, why: "open" };
  const held = await holdBackOverdue(contextOf(brand));
  const opened = await setBrandStopped(tenantId, { stopped: false, actor: opts.actor });
  if (opened === "missing") return { ok: false, why: "no_brand" };
  return { ok: true, brand, held };
}
