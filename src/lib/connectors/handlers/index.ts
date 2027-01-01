import { accountCheck, metrics } from "./chartmogul";
import { collectDays as cloudflareCollect, zoneDaily, zoneProbe, zones } from "./cloudflare";
import { collectDays as googleAnalyticsCollect, properties, propertyCheck, runReport } from "./googleAnalytics";
import { siteActions } from "./googleAnalyticsActions";
import { aboutCheck } from "./googleDrive";
import { collectDays as searchConsoleCollect, searchAnalytics, siteCheck, sites } from "./searchConsole";
import { mcpFind } from "../mcp/find";
import { mcpAccounts, mcpCollect, mcpLive, mcpLiveMany, mcpVerify } from "../mcp/hooks";
import { MCP_HOOKS } from "../manifest";
import type { AccountsHook, CollectHook, FindHook, LiveHook, LiveManyHook, VerifyHook } from "./types";

/**
 * Connector code by hook id: the only code a connector adds beside its manifest. A manifest names
 * these ids; src/lib/connectors/handlers/handlers.test.ts checks every id it names is here. An MCP
 * connector adds none: it names the one MCP engine's hooks (ADR-0019).
 */
export const VERIFY_HOOKS: Readonly<Record<string, VerifyHook>> = {
  "cloudflare.zoneProbe": zoneProbe,
  "searchConsole.siteCheck": siteCheck,
  "googleAnalytics.propertyCheck": propertyCheck,
  "googleDrive.aboutCheck": aboutCheck,
  "chartmogul.accountCheck": accountCheck,
  [MCP_HOOKS.verify]: mcpVerify,
};

export const LIVE_HOOKS: Readonly<Record<string, LiveHook>> = {
  "cloudflare.zoneDaily": zoneDaily,
  "searchConsole.searchAnalytics": searchAnalytics,
  // What people do on the site has reports of its own.
  "googleAnalytics.runReport": (input, deps) => (input.query.stream === "site_actions" ? siteActions : runReport)(input, deps),
  "chartmogul.metrics": metrics,
  [MCP_HOOKS.live]: mcpLive,
};

/** Live hooks that read several streams of one connection over one connection to the provider (one MCP session). */
export const LIVE_MANY_HOOKS: Readonly<Record<string, LiveManyHook>> = {
  [MCP_HOOKS.live]: mcpLiveMany,
};

/** What a signed in connection, or a pasted token before it is saved, can see, for the picker. */
export const ACCOUNT_HOOKS: Readonly<Record<string, AccountsHook>> = {
  "cloudflare.zones": zones,
  "searchConsole.sites": sites,
  "googleAnalytics.properties": properties,
  [MCP_HOOKS.accounts]: mcpAccounts,
};

/** Asks a connector that finds investors for firms (ADR-0051): the one MCP engine runs every one of them. */
export const FIND_HOOKS: Readonly<Record<string, FindHook>> = {
  [MCP_HOOKS.find]: mcpFind,
};

/** Each connector's daily collect (Connectors 2, ADR-0012): the days it keeps, read as a system job. */
export const COLLECT_HOOKS: Readonly<Record<string, CollectHook>> = {
  "cloudflare.collectDays": cloudflareCollect,
  "searchConsole.collectDays": searchConsoleCollect,
  "googleAnalytics.collectDays": googleAnalyticsCollect,
  [MCP_HOOKS.collect]: mcpCollect,
};
