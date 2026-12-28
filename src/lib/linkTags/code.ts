import { isLinkTagsEnabled } from "./flags";

/**
 * How one of our own link tags reads (LINK_TAGS_ENABLED). Client safe: email previews run in the
 * browser and read it too. They hold no tags, and there the switch reads as off.
 *
 * `utm_content` holds the code: `yg-` and eight characters that name what the link was in (a post,
 * a newsletter, or a journey's email). It never names the send or the person.
 */

/** The letters and digits of a code: no i, l, o or u, so one read aloud or typed again comes out right. */
export const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const CODE_LENGTH = 8;

const CODE = `yg-[${CODE_ALPHABET}]{${CODE_LENGTH}}`;
/** A whole code, as a pattern BigQuery reads too (letters, digits and plain regular expression signs only). */
export const LINK_CODE_PATTERN = `^${CODE}$`;
const CODE_RE = new RegExp(LINK_CODE_PATTERN);
/** Our whole tag at the end of an address, before any `#part`, as text or as HTML writes it. */
const OUR_TAG_RE = new RegExp(`[?&](?:amp;)?utm_source=[^#]*utm_content=${CODE}(?=#|$)`);
/** Longer than any address we tag, with its tag. */
const TAGGED_MAX = 3_000;

/** Whether a `utm_content` is a code YouGrow made. Anyone can type one, so it only ever picks a name to show. */
export function isLinkCode(value: string): boolean {
  return CODE_RE.test(value);
}

/**
 * Whether an address is the one its words already show, but for the tag we put on it: a plain text
 * email then prints it once, not "address (address with a tag)". Never while the switch is off.
 */
export function isShownAddressTagged(shown: string, href: string): boolean {
  if (!isLinkTagsEnabled() || href.length > TAGGED_MAX || !OUR_TAG_RE.test(href)) return false;
  const before = href.replace(OUR_TAG_RE, "");
  return before === shown || before === `${shown}/`;
}
