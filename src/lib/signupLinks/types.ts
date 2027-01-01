import { z } from "zod";

/**
 * Sign-up links (Work task 81, SIGNUP_LINKS_ENABLED): a link the people who run a copy of YouGrow
 * send to a founder, who makes a brand of their own with it. A link has a number of places and a day
 * it ends. Its address is /start/<token>, and the token is the link's id and then its key: whoever
 * has the address can use the link, so the app logs the id alone.
 *
 * Safe in the browser. What is stored is src/lib/tenant/signupLinks.ts's to read and write.
 */

/** `sul_` and 20 base32 characters. */
export const SIGNUP_LINK_ID = /^sul_[a-z2-7]{20}$/;
export const SIGNUP_LINK_KEY = /^[a-z2-7]{20}$/;

export const SIGNUP_LINK_LIMITS = { name: 80, places: 50, days: 90 } as const;
/** How many links, and how many brands made with one, the people who run the copy see: the newest. */
export const SIGNUP_LISTED = 200;
/** What New link starts from. */
export const SIGNUP_LINK_DEFAULTS = { places: 5, days: 30 } as const;
/** The longest sentence What are you making? takes: what the line under a page's name holds (BLOCK_LIMITS.lede). */
export const MAKING_MAX = 240;

/** What someone fills in for a new link. */
export const NewSignupLinkSchema = z
  .object({
    name: z.string().trim().min(1).max(SIGNUP_LINK_LIMITS.name),
    places: z.number().int().min(1).max(SIGNUP_LINK_LIMITS.places),
    days: z.number().int().min(1).max(SIGNUP_LINK_LIMITS.days),
  })
  .strict();
export type NewSignupLink = z.infer<typeof NewSignupLinkSchema>;

export const SignupLinkSchema = z.object({
  id: z.string().regex(SIGNUP_LINK_ID),
  /** What the people who run the copy call it. Never shown to whoever opens it. */
  name: z.string().min(1).max(SIGNUP_LINK_LIMITS.name),
  key: z.string().regex(SIGNUP_LINK_KEY),
  places: z.number().int().min(1).max(SIGNUP_LINK_LIMITS.places),
  /** The last moment it can be used (ISO): the end of its last day, by UTC. */
  endsAt: z.string().datetime(),
  /** How many of them are used. It never goes down: a place isn't given out again when its brand is deleted. */
  used: z.number().int().min(0),
  createdAt: z.string().datetime(),
  /** The Firebase id of who made it, and of who ended it before its day. */
  createdBy: z.string().min(1).max(128),
  endedAt: z.string().datetime().optional(),
  endedBy: z.string().min(1).max(128).optional(),
});
export type SignupLink = z.infer<typeof SignupLinkSchema>;

/** What a link's address ends with: its id, without the prefix, and its key. */
export const signupLinkToken = (link: Pick<SignupLink, "id" | "key">): string => `${link.id.slice("sul_".length)}${link.key}`;

/** The id and key in an address, or null when it can't be a link's. */
export function readSignupLinkToken(token: unknown): { id: string; key: string } | null {
  const parts = typeof token === "string" ? /^([a-z2-7]{20})([a-z2-7]{20})$/.exec(token) : null;
  return parts ? { id: `sul_${parts[1]}`, key: parts[2]! } : null;
}

/** Why a link can't be used, for the people who run the copy. Whoever opens it is only told that it isn't open. */
export type SignupLinkState = "open" | "full" | "ended";

export function signupLinkState(link: Pick<SignupLink, "places" | "used" | "endsAt" | "endedAt">, nowMs: number): SignupLinkState {
  if (link.endedAt || nowMs > Date.parse(link.endsAt)) return "ended";
  return link.used >= link.places ? "full" : "open";
}

/** A link as the people who run the copy see it (Settings › Sign-up links). */
export interface SignupLinkRow {
  id: string;
  name: string;
  state: SignupLinkState;
  used: number;
  places: number;
  /** When it ends, or ended. */
  ends: string;
  /** What to send to a founder, while it can be used. */
  address: string | null;
}

/** A brand made with a link, as they see it: never anything inside it. */
export interface SignupBrandRow {
  id: string;
  name: string;
  /** What the link it was made with is called, when that is on the list too. */
  link: string | null;
  state: "open" | "stopped" | "deleting" | "unread";
  madeAt: string;
  /** When a person last opened it, when that is known (AI_CREDITS_ENABLED): kept once a day, so it can be a day behind. */
  openedAt: string | null;
  stoppedAt: string | null;
}

export interface SignupLinkLists {
  links: SignupLinkRow[];
  brands: SignupBrandRow[];
  /** Whether there are older ones, which aren't listed. */
  more: { links: boolean; brands: boolean };
  /** When these were read: what "today" means. */
  now: string;
}
