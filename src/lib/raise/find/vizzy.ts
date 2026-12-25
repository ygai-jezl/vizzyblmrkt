import type { TenantContext } from "@/lib/tenant/types";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { hasInvestorBoard, investorTools } from "./find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "./flags";

/**
 * What Vizzy's chat envelope says about finding investors, for an admin of a brand with an investor
 * board: `raiseFind` "1" once a tool that finds investors is connected, and `raiseFirms` "1" while
 * naming the firms that still need a person is on (RAISE_FOUND_FIRMS_ENABLED). That one needs no tool:
 * firms already added wait on the board after theirs is disconnected. Each is "" otherwise, so a chat
 * that had it loses it, and neither is said while Vizzy can't work on decks. Nothing is read for a
 * member or with the switches off.
 */
export async function findForVizzy(ctx: TenantContext): Promise<{ raiseFind?: string; raiseFirms?: string }> {
  if (!isVizzyRaiseEnabled()) return {};
  const none = { raiseFind: "", raiseFirms: "" };
  if (!isFindInvestorsEnabled() || ctx.role !== "admin") return none;
  const firms = isFoundFirmsEnabled();
  try {
    const tool = (await investorTools(ctx)).length > 0;
    if (!(tool || firms) || !(await hasInvestorBoard(ctx))) return none;
    return { raiseFind: tool ? "1" : "", raiseFirms: firms ? "1" : "" };
  } catch {
    return none;
  }
}
