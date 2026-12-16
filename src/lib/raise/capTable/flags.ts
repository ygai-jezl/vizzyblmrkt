import { isCartaConnectorEnabled } from "@/lib/connectors/flags";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { isRaiseRoomEnabled } from "@/lib/raise/room/flags";

/**
 * The cap table in the Raise kit (RAISE_CAP_TABLE_ENABLED): a brand's connected cap table totals
 * (equity.cap_table, read through readByUse, ADR-0019), read live and never kept, show under the
 * data room's Cap table, Option pool and Earlier rounds items for the team, and are offered to
 * application answers that ask about rounds, money raised or valuation. Never on a deck, an
 * investor update, Ask the room or anything an investor sees. Needs the Raise kit and the cap table
 * connector (CONNECTOR_CARTA_ENABLED, which itself needs CONNECTOR_MCP_OAUTH_ENABLED to connect).
 * Server only.
 *
 * Off, nothing reads the cap table for the Raise kit, and the Room and applications are as before.
 */
export function isRaiseCapTableEnabled(): boolean {
  return isRaiseKitEnabled() && isCartaConnectorEnabled() && process.env.RAISE_CAP_TABLE_ENABLED === "true";
}

/** The cap table lines under the data room's items: with the data room on too (RAISE_ROOM_ENABLED). */
export function isRoomCapTableEnabled(): boolean {
  return isRaiseCapTableEnabled() && isRaiseRoomEnabled();
}

/** The cap table figures offered to application answers: with application drafts on too (RAISE_APPLICATIONS_ENABLED). */
export function isApplicationsCapTableEnabled(): boolean {
  return isRaiseCapTableEnabled() && isRaiseApplicationsEnabled();
}
