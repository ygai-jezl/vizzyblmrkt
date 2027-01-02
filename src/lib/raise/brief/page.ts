import { canUseRaiseKit } from "@/lib/raise/docs/adminApi";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import type { RaiseKit } from "@/lib/raise/pipeline/presets";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import type { TenantContext } from "@/lib/tenant";
import { isRaiseBriefEnabled } from "./flags";

/**
 * What Find investors' own page on People has for this admin (RAISE_BRIEF_ENABLED), or null where there
 * is none: a member reads the board, and a board for loans and grants finds no investors. The page is in
 * every plan. Two of its buttons are part of the Raise kit: `kit`, drafting an intro, and `programmes`,
 * applying to an accelerator.
 */
export async function investorsPage(ctx: TenantContext, kind: RaiseKit, deps: Parameters<typeof canUseRaiseKit>[1] = {}): Promise<{ kit: boolean; programmes: boolean } | null> {
  if (kind !== "raising" || ctx.role !== "admin" || !isRaiseBriefEnabled()) return null;
  // A plan that can't be read is taken as one without it: the page still works.
  const kit = await canUseRaiseKit(ctx, deps).catch(() => false);
  return { kit: kit && isRaiseReasonsEnabled(), programmes: kit && isRaiseApplicationsEnabled() };
}
