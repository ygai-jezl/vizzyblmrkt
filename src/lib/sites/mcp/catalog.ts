import { LOVABLE_PRODUCTS_TOOLS, PRODUCTS_TOOLS } from "./connect";
import { HOSTING_TOOLS } from "./hosting";
import { SITES_WRITE_TOOLS } from "./pageKit";
import { SITES_READ_TOOLS } from "./reads";
import type { SitesTool } from "./tools";

/**
 * Every Sites tool the server offers, in the order tools/list gives them. The reads come from
 * reads.ts and the writes from pageKit.ts; the developer page and the plugin's skills are checked
 * against this list.
 */
export const SITES_TOOLS: readonly SitesTool[] = [...SITES_READ_TOOLS, ...SITES_WRITE_TOOLS];

/** The Products tools, from connect.ts: Base44's for a key made for its AI (Work task 34), Lovable's for one made for Lovable's (Work task 85), each only with Products ticked. */
export { LOVABLE_PRODUCTS_TOOLS, PRODUCTS_TOOLS };

/** The hosting tools (Work task 28), from hosting.ts: only for a brand this copy lets host. */
export { HOSTING_TOOLS };

/** What the Sites server offers: the Sites tools, then the hosting and the Products tools when this copy has them. */
export const SERVER_TOOLS: readonly SitesTool[] = [...SITES_TOOLS, ...HOSTING_TOOLS, ...PRODUCTS_TOOLS, ...LOVABLE_PRODUCTS_TOOLS];
