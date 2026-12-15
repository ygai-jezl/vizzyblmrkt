import { isCloudflareConnectorEnabled, isConnectorMonthsEnabled, isGa4ConnectorEnabled, isGa4SignInEnabled, isGoogleDriveConnectorEnabled, isMcpConnectorsEnabled, isSearchConsoleConnectorEnabled, isStripeConnectorEnabled, isVizzyblConnectorEnabled } from "./flags";
import { isGoogleSignInConfigured } from "./google";
import { isShareAccessConfigured } from "./shareAccess";
import { allConnectors, knownConnector } from "./catalog";
import { offeredAs, type ConnectMethod, type ConnectMethodName, type ConnectorManifest, type Offered, type ProducedStream } from "./manifest";
import { isRaiseSlidesExportEnabled } from "@/lib/raise/docs/flags";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { MANIFESTS as WRITTEN } from "./manifests";

export { allConnectors, knownConnector };

/**
 * The connectors this copy knows, and which of them it offers right now. Business logic never
 * names a vendor: it asks here.
 *
 * - Every manifest is parsed when this module loads, so a bad one fails at once.
 * - A connector is offered only while its own switch is on (each needs CONNECTORS_ENABLED) and
 *   at least one of its sign-in methods is ready on this copy: Sign in with Google needs the
 *   connectors' Google client (CONNECTOR_GOOGLE_CLIENT_ID and its secret) and an address to return
 *   to (CONNECTORS_OAUTH_ORIGIN, which a production server must have), and share access needs the
 *   identities project (CONNECTORS_IDENTITIES_PROJECT), so a copy without one hides it. A sign in
 *   whose manifest names a switch of its own (GA4's, until Google reviews its sensitive scope)
 *   also needs that switch on. An MCP server (ADR-0019) needs CONNECTOR_MCP_ENABLED.
 * - A sign-in method is offered only once its piece builds it: token_fields (Connectors 1a),
 *   oauth_pkce (1b), share_access (1c) and mcp (ADR-0019). A manifest listing an unbuilt method is
 *   refused.
 * - A stream marked personal is refused until the data processing agreement covers connected
 *   data (the DPA line).
 * - A stream read by month is offered only while CONNECTOR_MONTHS_ENABLED is on: off, an offered
 *   connector lists, reads and verifies without it, exactly as before.
 */

/** Every manifest in the repo, as written. */
export const MANIFESTS: readonly unknown[] = WRITTEN;

/** The sign-in methods built so far. */
export const BUILT_METHODS: readonly ConnectMethodName[] = ["token_fields", "oauth_pkce", "share_access", "mcp"];

/** False until the data processing agreement covers personal data from a connector. */
export const PERSONAL_STREAMS_ALLOWED = false;

/** Each manifest's switch, read through src/lib/connectors/flags.ts. */
export const CONNECTOR_SWITCHES: Readonly<Record<string, () => boolean>> = {
  CONNECTOR_CLOUDFLARE_ENABLED: isCloudflareConnectorEnabled,
  CONNECTOR_SEARCH_CONSOLE_ENABLED: isSearchConsoleConnectorEnabled,
  CONNECTOR_GA4_ENABLED: isGa4ConnectorEnabled,
  CONNECTOR_VIZZYBL_ENABLED: isVizzyblConnectorEnabled,
  CONNECTOR_STRIPE_ENABLED: isStripeConnectorEnabled,
  CONNECTOR_GOOGLE_DRIVE_ENABLED: isGoogleDriveConnectorEnabled,
};

/** The switches a sign-in method may name for itself, read through src/lib/connectors/flags.ts. */
export const METHOD_SWITCHES: Readonly<Record<string, () => boolean>> = {
  CONNECTOR_GA4_SIGNIN_ENABLED: isGa4SignInEnabled,
};

/** Whether a sign-in method's own switch, when its manifest names one, is on. Unknown is off. */
export function methodSwitchOn(c: ConnectMethod): boolean {
  if (c.method !== "oauth_pkce" || !c.switch) return true;
  return METHOD_SWITCHES[c.switch]?.() ?? false;
}

