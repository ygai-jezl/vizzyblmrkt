import { isConnectorInvestorsEnabled } from "@/lib/connectors/flags";
import { isPasteEnabled, isPasteKeepAllActive } from "@/lib/crm/paste/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isRaisePipelineEnabled } from "../pipeline/flags";
import { isRaiseReasonsEnabled } from "../said/flags";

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

/**
 * A person at each firm you found (RAISE_FOUND_FIRMS_ENABLED, ADR-0051): the board names the firms an
 * admin added from a tool's search that have nobody on it yet, and adds a person at each. Needs
 * finding investors, people known by a LinkedIn page alone (PASTE_KEEP_ALL_ENABLED with fields on)
 * and the Intro panel it leads to (RAISE_REASONS_ENABLED). Off: no line, no list, the search's last
 * screen as before, and its route doesn't exist (404). People already added stay as they are.
 */
export function isFoundFirmsEnabled(): boolean {
  return process.env.RAISE_FOUND_FIRMS_ENABLED === "true" && isFindInvestorsEnabled() && isPasteKeepAllActive() && isRaiseReasonsEnabled();
}
