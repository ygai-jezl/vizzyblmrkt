import { isPasteEnabled, isPasteKeepAllActive } from "@/lib/crm/paste/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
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
