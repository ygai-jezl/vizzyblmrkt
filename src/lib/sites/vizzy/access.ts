import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import { isVizzySitesEnabled } from "../flags";

/**
 * Whether Vizzy writes idea pages for this brand (VIZZY_SITES_ENABLED and site_build), for the
 * chat's envelope and the ways in. The canvas route asks again on every call.
 */

export interface VizzyPagesDeps {
  granted?: (ctx: TenantContext) => Promise<boolean>;
}

const grantedFor = (ctx: TenantContext, deps: VizzyPagesDeps) => (deps.granted ?? ((c) => brandCanUse(c, "site_build")))(ctx).catch(() => false);

/** The envelope's `sitePages`: "1" with the switch on and the brand granted, "" without the grant, and nothing with the switch off. */
export async function sitePagesForVizzy(ctx: TenantContext, deps: VizzyPagesDeps = {}): Promise<string | undefined> {
  if (!isVizzySitesEnabled()) return undefined;
  return (await grantedFor(ctx, deps)) ? "1" : "";
}

/** Whether this person sees Ask Vizzy to write it: an admin, with the switch on and the brand granted. */
export async function canAskVizzyForPages(ctx: TenantContext, deps: VizzyPagesDeps = {}): Promise<boolean> {
  if (!isVizzySitesEnabled() || ctx.role !== "admin") return false;
  return grantedFor(ctx, deps);
}
