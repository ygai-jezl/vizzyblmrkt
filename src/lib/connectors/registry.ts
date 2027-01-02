import {
  isChartMogulConnectorEnabled,
  isCloudflareConnectorEnabled,
  isConnectorInvestorsEnabled,
  isConnectorMonthsEnabled,
  isConnectorPersonalDataEnabled,
  isFundMomentumConnectorEnabled,
  isGa4ActionsEnabled,
  isGa4ConnectorEnabled,
  isGa4SignInEnabled,
  isGoogleDriveConnectorEnabled,
  isMcpConnectorsEnabled,
  isMcpOAuthEnabled,
  isPapermarkConnectorEnabled,
  isCartaConnectorEnabled,
  isSearchConsoleConnectorEnabled,
  isStripeConnectorEnabled,
  isVizzyblConnectorEnabled,
} from "./flags";
import { isGoogleSignInConfigured, isSignInOriginAvailable } from "./google";
import { isShareAccessConfigured } from "./shareAccess";
import { allConnectors, knownConnector } from "./catalog";
import { offeredAs, type ConnectMethod, type ConnectMethodName, type ConnectorManifest, type Offered, type ProducedStream } from "./manifest";
import { isRaiseSlidesExportEnabled } from "@/lib/raise/docs/flags";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { isPickSheetEnabled } from "@/lib/raise/brief/flags";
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
 * - A stream marked personal, and the shares line that says so, is offered only while
 *   CONNECTOR_PERSONAL_DATA_ENABLED is on: a deployment turns it on once its own privacy notice and
 *   data processing agreement name the data. Off, the connector still connects and gives its other
 *   streams.
 * - A stream read by month is offered only while CONNECTOR_MONTHS_ENABLED is on: off, an offered
 *   connector lists, reads and verifies without it, exactly as before.
 * - A stream whose manifest names a switch of its own (GA4's actions, ADR-0064), and the shares line
 *   about it, is offered only while that switch is on.
 * - A stream of firms (finding investors) is offered only while CONNECTOR_INVESTORS_ENABLED is on. A
 *   connector left with no stream to offer isn't offered at all, so one that only finds investors
 *   needs both that switch and its own.
 */

/** Every manifest in the repo, as written. */
export const MANIFESTS: readonly unknown[] = WRITTEN;

/** The sign-in methods built so far. */
export const BUILT_METHODS: readonly ConnectMethodName[] = ["token_fields", "oauth_pkce", "share_access", "mcp"];

/** Each manifest's switch, read through src/lib/connectors/flags.ts. */
export const CONNECTOR_SWITCHES: Readonly<Record<string, () => boolean>> = {
  CONNECTOR_CLOUDFLARE_ENABLED: isCloudflareConnectorEnabled,
  CONNECTOR_SEARCH_CONSOLE_ENABLED: isSearchConsoleConnectorEnabled,
  CONNECTOR_GA4_ENABLED: isGa4ConnectorEnabled,
  CONNECTOR_VIZZYBL_ENABLED: isVizzyblConnectorEnabled,
  CONNECTOR_STRIPE_ENABLED: isStripeConnectorEnabled,
  CONNECTOR_CHARTMOGUL_ENABLED: isChartMogulConnectorEnabled,
  CONNECTOR_GOOGLE_DRIVE_ENABLED: isGoogleDriveConnectorEnabled,
  CONNECTOR_PAPERMARK_ENABLED: isPapermarkConnectorEnabled,
  CONNECTOR_CARTA_ENABLED: isCartaConnectorEnabled,
  CONNECTOR_FUND_MOMENTUM_ENABLED: isFundMomentumConnectorEnabled,
};

/** The switches a sign-in method may name for itself, read through src/lib/connectors/flags.ts. */
export const METHOD_SWITCHES: Readonly<Record<string, () => boolean>> = {
  CONNECTOR_GA4_SIGNIN_ENABLED: isGa4SignInEnabled,
};

/** The switches a stream may name for itself, read through src/lib/connectors/flags.ts. */
export const STREAM_SWITCHES: Readonly<Record<string, () => boolean>> = {
  CONNECTOR_GA4_ACTIONS_ENABLED: isGa4ActionsEnabled,
};

/** Whether a sign-in method's own switch, when its manifest names one, is on. Unknown is off. */
export function methodSwitchOn(c: ConnectMethod): boolean {
  if (c.method !== "oauth_pkce" || !c.switch) return true;
  return METHOD_SWITCHES[c.switch]?.() ?? false;
}

/**
 * Whether this copy has what a sign-in method needs: Sign in with Google needs its client and,
 * in production, CONNECTORS_OAUTH_ORIGIN, plus its own switch when it names one; share access
 * the identities project; an MCP server the MCP switch, and for a sign in to it CONNECTOR_MCP_OAUTH_ENABLED
 * and the sign in address.
 */
function methodReady(c: ConnectMethod, built: readonly ConnectMethodName[]): boolean {
  if (!built.includes(c.method)) return false;
  if (c.method === "oauth_pkce") return c.client === "google" && methodSwitchOn(c) && isGoogleSignInConfigured();
  if (c.method === "share_access") return isShareAccessConfigured();
  // A sign in to an MCP server (ADR-0046) also needs its own switch and an address to come back to.
  if (c.method === "mcp") return isMcpConnectorsEnabled() && (c.auth.kind === "bearer" || (isMcpOAuthEnabled() && isSignInOriginAvailable()));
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
  if (!CONNECTOR_SWITCHES[m.switch]) out.push(`${m.id}: no switch reads ${m.switch}`);
  for (const c of m.connect) if (c.method === "oauth_pkce" && c.switch && !METHOD_SWITCHES[c.switch]) out.push(`${m.id}: no switch reads ${c.switch}`);
  for (const p of m.produces) if (p.switch && !STREAM_SWITCHES[p.switch]) out.push(`${m.id}: no switch reads ${p.switch}`);
  return out;
}

const CATALOG = allConnectors();

/**
 * Whether a stream is offered on this copy now: one read by month needs CONNECTOR_MONTHS_ENABLED,
 * one about people CONNECTOR_PERSONAL_DATA_ENABLED, one of firms CONNECTOR_INVESTORS_ENABLED, and one
 * with a switch of its own that switch.
 */
export function streamOffered(p: Pick<ProducedStream, "liveBy" | "personal"> & Partial<Pick<ProducedStream, "shape" | "switch">>): boolean {
  if (p.switch && !STREAM_SWITCHES[p.switch]?.()) return false;
  return (!p.liveBy.includes("month") || isConnectorMonthsEnabled()) && (!p.personal || isConnectorPersonalDataEnabled()) && (p.shape !== "firms" || isConnectorInvestorsEnabled());
}

/**
 * A manifest with only the streams offered now, and its shares lines about people, or about one
 * stream, only while those streams are: the same manifest when every one is.
 */
export function withOfferedStreams(m: ConnectorManifest): ConnectorManifest {
  const people = isConnectorPersonalDataEnabled();
  const held = new Set(m.produces.filter((p) => !streamOffered(p)).map((p) => p.stream));
  const shares = m.shares.filter((s) => (people || !s.personal) && !(s.stream && held.has(s.stream)));
  if (!held.size && shares.length === m.shares.length) return m;
  return { ...m, produces: m.produces.filter((p) => !held.has(p.stream)), shares };
}

/**
 * Which features that use a connector this copy offers now, by their switches: saving needs
 * RAISE_SLIDES_EXPORT_ENABLED (Save to Google Slides), Knowledge KNOWLEDGE_GOOGLE_DRIVE_ENABLED
 * (Google Drive files in Knowledge), and sheets RAISE_BRIEF_ENABLED (Pick a Google Sheet on Find
 * investors). Each switch is read here only.
 */
export function offeredNow(): Offered {
  return { saving: isRaiseSlidesExportEnabled(), knowledge: isKnowledgeDriveEnabled(), sheets: isPickSheetEnabled() };
}

/**
 * A manifest with only the uses, lines and words offered now (offeredAs): files.save, with its write
 * line and its words, only while saving is on; Knowledge's read line and Disconnect words only while
 * Knowledge is; and a picked Google Sheet's read line only while Find investors reads one. The same
 * manifest for one that has none.
 */
export const withOfferedUses = (m: ConnectorManifest): ConnectorManifest => offeredAs(m, offeredNow());

/** The connectors offered now: switch on, every method built, one ready and a stream to give; each with its streams, lines and uses offered now. */
export function listConnectors(): ConnectorManifest[] {
  return CATALOG.filter((m) => refusals(m).length === 0 && CONNECTOR_SWITCHES[m.switch]!() && readyMethods(m).length > 0)
    .map(withOfferedStreams)
    .filter((m) => m.produces.length > 0)
    .map(withOfferedUses);
}

/** An offered connector by id, or null when it is unknown, switched off or refused. */
export function getConnector(id: string): ConnectorManifest | null {
  return listConnectors().find((m) => m.id === id) ?? null;
}
