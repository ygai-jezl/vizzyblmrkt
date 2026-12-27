import { createHash } from "node:crypto";
import { keepAddress, livePageStoreOf, type LiveDeps } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { Tenant } from "@/lib/types/tenant";
import { siteAddressOf } from "@/lib/types/siteAddress";
import { isSitesHostingEnabled } from "../flags";

/**
 * The daily pass over brands' addresses (Work task 28, SITES_HOSTING_ENABLED), a part of the
 * scheduled tick's page lane. Once a day, at a tick of its own that its id picks, each brand with an
 * address has it built from its records again: that finishes a publish or a take down that didn't,
 * closes previews past their day, and clears copies of files nothing names. So whatever went wrong
 * at the time, what is public matches the records within a day. A suspended brand is done too: that
 * is how its pages leave its address.
 *
 * A brand whose tick is missed waits for the next day's.
 */

export const ADDRESS_PASS = {
  TICK_MS: 2 * 60_000,
  /** Ticks in a day. */
  TICKS: 720,
  /** Time one brand's address needs. */
  MIN_LEFT_MS: 5_000,
} as const;

/** The tick of the day a brand's address is looked at. */
export const tickOf = (tenantId: string): number => createHash("sha256").update(tenantId).digest().readUInt32BE(0) % ADDRESS_PASS.TICKS;

export interface AddressPassResult {
  brands: number;
  /** Addresses that said something other than their records. */
  rebuilt: number;
  finished: number;
  cleared: number;
  failed: number;
}

export async function runAddressPass(opts: { deadlineMs: number }, deps: LiveDeps & { clock?: () => number; listTenants?: () => Promise<Tenant[]> } = {}): Promise<AddressPassResult> {
  const result: AddressPassResult = { brands: 0, rebuilt: 0, finished: 0, cleared: 0, failed: 0 };
  if (!isSitesHostingEnabled() || !livePageStoreOf(deps).ready()) return result;
  const clock = deps.clock ?? Date.now;
  const tick = Math.floor(clock() / ADDRESS_PASS.TICK_MS) % ADDRESS_PASS.TICKS;
  const due = (await (deps.listTenants ?? listAllTenants)()).filter((t) => siteAddressOf(t) && tickOf(t.id) === tick);
  for (const t of due) {
    if (opts.deadlineMs - clock() < ADDRESS_PASS.MIN_LEFT_MS) {
      console.warn(JSON.stringify({ severity: "WARNING", message: "[live_pages] the daily pass ran out of time", left: due.length - result.brands }));
      break;
    }
    result.brands += 1;
    try {
      const done = await keepAddress({ tenantId: t.id, region: t.region }, clock(), deps);
      result.rebuilt += done.rebuilt;
      result.finished += done.finished;
      result.cleared += done.cleared;
      // An address that had drifted is worth seeing in the logs: something failed since yesterday.
      if (done.rebuilt || done.finished) console.warn(JSON.stringify({ severity: "WARNING", message: "[live_pages] the daily pass put an address right", tenantId: t.id, ...done }));
    } catch (err) {
      result.failed += 1;
      console.error(JSON.stringify({ severity: "ERROR", message: "[live_pages] the daily pass failed for a brand", tenantId: t.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    }
  }
  return result;
}
