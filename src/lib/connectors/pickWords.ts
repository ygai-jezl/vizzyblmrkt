import type { ConnectorManifestInput } from "./manifest";

/**
 * The words for what a connection's picker picks, shared by the Connections screens and the
 * breadcrumbs. Pure, with no imports beyond types, so the sidebar can read it without the
 * connectors' words or schemas.
 */

/** "a company", "an account", "a property". */
export const withArticle = (noun: string) => `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;

/** "Choose a company" for a sign in to an MCP server that picks one (ADR-0046), else Google's "Choose a property". */
export const chooseWords = (noun?: string | null) => `Choose ${withArticle(noun ?? "property")}`;

/**
 * What a manifest's picker picks, as written (not parsed): for a sign in to an MCP server that picks
 * one of several accounts, the manifest's noun, else "account"; null for every other connector. The
 * same answer as mcpAccountNoun in ./manifest.ts gives for the parsed manifest.
 */
export function pickNounOf(m: Pick<ConnectorManifestInput, "connect"> | undefined): string | null {
  for (const c of m?.connect ?? []) {
    if (c.method === "mcp" && c.auth.kind === "oauth" && c.auth.accounts) return c.auth.accounts.noun ?? "account";
  }
  return null;
}
