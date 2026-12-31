import { isSitesMcpEnabled } from "@/lib/sites/flags";
import { isMcpSignInEnabled } from "@/lib/work/flags";
import { isApiV2Enabled } from "./v2/flags";

/**
 * Built with Base44 (Work task 34, BASE44_CONNECT_ENABLED): the "How is your app built?" choice in
 * Connect a product, the prompt for Base44's AI, the guide at /developers/base44 and the Base44 card
 * on Home. A Base44 app sends its sign-ups through API v2, so it needs API_V2_ENABLED too. Off: Connect
 * a product, Home and the developer docs are as before.
 */
export function isBase44ConnectEnabled(): boolean {
  return process.env.BASE44_CONNECT_ENABLED === "true" && isApiV2Enabled();
}

/**
 * Built with Lovable (Work task 85, LOVABLE_CONNECT_ENABLED): the same for apps built in Lovable, with
 * the guide at /developers/lovable and the help page Grow your Lovable app. Its apps send through API
 * v2 too. Off: a product can't be marked as built with Lovable, and one already marked is an ordinary
 * product.
 */
export function isLovableConnectEnabled(): boolean {
  return process.env.LOVABLE_CONNECT_ENABLED === "true" && isApiV2Enabled();
}

/**
 * Built with n8n (Work task 85, N8N_CONNECT_ENABLED): the same for a product whose back end is an n8n
 * workflow: nodes to paste into it, the guide at /developers/n8n and the help page Connect your n8n
 * product. Its nodes call API v2 too. Off: as Built with Lovable.
 */
export function isN8nConnectEnabled(): boolean {
  return process.env.N8N_CONNECT_ENABLED === "true" && isApiV2Enabled();
}

/**
 * YouGrow inside Base44's AI (Work task 34, BASE44_MCP_ENABLED): a Work key made for Base44, which
 * opens Sites and Products; the Base44 page kit; get_connect_kit, check_connection and
 * propose_catalog on the Sites server; and the second way in Connect your Base44 app. Needs Built
 * with Base44 (the connections these tools read) and the Sites server (where the tools live). Off: no
 * Base44 key can be made, no Products tool is listed and Connect your Base44 app is as before.
 */
export function isBase44McpEnabled(): boolean {
  return process.env.BASE44_MCP_ENABLED === "true" && isBase44ConnectEnabled() && isSitesMcpEnabled();
}

/**
 * YouGrow inside Lovable's AI (Work task 85, LOVABLE_MCP_ENABLED): Lovable signs in to YouGrow, with no
 * key, and its Allow page has a tick for the products a brand built in Lovable. Ticked, the Sites server
 * has get_connect_kit, check_connection and propose_catalog for them. Needs Built with Lovable (the
 * connections these tools read), the Sites server (where they live) and apps signing in (how Lovable
 * connects). Off: a sign in that goes back to Lovable is refused (isForBuilderOff in src/lib/oauth/authorize.ts),
 * and a connection that had Products no longer opens it.
 */
export function isLovableMcpEnabled(): boolean {
  return process.env.LOVABLE_MCP_ENABLED === "true" && isLovableConnectEnabled() && isSitesMcpEnabled() && isMcpSignInEnabled();
}
