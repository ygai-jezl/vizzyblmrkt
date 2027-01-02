import { isVizzyCompanyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isGoogleDriveConnectorEnabled } from "@/lib/connectors/flags";
import { isPasteEnabled, isPasteKeepAllActive } from "@/lib/crm/paste/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { isRaisePipelineEnabled } from "../pipeline/flags";

/**
 * What you're raising, and the investors on your own lists that fit it (RAISE_BRIEF_ENABLED). Needs
 * the investor board (RAISE_PIPELINE_ENABLED), Paste a list (RAISE_PASTE_ENABLED) with every column
 * kept (PASTE_KEEP_ALL_ENABLED with fields on), whose fields it reads, and People on screen. It needs
 * no connected tool: a tool that finds investors is one of its ways to add more, where that is on.
 * Off: the board is as it was and the routes don't exist (404). A saved answer, and the mark on firms
 * pasted as investors, stay unshown.
 */
export function isRaiseBriefEnabled(): boolean {
  return process.env.RAISE_BRIEF_ENABLED === "true" && isRaisePipelineEnabled() && isPasteEnabled() && isPasteKeepAllActive() && isNavV2Phase3Enabled();
}

/**
 * Pick a Google Sheet, one of Find investors' ways to add more: with Google Drive and Slides on here
 * (CONNECTOR_GOOGLE_DRIVE_ENABLED), for an admin who signed in to it. No switch of its own.
 */
export function isPickSheetEnabled(): boolean {
  return isRaiseBriefEnabled() && isGoogleDriveConnectorEnabled();
}

/**
 * Asking Vizzy which of the brand's own investors fit (find_investors with `on_your_lists`): with Vizzy
 * working on raises (VIZZY_RAISE_ENABLED) and reading Companies fields (VIZZY_COMPANY_FIELDS_ENABLED),
 * as that is where a list's words are. No switch of its own, and no tool has to be connected.
 */
export function isListsInChatEnabled(): boolean {
  return isRaiseBriefEnabled() && isVizzyRaiseEnabled() && isVizzyCompanyFieldsEnabled();
}
