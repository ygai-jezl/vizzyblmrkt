import type { TenantContext } from "@/lib/tenant/types";
import { isListsInChatEnabled } from "@/lib/raise/brief/flags";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { hasInvestorBoard, investorTools } from "./find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "./flags";

/**
 * What Vizzy's chat envelope says about finding investors, for an admin of a brand with an investor
 * board: `raiseFind` "1" once a tool that finds investors is connected, `raiseFirms` "1" while naming
 * the firms that still need a person is on (RAISE_FOUND_FIRMS_ENABLED), and `raiseLists` "1" while
 * Vizzy reads which of the brand's own investors fit (RAISE_BRIEF_ENABLED). Those two need no tool:
 * firms already added wait on the board after theirs is disconnected, and a pasted list never had one.
 * Each is "" otherwise, so a chat that had it loses it, and none is said while Vizzy can't work on
 * decks. Nothing is read for a member or with the switches off.
 */
export async function findForVizzy(ctx: TenantContext): Promise<{ raiseFind?: string; raiseFirms?: string; raiseLists?: string }> {
  if (!isVizzyRaiseEnabled()) return {};
  const none = { raiseFind: "", raiseFirms: "", raiseLists: "" };
  const [search, firms, lists] = [isFindInvestorsEnabled(), isFoundFirmsEnabled(), isListsInChatEnabled()];
  if (!(search || lists) || ctx.role !== "admin") return none;
  try {
    const tool = search && (await investorTools(ctx)).length > 0;
    if (!(tool || firms || lists) || !(await hasInvestorBoard(ctx))) return none;
    return { raiseFind: tool ? "1" : "", raiseFirms: firms ? "1" : "", raiseLists: lists ? "1" : "" };
  } catch {
    return none;
  }
}
