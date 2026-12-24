import { isConnectorInvestorsEnabled } from "@/lib/connectors/flags";
import { isPasteEnabled } from "@/lib/crm/paste/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isRaisePipelineEnabled } from "../pipeline/flags";

/**
 * Find investors on the investor board: on while everything it stands on is, so it has no switch of
 * its own: finding investors through a connected tool (CONNECTOR_INVESTORS_ENABLED), the board it is
 * on (RAISE_PIPELINE_ENABLED) and Paste a list, whose card it fills (RAISE_PASTE_ENABLED), with
 * People on screen. Each tool has its own switch too. Off: no suggestion, no button, and its routes
 * don't exist (404).
 */
export function isFindInvestorsEnabled(): boolean {
  return isConnectorInvestorsEnabled() && isRaisePipelineEnabled() && isPasteEnabled() && isNavV2Phase3Enabled();
}
