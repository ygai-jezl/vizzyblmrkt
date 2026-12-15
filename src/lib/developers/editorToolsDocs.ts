import { PRODUCTS_WORDS, SITES_CALL_WORDS, SITES_READ_WORDS, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { panelWords, YOUR_PAGES_ERRORS } from "@/lib/sites/words";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";

/**
 * What /developers/editor-tools (website builder slice 4, SITES_MCP_ENABLED) says about the Sites
 * server's errors, in the words the code answers with. editorToolsDocs.test.ts checks each row
 * against the gate (src/lib/work/keys/http.ts), the server and the tools.
 */

/** One error the Sites server can answer: its code, its HTTP status, and its message. */
export interface SitesErrorRow {
  code: string;
  status: number;
  message: string;
  /** The tool that answers it, when only one does. */
  tool?: string;
}

const call = (code: keyof typeof KEY_CALL_MESSAGES, status: number): SitesErrorRow => ({ code, status, message: KEY_CALL_MESSAGES[code] });
const key = (code: keyof typeof WORK_KEY_MESSAGES, status: number): SitesErrorRow => ({ code, status, message: WORK_KEY_MESSAGES[code] });

/**
 * The gate's answers, in the order it checks: the switch, the origin, the body, the key, the limits,
 * the brand. A sound key without Sites isn't here: it gets a quiet answer with no tools
 * (closedDoorMcp in src/lib/work/keys/http.ts), which the page explains under The key.
 */
export const SITES_GATE_ERRORS: readonly SitesErrorRow[] = [
  call("sites_off", 404),
  call("bad_origin", 403),
  call("too_big", 413),
  key("key_invalid", 401),
  key("key_expired", 401),
  key("key_revoked", 401),
  key("account_disabled", 401),
  key("not_on_team", 403),
  call("rate_limited", 429),
  call("organisation_limited", 429),
  call("no_organisation", 409),
  key("brand_unavailable", 403),
  call("unavailable", 503),
];

const pages = (code: keyof typeof YOUR_PAGES_ERRORS, status: number): SitesErrorRow => ({ code, status, message: panelWords(YOUR_PAGES_ERRORS[code], { one: "idea" }), tool: "connect_page" });

/** What a tool answers when it refuses, as an isError result with this status in its structured content. */
export const SITES_TOOL_ERRORS: readonly SitesErrorRow[] = [
  { code: "invalid_input", status: 400, message: SITES_CALL_WORDS.invalidInput },
  { code: "not_found", status: 404, message: SITES_READ_WORDS.ideaMissing },
  call("read_only", 403),
  call("plan_read_only", 403),
  { code: "admin_only", status: 403, message: SITES_WRITE_WORDS.adminKey, tool: "get_page_kit" },
  { code: "admin_only", status: 403, message: SITES_WRITE_WORDS.adminConnect, tool: "connect_page" },
  { code: "components_off", status: 409, message: SITES_WRITE_WORDS.componentsOff, tool: "get_page_kit" },
  { code: "page_keys_off", status: 409, message: SITES_WRITE_WORDS.pageKeysOff, tool: "get_page_kit" },
  { code: "base44_off", status: 409, message: SITES_WRITE_WORDS.base44Off, tool: "get_page_kit" },
  { code: "unavailable", status: 503, message: SITES_CALL_WORDS.keyFailed, tool: "get_page_kit" },
  { code: "pages_off", status: 409, message: SITES_WRITE_WORDS.pagesOff, tool: "connect_page" },
  pages("invalid_address", 400),
  pages("https_only", 400),
  pages("too_many_checks", 429),
  pages("too_many_pages", 409),
  { code: "internal", status: 500, message: SITES_CALL_WORDS.failed },
];

/**
 * What a Products tool answers when it refuses (Work task 34, BASE44_MCP_ENABLED), past the ones
 * every tool can answer. editorToolsDocs.test.ts checks each against src/lib/sites/mcp/connect.ts.
 */
export const PRODUCTS_TOOL_ERRORS: readonly SitesErrorRow[] = [
  { code: "no_products", status: 403, message: PRODUCTS_WORDS.noProducts },
  { code: "no_base44_app", status: 404, message: PRODUCTS_WORDS.noApp },
  { code: "app_missing", status: 404, message: `${PRODUCTS_WORDS.appMissing} …` },
  { code: "which_app", status: 409, message: `${PRODUCTS_WORDS.whichApp} …` },
  { code: "which_app", status: 409, message: `${PRODUCTS_WORDS.sameName} …` },
  { code: "admin_only", status: 403, message: PRODUCTS_WORDS.adminPropose, tool: "propose_catalog" },
  { code: "nothing_proposed", status: 400, message: PRODUCTS_WORDS.nothingProposed, tool: "propose_catalog" },
  { code: "duplicate_id", status: 400, message: PRODUCTS_WORDS.duplicateId, tool: "propose_catalog" },
  { code: "analysis_in_progress", status: 409, message: PRODUCTS_WORDS.learning, tool: "propose_catalog" },
  { code: "code_map_waiting", status: 409, message: PRODUCTS_WORDS.codeMapWaiting, tool: "propose_catalog" },
  { code: "proposals_daily_cap", status: 429, message: PRODUCTS_WORDS.dailyCap, tool: "propose_catalog" },
];
