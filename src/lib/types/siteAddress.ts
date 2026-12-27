import { z } from "zod";

/**
 * A brand's own address for the pages it built in an editor (Work task 28, SITES_HOSTING_ENABLED):
 * `fernhill` in `https://fernhill.<this copy's pages host>/`. The brand picks the name. A name that
 * was used once is never given to another brand, so a link shared today can't open someone else's
 * page later; a brand that changes its name keeps the old one, which sends visitors on to the new.
 *
 * Pure: the admin screen, the store and the address check read the same rules.
 */

export const SITE_ADDRESS_MIN = 3;
export const SITE_ADDRESS_MAX = 40;
/** The most names a brand may ever hold, the one in use included. */
export const SITE_ADDRESSES_A_BRAND = 5;

/** Letters, digits and single hyphens, starting and ending with a letter or a digit. */
export const SITE_ADDRESS_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The start of a preview's own address, which no brand may have. */
export const PREVIEW_NAME_PREFIX = "preview-";

/**
 * Names no brand may take: ones this copy uses itself (`own` is where own domains point), ones
 * people and mail servers trust, and ones a page could use to pass for a sign in or a bank.
 */
const RESERVED = new Set(
  (
    "own www www1 www2 web admin administrator root system app apps api api2 auth oauth sso login log-in logon signin sign-in signup sign-up register " +
    "account accounts my-account user users member members id identity password secure security verify verification confirm billing invoice pay payment payments " +
    "checkout bank banking wallet card support help helpdesk contact status mail email webmail smtp imap pop pop3 mx ns ns1 ns2 ns3 dns ftp sftp ssh vpn proxy " +
    "gateway cdn static assets media img images files download downloads docs blog news press legal privacy terms abuse report reports postmaster hostmaster " +
    "webmaster noreply no-reply test tests testing demo example localhost internal intranet local dev develop development stage staging prod production beta " +
    "preview previews page pages site sites waitlist embed"
  ).split(" "),
);

export type SiteAddressProblem = "empty" | "too_short" | "too_long" | "letters" | "reserved";

/** A typed name as it is kept: no spaces around it, lower case. */
export const cleanSiteAddress = (typed: string): string => typed.trim().toLowerCase();

/** Why a name can't be used, or null when it may be asked for. Whether another brand has it is the store's answer. */
export function siteAddressProblem(name: string): SiteAddressProblem | null {
  if (!name) return "empty";
  if (name.length > SITE_ADDRESS_MAX) return "too_long";
  if (!SITE_ADDRESS_RE.test(name)) return "letters";
  if (name.length < SITE_ADDRESS_MIN) return "too_short";
  if (RESERVED.has(name) || name.startsWith(PREVIEW_NAME_PREFIX) || name.startsWith("xn-") || name.includes("yougrow")) return "reserved";
  return null;
}

/** A brand's name as an address, or "" when it has too few plain letters to make one. */
export function siteAddressFrom(brandName: string): string {
  const name = brandName
    .slice(0, 200)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    // Room for a number after it.
    .slice(0, SITE_ADDRESS_MAX - 3)
    .replace(/-+$/, "");
  return siteAddressProblem(name) === "too_short" || !name ? "" : name;
}

const Name = z.string().min(SITE_ADDRESS_MIN).max(SITE_ADDRESS_MAX).regex(SITE_ADDRESS_RE);

/** What the brand's record holds: the name in use, and the ones it had before. */
export const SiteAddressSchema = z.object({
  name: Name,
  old: z.array(Name).max(SITE_ADDRESSES_A_BRAND),
  since: z.string().max(40),
});
export type SiteAddress = z.infer<typeof SiteAddressSchema>;

/** A brand's own address as its record holds it, or null. */
export function siteAddressOf(brand: { siteAddress?: unknown } | null | undefined): SiteAddress | null {
  const parsed = SiteAddressSchema.safeParse(brand?.siteAddress);
  return parsed.success ? parsed.data : null;
}
