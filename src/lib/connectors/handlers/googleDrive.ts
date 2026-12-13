import { connectorFetch } from "../safeFetch";
import { googleFailure } from "./searchConsole";
import type { VerifyHook } from "./types";

/**
 * Google Drive and Slides' one hook (a files connector has no live read, accounts or collect):
 *
 * - aboutCheck (verify) reads Drive's about.get for the signed in Google account's address
 *   (developers.google.com/workspace/drive/api/reference/rest/v3/about/get, any Drive scope,
 *   drive.file included). With no account yet, as on the first sign in, it names that address as
 *   the connection's account, so there is nothing to pick. With one, it proves the sign in is still
 *   that Google account: signing in again with another account is refused, so a connection never
 *   moves to someone else's Drive.
 */

export const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)";

/** The signed in account's address in an about.get answer, or null when it isn't one. */
export function aboutAddress(body: unknown): string | null {
  const user = (body as { user?: unknown } | null)?.user;
  const address = user && typeof user === "object" ? (user as { emailAddress?: unknown }).emailAddress : undefined;
  return typeof address === "string" && address.length > 3 && address.length <= 320 && address.includes("@") ? address.toLowerCase() : null;
}

export const aboutCheck: VerifyHook = async (input, deps) => {
  const res = await connectorFetch({ manifest: input.manifest, connection: input.connection, url: ABOUT_URL, method: "GET", token: input.token }, deps);
  if (!res.ok) {
    // account_refused means one thing here, another Google account, so Google's other 403s don't borrow it.
    const failed = googleFailure(res);
    return failed.code === "account_refused" ? { ...failed, code: "provider_error" } : failed;
  }
  const address = aboutAddress(res.body);
  if (!address) return { ok: false, code: "bad_response", retryAfterSec: null };
  if (input.account && input.account.toLowerCase() !== address) return { ok: false, code: "account_refused", retryAfterSec: null };
  return { ok: true, account: address, label: address };
};
