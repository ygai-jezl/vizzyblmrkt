import type { TenantContext } from "@/lib/tenant/types";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { hasInvestorBoard, investorTools } from "./find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "./flags";

/**
 * What Vizzy's chat envelope says about finding investors (`raiseFind`): "1" for an admin of a brand
 * with an investor board and a tool that finds investors connected, "" otherwise so a chat that had
 * it loses it, and nothing at all while Vizzy can't work on decks. Nothing is read for a member or
 * with the switches off, and the board only once a tool is connected.
 */
export async function findInvestorsForVizzy(ctx: TenantContext): Promise<string | undefined> {
  if (!isVizzyRaiseEnabled()) return undefined;
  if (!isFindInvestorsEnabled() || ctx.role !== "admin") return "";
  try {
    return (await investorTools(ctx)).length && (await hasInvestorBoard(ctx)) ? "1" : "";
  } catch {
    return "";
  }
}

/**
 * Whether Vizzy may name the firms that still need a person on the board (`raiseFirms`,
 * RAISE_FOUND_FIRMS_ENABLED): "1" only beside `raiseFind`'s "1", and otherwise as empty or absent as
 * that is. Nothing more is read for it.
 */
export function foundFirmsForVizzy(raiseFind: string | undefined): string | undefined {
  return raiseFind === "1" && !isFoundFirmsEnabled() ? "" : raiseFind;
}
