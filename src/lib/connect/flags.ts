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
