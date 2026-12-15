import { connectorFetch } from "../safeFetch";
import { googleFailure } from "./searchConsole";
import type { VerifyHook } from "./types";

/**
 * Google Drive and Slides' one hook (a files connector has no live read, accounts or collect):
 *
 * - aboutCheck (verify) reads Drive's about.get for the signed in Google account
 *   (developers.google.com/workspace/drive/api/reference/rest/v3/about/get, any Drive scope,
 *   drive.file included): its permissionId, a stable id that stays when the person changes their
 *   address, and its address. The id is the connection's account, which every check compares on;
 *   the address is only its label, renewed when it changes. With no account yet, as on the first
 *   sign in, it names that id, so there is nothing to pick. With one, it proves the sign in is
 *   still that Google account: signing in again with another account is refused, so a connection
 *   never moves to someone else's Drive.
 */

export const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)";

/** Drive's stable id for a Google account: letters and digits, as Permission resources carry it. */
const PERMISSION_ID = /^[A-Za-z0-9_-]{4,128}$/;

/** The signed in account in an about.get answer: its stable id and, when Google gives one, its address. Null without an id. */
export function aboutUser(body: unknown): { id: string; address: string | null } | null {
  const user = (body as { user?: unknown } | null)?.user;
  if (!user || typeof user !== "object") return null;
  const { permissionId, emailAddress } = user as { permissionId?: unknown; emailAddress?: unknown };
  if (typeof permissionId !== "string" || !PERMISSION_ID.test(permissionId)) return null;
  const address = typeof emailAddress === "string" && emailAddress.length > 3 && emailAddress.length <= 320 && emailAddress.includes("@") ? emailAddress.toLowerCase() : null;
  return { id: permissionId, address };
}

export const aboutCheck: VerifyHook = async (input, deps) => {
  const res = await connectorFetch({ manifest: input.manifest, connection: input.connection, url: ABOUT_URL, method: "GET", token: input.token }, deps);
  if (!res.ok) {
    // account_refused means one thing here, another Google account, so Google's other 403s don't borrow it.
    const failed = googleFailure(res);
    return failed.code === "account_refused" ? { ...failed, code: "provider_error" } : failed;
  }
  const user = aboutUser(res.body);
  if (!user) return { ok: false, code: "bad_response", retryAfterSec: null };
  if (input.account && input.account !== user.id) return { ok: false, code: "account_refused", retryAfterSec: null };
  return { ok: true, account: user.id, ...(user.address ? { label: user.address } : {}) };
};
