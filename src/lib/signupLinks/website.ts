import { domainToASCII } from "node:url";
import { isValidDomain } from "@/lib/admin/senderConfig";
import { isSharedSite } from "@/lib/domains/sharedSites";
import { normalizeDomain } from "@/lib/tenant/tenantId";

/**
 * The website a founder types when they name their brand (Work task 81). The brand keeps its host alone,
 * and takes that site for its own: its icon, its words and colours, and any page on it. So a page of
 * theirs on a site that other people have pages on too, such as a profile on Instagram, can't be it.
 * An address of their own on such a site, as a shop or a newsletter gets, can. A shared site that
 * isSharedSite doesn't know is taken for theirs, as on Settings › Sending. Server only, as its lists are.
 */

/** Its host, "" for none, or why it can't be kept: it isn't an address, or the site isn't theirs alone. */
export function websiteOf(typed: string): { host: string } | { error: "invalid_website" | "shared_website" } {
  const name = normalizeDomain(typed);
  if (!name) return typed.trim() ? { error: "invalid_website" } : { host: "" };
  const host = domainToASCII(name);
  if (!isValidDomain(host)) return { error: "invalid_website" };
  return isSharedSite(host.replace(/^www\./, "")) ? { error: "shared_website" } : { host };
}
