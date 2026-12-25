import { cartaManifest } from "./carta";
import { chartmogulManifest } from "./chartmogul";
import { cloudflareManifest } from "./cloudflare";
import { fundMomentumManifest } from "./fundMomentum";
import { ga4Manifest } from "./ga4";
import { googleDriveManifest } from "./googleDrive";
import { papermarkManifest } from "./papermark";
import { searchConsoleManifest } from "./searchConsole";
import { stripeManifest } from "./stripe";
import { vizzyblManifest } from "./vizzybl";

/**
 * Every manifest in the repo, as written, in the order Browse and the help page list them (as the
 * approved Browse screen does: Search Console, Google Analytics 4, then Cloudflare; then the data
 * only connectors that read an MCP server, ADR-0019: Vizzybl, Stripe, Papermark, Carta, then Fund
 * Momentum, which finds investors; then Google Drive and Slides, the files connector; those two give
 * no numbers). ChartMogul, read from its own API, comes after Stripe: both give recurring revenue. Pure data with
 * no imports beyond types, so the browser can read it (the breadcrumbs name a connector's Listing
 * page from it). The registry (src/lib/connectors/registry.ts) parses them and decides which are
 * offered.
 */
export const MANIFESTS = [searchConsoleManifest, ga4Manifest, cloudflareManifest, vizzyblManifest, stripeManifest, chartmogulManifest, papermarkManifest, cartaManifest, fundMomentumManifest, googleDriveManifest] as const;

/** A connector's name by id, whatever its switch says, or null for an id no manifest has. */
export function connectorName(id: string): string | null {
  return MANIFESTS.find((m) => m.id === id)?.name ?? null;
}
