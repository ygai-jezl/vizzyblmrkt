/**
 * Founders, who are on no list, as a sign-in page sees them (src/lib/signupLinks/founders.ts): none
 * here; some with a brand of their own; or sign-up links are on as well, so one may still be on the
 * way to making theirs. It only picks the words, and the accounts Google's window offers.
 */
export type FoundersHere = "none" | "some" | "links";

/**
 * The sign-in error shown when the server refuses an account (HTTP 403). A
 * deployment where admins sign in with one Google Workspace domain names it in
 * NEXT_PUBLIC_ADMIN_SIGNIN_DOMAIN (message only) or NEXT_PUBLIC_ADMIN_HD (which
 * also limits the account chooser) and keeps the domain wording; everyone else
 * gets a neutral line that says how access is granted.
 *
 * With founders here it may be one of them reading it. While links are on, they may have stopped
 * before they had a brand: only the browser they opened their link in remembers it, so on another one
 * they are told to open it again. After that, they have a brand and picked another account.
 */
export function accessDeniedMessage(
  founders: FoundersHere,
  domain: string | undefined = process.env.NEXT_PUBLIC_ADMIN_SIGNIN_DOMAIN || process.env.NEXT_PUBLIC_ADMIN_HD,
): string {
  const d = domain?.trim();
  if (founders !== "none") {
    const founder = founders === "links" ? "If you were sent a sign-up link, open it again." : "If you made your brand with another account, use that one.";
    const team = d ? `sign in with your @${d} account` : "an admin can add it to ADMIN_ALLOWED_EMAILS";
    return `Access denied. This account has no brand here. ${founder} If you're on the team, ${team}.`;
  }
  if (d) return `Access denied. Sign in with your @${d} account.`;
  return "Access denied. This account isn't on the admin list. An admin can add it to ADMIN_ALLOWED_EMAILS.";
}

/**
 * The sign-in error when the account is allowed but the deployment hasn't named the
 * workspace first-time admins join (ADMIN_BOOTSTRAP_TENANT_ID is unset).
 */
export const WORKSPACE_NOT_SET_UP_MESSAGE =
  "This workspace isn't set up yet. Whoever runs it needs to set ADMIN_BOOTSTRAP_TENANT_ID to the tenant new admins join. Then sign in again.";

/**
 * The small line under the sign-in button. Deployments that name a sign-in domain
 * (see accessDeniedMessage) keep the Workspace wording; everyone else gets a line
 * that matches how access works there (the admin list). Founders, who are on no list,
 * come back through this page too.
 */
export function signInNote(
  founders: FoundersHere,
  domain: string | undefined = process.env.NEXT_PUBLIC_ADMIN_SIGNIN_DOMAIN || process.env.NEXT_PUBLIC_ADMIN_HD,
): string {
  if (founders !== "none") return "Use the account you made your brand with, or one on this workspace's admin list.";
  return domain?.trim()
    ? "Restricted to your Google Workspace accounts."
    : "Only accounts on this workspace's admin list can sign in.";
}
