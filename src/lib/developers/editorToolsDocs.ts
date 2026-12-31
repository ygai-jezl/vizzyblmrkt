import { UNPACK_PROBLEMS } from "@/lib/sites/built/unpack";
import { builtLine, UNPACK_WORDS, UPLOAD_WORDS } from "@/lib/sites/built/words";
import { LOVABLE_PRODUCTS_WORDS, PRODUCTS_WORDS, SHARED_DAILY_CAP, SITES_CALL_WORDS, SITES_READ_WORDS, SITES_WRITE_WORDS, type ProductsWords } from "@/lib/sites/mcp/words";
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
 * What a Products tool answers when it refuses, past the ones every tool can answer: the same for each app
 * builder's AI, in that builder's words. editorToolsDocs.test.ts checks each against src/lib/sites/mcp/connect.ts.
 */
const productsToolErrors = (noApp: "no_base44_app" | "no_lovable_app", W: ProductsWords): readonly SitesErrorRow[] => [
  { code: "no_products", status: 403, message: W.noProducts },
  { code: noApp, status: 404, message: W.noApp },
  { code: "app_missing", status: 404, message: `${W.appMissing} …` },
  { code: "which_app", status: 409, message: `${W.whichApp} …` },
  { code: "which_app", status: 409, message: `${W.sameName} …` },
  { code: "admin_only", status: 403, message: W.adminPropose, tool: "propose_catalog" },
  ...(W.readOnly ? [{ code: "read_only", status: 403, message: W.readOnly, tool: "propose_catalog" } as const, { code: "plan_read_only", status: 403, message: W.readOnly, tool: "propose_catalog" } as const] : []),
  { code: "nothing_proposed", status: 400, message: W.nothingProposed, tool: "propose_catalog" },
  { code: "duplicate_id", status: 400, message: W.duplicateId, tool: "propose_catalog" },
  { code: "analysis_in_progress", status: 409, message: W.learning, tool: "propose_catalog" },
  { code: "code_map_waiting", status: 409, message: W.codeMapWaiting, tool: "propose_catalog" },
  { code: "proposals_daily_cap", status: 429, message: W.dailyCap, tool: "propose_catalog" },
];

/** To Base44's AI (Work task 34, BASE44_MCP_ENABLED). */
export const PRODUCTS_TOOL_ERRORS = productsToolErrors("no_base44_app", PRODUCTS_WORDS);
/** To Lovable's AI (Work task 85, LOVABLE_MCP_ENABLED). */
export const LOVABLE_PRODUCTS_TOOL_ERRORS = productsToolErrors("no_lovable_app", LOVABLE_PRODUCTS_WORDS);
/** To Base44's AI with Lovable's on too: they share the day's limit, so its message names neither. */
export const BOTH_PRODUCTS_TOOL_ERRORS = productsToolErrors("no_base44_app", { ...PRODUCTS_WORDS, dailyCap: SHARED_DAILY_CAP });
/** The ones Lovable's AI reads in other words, beside those. */
export const LOVABLE_OWN_TOOL_ERRORS = LOVABLE_PRODUCTS_TOOL_ERRORS.filter((e) => !BOTH_PRODUCTS_TOOL_ERRORS.some((b) => b.code === e.code && b.message === e.message));

/** What the hosting tools answer when they refuse (Work task 28, SITES_HOSTING_ENABLED), past the ones every tool can answer. */
export const HOSTING_TOOL_ERRORS: readonly SitesErrorRow[] = [
  { code: "not_allowed", status: 403, message: UPLOAD_WORDS.notAllowed },
  { code: "no_storage", status: 503, message: UPLOAD_WORDS.noStorage, tool: "save_page_draft" },
  { code: "no_pass", status: 503, message: UPLOAD_WORDS.noPass, tool: "save_page_draft" },
];

/**
 * What the upload (PUT /api/sites/draft) answers when it takes no page: the pass and the brand, then
 * how it arrived, then what is in the zip, whose status is always 422.
 */
export const UPLOAD_ERRORS: readonly SitesErrorRow[] = [
  { code: "sites_hosting_off", status: 404, message: UPLOAD_WORDS.off },
  { code: "pass_missing", status: 401, message: UPLOAD_WORDS.passMissing },
  { code: "pass_invalid", status: 401, message: UPLOAD_WORDS.passInvalid },
  { code: "pass_over", status: 401, message: UPLOAD_WORDS.passOver },
  { code: "key_stopped", status: 401, message: UPLOAD_WORDS.keyStopped },
  { code: "not_allowed", status: 403, message: UPLOAD_WORDS.notAllowed },
  { code: "read_only", status: 403, message: UPLOAD_WORDS.readOnly },
  { code: "idea_missing", status: 404, message: UPLOAD_WORDS.ideaMissing },
  { code: "no_storage", status: 503, message: UPLOAD_WORDS.noStorage },
  { code: "too_many", status: 429, message: UPLOAD_WORDS.tooMany },
  { code: "busy", status: 503, message: UPLOAD_WORDS.busy },
  { code: "too_big", status: 413, message: UPLOAD_WORDS.tooBig },
  { code: "too_slow", status: 408, message: UPLOAD_WORDS.tooSlow },
  { code: "cut_short", status: 400, message: UPLOAD_WORDS.cutShort },
  ...UNPACK_PROBLEMS.map((code) => ({ code, status: 422, message: builtLine(UNPACK_WORDS[code], { name: "A file" }) })),
  { code: "unavailable", status: 503, message: UPLOAD_WORDS.unavailable },
];
