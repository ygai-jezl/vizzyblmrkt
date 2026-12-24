import type { TenantContext } from "@/lib/tenant/types";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { hasInvestorBoard, investorTools } from "./find";
import { isFindInvestorsEnabled } from "./flags";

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
