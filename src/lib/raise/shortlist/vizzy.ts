import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { isRaiseShortlistEnabled } from "./flags";

/**
 * What Vizzy's chat envelope says about investors that fit (`raiseShortlist`): "1" with the switch on
 * and the brand granted the Raise kit, "" otherwise so a chat that had it loses it, and nothing at
 * all while Vizzy can't work on decks. The grant is read only with the switch on.
 */
export async function raiseShortlistForVizzy(ctx: TenantContext, granted: (c: TenantContext) => Promise<boolean> = (c) => brandCanUse(c, "raise_kit")): Promise<string | undefined> {
  if (!isVizzyRaiseEnabled()) return undefined;
  if (!isRaiseShortlistEnabled()) return "";
  return (await granted(ctx).catch(() => false)) ? "1" : "";
}
