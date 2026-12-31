/**
 * Why inviting is locked, and what the locked button says (the visible reason,
 * not just a tooltip). Its own tiny module so client components can show the
 * text without bundling the link checks (and their public-suffix list).
 */

export type InviteLockReason =
  | "launch_archived"
  | "no_product"
  | "staging_only"
  | "no_signup_url"
  | "links_unconfigured";

export const INVITE_LOCK_TEXT: Record<InviteLockReason, string> = {
  launch_archived: "This launch is archived.",
  no_product: "Connect your product first.",
  staging_only: "Connect your production app. Invites go to production, not staging.",
  no_signup_url: "Add your app's sign-up link in Products › Settings.",
  links_unconfigured: "Invite links aren't set up yet.",
};

/**
 * The same reasons while launches are called ideas (isIdeaWordsEnabled()). Written out, not built
 * from ideaWord(), because the help page quotes "This launch is archived." and will quote this one.
 */
const INVITE_LOCK_TEXT_AS_IDEAS: Record<InviteLockReason, string> = {
  ...INVITE_LOCK_TEXT,
  launch_archived: "This idea is archived.",
};

/** Why inviting is locked, in the words in use: `ideas` is useWords().ideas, or isIdeaWordsEnabled() on the server. */
export function inviteLockText(reason: InviteLockReason, ideas: boolean): string {
  return (ideas ? INVITE_LOCK_TEXT_AS_IDEAS : INVITE_LOCK_TEXT)[reason];
}

/**
 * The reason for Vizzy to relay (the invite_wave canvas kind). Vizzy can't tell which word the app
 * uses, so it names the waitlist, which reads right either way.
 */
export const INVITE_LOCK_TEXT_FOR_VIZZY: Record<InviteLockReason, string> = {
  ...INVITE_LOCK_TEXT,
  launch_archived: "This waitlist is archived. Restore it on its Settings tab first.",
};

/** Under a wave with invites that were due while the brand was stopped (src/lib/brands/startAgain.ts). */
export const invitesStoppedText = (n: number): string =>
  n === 1
    ? "1 invite wasn't sent, because this brand was stopped when it was due. A new wave can invite that person."
    : `${n.toLocaleString("en-GB")} invites weren't sent, because this brand was stopped when they were due. A new wave can invite those people.`;

/** Under a wave with invites that were on their way as the brand stopped, so nobody can say whether they went. */
export const invitesUnsureText = (n: number): string =>
  n === 1
    ? "1 invite may have gone out, as it was on its way when this brand was stopped. A new wave can invite that person again, so they could get it twice."
    : `${n.toLocaleString("en-GB")} invites may have gone out, as they were on their way when this brand was stopped. A new wave can invite those people again, so they could get it twice.`;
