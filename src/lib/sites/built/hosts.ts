import { PREVIEW_NAME_PREFIX, siteAddressOf } from "@/lib/types/siteAddress";
import { isSitesHostingEnabled } from "../flags";

/**
 * Where this copy serves the pages people built (Work task 28): SITES_PAGES_HOST, such as
 * `pages.example.com`, with each brand's pages at `<its name>.pages.example.com/<idea>/`. Empty until
 * the hosting is set up (infra/sites-hosting), and then nothing can be published. Only a local run
 * has a port, and http: `pages.localhost:3012`.
 *
 * Reads the environment and nothing else, so the origin check can use it.
 */

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}$/;
const LOCAL_HOST = /^(?:[a-z0-9-]+\.)+localhost:\d{2,5}$/;

/** The host brands' names go in front of, or "" when it isn't set or isn't a host. */
export function pagesHost(): string {
  const host = (process.env.SITES_PAGES_HOST ?? "").trim().toLowerCase();
  return HOST.test(host) || LOCAL_HOST.test(host) ? host : "";
}

/** Whether this copy publishes pages: the switch on, and an address to put them at. */
export const publishesPages = (): boolean => isSitesHostingEnabled() && pagesHost() !== "";

/** The origin of one name under the pages host, or null while there is none. */
export function addressOrigin(name: string): string | null {
  const host = pagesHost();
  return host ? `${LOCAL_HOST.test(host) ? "http" : "https"}://${name}.${host}` : null;
}

/** An idea's page at a name's address. It ends in a slash, since a page finds its own files beside it. */
export function builtPageUrl(name: string, campaignId: string): string | null {
  const origin = addressOrigin(name);
  return origin ? `${origin}/${encodeURIComponent(campaignId)}/` : null;
}

/**
 * The origins a brand's published pages are on: its name now, and the ones it had before, since a
 * page opened just before the name changed still has the old address in its bar.
 */
export function hostedOrigins(brand: { siteAddress?: unknown } | null | undefined): string[] {
  const address = siteAddressOf(brand);
  return address ? [address.name, ...address.old].map(addressOrigin).filter((o): o is string => o !== null) : [];
}

/** Whether an origin is an address this copy serves published pages at, whichever brand's. */
export function isPagesOrigin(origin: string): boolean {
  const host = pagesHost();
  return host !== "" && /^https?:\/\//.test(origin) && origin.endsWith(`.${host}`);
}

/** The id of the preview an origin is, or null for any other address. */
export function previewIdOf(origin: string): string | null {
  const host = pagesHost();
  const m = host ? /^https?:\/\/([a-z0-9-]+)\.(.+)$/.exec(origin) : null;
  return m && m[2] === host && m[1]!.startsWith(PREVIEW_NAME_PREFIX) && addressOrigin(m[1]!) === origin ? m[1]!.slice(PREVIEW_NAME_PREFIX.length) : null;
}