/**
 * Whether this copy has what a sign-in method needs: Sign in with Google needs its client and,
 * in production, CONNECTORS_OAUTH_ORIGIN, plus its own switch when it names one; share access
 * the identities project; an MCP server the MCP switch.
 */
function methodReady(c: ConnectMethod, built: readonly ConnectMethodName[]): boolean {
  if (!built.includes(c.method)) return false;
  if (c.method === "oauth_pkce") return c.client === "google" && methodSwitchOn(c) && isGoogleSignInConfigured();
  if (c.method === "share_access") return isShareAccessConfigured();
  if (c.method === "mcp") return isMcpConnectorsEnabled();
  return true;
}

/** The sign-in methods a connector can use on this copy right now, in the manifest's order. */
export function readyMethods(m: ConnectorManifest, built: readonly ConnectMethodName[] = BUILT_METHODS): ConnectMethodName[] {
  return m.connect.filter((c) => methodReady(c, built)).map((c) => c.method);
}

/** Why a parsed manifest can't be offered, or [] when it can. `built` is for tests. */
export function refusals(m: ConnectorManifest, built: readonly ConnectMethodName[] = BUILT_METHODS): string[] {
  const out: string[] = [];
  for (const c of m.connect) if (!built.includes(c.method)) out.push(`${m.id}: the ${c.method} sign-in is not built yet`);
  if (!PERSONAL_STREAMS_ALLOWED) for (const p of m.produces) if (p.personal) out.push(`${m.id}: ${p.stream} is personal, which waits for the data processing agreement`);
  if (!CONNECTOR_SWITCHES[m.switch]) out.push(`${m.id}: no switch reads ${m.switch}`);
  for (const c of m.connect) if (c.method === "oauth_pkce" && c.switch && !METHOD_SWITCHES[c.switch]) out.push(`${m.id}: no switch reads ${c.switch}`);
  return out;
}

const CATALOG = allConnectors();

/** Whether a stream is offered on this copy now: one read by month needs CONNECTOR_MONTHS_ENABLED. */
export function streamOffered(p: Pick<ProducedStream, "liveBy">): boolean {
  return !p.liveBy.includes("month") || isConnectorMonthsEnabled();
}

/** A manifest with only the streams offered now: the same manifest when every one is. */
export function withOfferedStreams(m: ConnectorManifest): ConnectorManifest {
  return m.produces.every(streamOffered) ? m : { ...m, produces: m.produces.filter(streamOffered) };
}

/**
 * Which features that use a connector this copy offers now, by their switches: saving needs
 * RAISE_SLIDES_EXPORT_ENABLED (Save to Google Slides), Knowledge KNOWLEDGE_GOOGLE_DRIVE_ENABLED
 * (Google Drive files in Knowledge). Each switch is read here only.
 */
export function offeredNow(): Offered {
  return { saving: isRaiseSlidesExportEnabled(), knowledge: isKnowledgeDriveEnabled() };
}

/**
 * A manifest with only the uses, lines and words offered now (offeredAs): files.save, with its write
 * line and its words, only while saving is on; Knowledge's read line and Disconnect words only while
 * Knowledge is. The same manifest for one that has neither.
 */
export const withOfferedUses = (m: ConnectorManifest): ConnectorManifest => offeredAs(m, offeredNow());

/** The connectors offered now: switch on, every method built, one ready, no personal stream; each with its streams and uses offered now. */
export function listConnectors(): ConnectorManifest[] {
  return CATALOG.filter((m) => refusals(m).length === 0 && CONNECTOR_SWITCHES[m.switch]!() && readyMethods(m).length > 0)
    .map(withOfferedStreams)
    .map(withOfferedUses);
}

/** An offered connector by id, or null when it is unknown, switched off or refused. */
export function getConnector(id: string): ConnectorManifest | null {
  return listConnectors().find((m) => m.id === id) ?? null;
}
