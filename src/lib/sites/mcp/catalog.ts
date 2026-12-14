import { SITES_WRITE_TOOLS } from "./pageKit";
import { SITES_READ_TOOLS } from "./reads";
import type { SitesTool } from "./tools";

/**
 * Every Sites tool the server offers, in the order tools/list gives them. The reads come from
 * reads.ts and the writes from pageKit.ts; the developer page and the plugin's skills are checked
 * against this list.
 */
export const SITES_TOOLS: readonly SitesTool[] = [...SITES_READ_TOOLS, ...SITES_WRITE_TOOLS];
