import { getTenantsForUser, openSignupLink } from "@/lib/tenant";

/**
 * Whether an account on no admin list may start a brand with a sign-up link (Work task 81), asked by
 * the door (./session.ts) and by the emailed code (./emailCode.ts), which is only sent to somebody who
 * could get in.
 *
 * - "start": a newcomer, with a link that is open.
 * - "closed": a newcomer, and the link isn't open.
 * - "no": no link, or an account that has had a brand here. Taking someone off the admin list leaves
 *   their brand on their account, so this is what keeps a link from letting them back in.
 *
 * Throws when it can't be told, which is never a yes.
 */
export async function askSignupLink(
  signupLink: unknown,
  account: { uid: string; customClaims?: Readonly<Record<string, unknown>> | null },
): Promise<"start" | "closed" | "no"> {
  if (!signupLink || account.customClaims?.tenant_id) return "no";
  const [teams, link] = await Promise.all([getTenantsForUser(account.uid), openSignupLink(signupLink)]);
  if (teams.length) return "no";
  return link ? "start" : "closed";
}
