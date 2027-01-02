import { offeredAs, parseManifest, type ConnectMethodName } from "@/lib/connectors/manifest";
import { chartmogulManifest } from "@/lib/connectors/manifests/chartmogul";
import { cloudflareManifest } from "@/lib/connectors/manifests/cloudflare";
import { fundMomentumManifest } from "@/lib/connectors/manifests/fundMomentum";
import { ga4Manifest } from "@/lib/connectors/manifests/ga4";
import { googleDriveManifest } from "@/lib/connectors/manifests/googleDrive";
import { searchConsoleManifest } from "@/lib/connectors/manifests/searchConsole";
import { vizzyblManifest } from "@/lib/connectors/manifests/vizzybl";
import { papermarkManifest } from "@/lib/connectors/manifests/papermark";
import { listingOf, type ConnectionView, type ConnectorListing } from "@/lib/connectors/service";

/**
 * Made-up data for the Connections screen tests: the real manifests as Browse and Listing get
 * them, and connections for the made-up brand Acme. Nothing here reaches a provider.
 */

const MANIFESTS = { cloudflare: cloudflareManifest, "search-console": searchConsoleManifest, "google-analytics": ga4Manifest, vizzybl: vizzyblManifest, "google-drive": googleDriveManifest, papermark: papermarkManifest, "fund-momentum": fundMomentumManifest, chartmogul: chartmogulManifest } as const;

/** A connector as the list route answers it, with the sign-in methods ready on this copy, and saving, Knowledge and picked sheets on or off. */
export function listingFor(id: keyof typeof MANIFESTS, ready: ConnectMethodName[], saving = false, knowledge = false, sheets = false): ConnectorListing {
  return { ...listingOf(offeredAs(parseManifest(MANIFESTS[id]), { saving, knowledge, sheets })), ready };
}

export const NOW = new Date("2026-11-21T10:00:00.000Z");

/** A connection as an admin sees it; `member: true` drops the details, as the route does. */
export function connectionView(over: Omit<Partial<ConnectionView>, "details"> & { member?: boolean; details?: Partial<NonNullable<ConnectionView["details"]>> } = {}): ConnectionView {
  const { member, details, ...rest } = over;
  const base: ConnectionView = {
    id: "dcn_aaaaaaaaaaaaaaaaaaaa",
    connectorId: "cloudflare",
    connectorName: "Cloudflare",
    connectorOn: true,
    gives: "numbers",
    label: "Cloudflare",
    status: "connected",
    health: { state: "ok", lastOkAt: "2026-11-21T09:00:00.000Z", lastCheckedAt: "2026-11-21T09:00:00.000Z", message: null, pausedUntil: null },
    needsAccount: false,
    canReadLive: true,
    collectedTo: null,
    details: {
      method: "token_fields",
      account: "0123456789abcdef0123456789abcdef",
      ownerUid: "usr_alex",
      grants: [],
      recent: [{ at: "2026-11-20T09:00:00.000Z", kind: "connected", by: "usr_alex", code: null }],
      secrets: [{ slot: "token", sealedAt: "2026-11-20T09:00:00.000Z" }],
      serviceAccount: null,
      pausedAt: null,
      pausedBy: null,
      createdAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-11-20T09:00:00.000Z",
      disconnectedAt: null,
      collect: null,
      ...details,
    },
    ...rest,
  };
  if (member) delete base.details;
  // As viewOf gives it: the connector's tile from its manifest, unless the test says otherwise.
  const known = (MANIFESTS as Record<string, { icon?: ConnectionView["connectorIcon"]; initials?: string }>)[base.connectorId];
  if (known?.icon && !("connectorIcon" in over)) base.connectorIcon = known.icon;
  if (known?.initials && !("connectorInitials" in over)) base.connectorInitials = known.initials;
  return base;
}

/** Text as a reader sees it: tags dropped, entities read back. */
export const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
