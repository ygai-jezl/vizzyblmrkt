import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";
import {
  ActiveBrandClosedError,
  tenantContextFromClaims,
  resolveActiveTenant,
  getTenantById,
  isStoppedBrand,
  makeSignupBrand,
  signupBrandIdOf,
  type SignupBrand,
  type VerifiedClaims,
} from "@/lib/tenant";
import { legalVersion } from "@/lib/legal/pages";
import { isMainBrand } from "@/lib/platform/mainBrand";
import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";
import { adminAuth } from "./adminAuth";
import { isAllowedAdmin } from "./allowlist";
import type { ClosedBrand } from "./messages";
import { askSignupLink } from "./signupDoor";
import {
  emailDomain,
  GOOGLE_ID_CLAIM,
  googleIdAtBootstrap,
  googleIdToBackfill,
  judgeSignIn,
  type AccountFacts,
  type TrustVerdict,
} from "./trust";

/**
 * Server-side admin session. The verified ID-token / session-cookie CLAIMS
 * carry the HOME tenant_id, region, and role, which become the base
 * TenantContext. The session lives in an HttpOnly cookie (never exposed to JS).
 *
 * Brand switching layers an active brand cookie on top: getAdminContext()
 * re-authorizes that candidate against `tenant_users` membership and overrides
 * the context. Per request, the ONLY Firestore read in this layer happens there,
 * and ONLY when that cookie is present and differs from the home tenant — an
 * unswitched session stays fully claim-based / Firestore-decoupled. The candidate
 * is never trusted: one naming somebody else's brand falls back to the home tenant,
 * and one naming a brand of theirs that was stopped or deleted answers nothing at all.
 * The door reads a few records more, at sign in only (ownBrand and offTheList below).
 *
 * This is the one door (ADR-0014, rule 1): only ensureAdminAccess gives an account its
 * tenant and role claims, and only this file makes session cookies or revokes them. The
 * one-door test (./oneDoor.test.ts) fails if code outside src/lib/auth verifies a token,
 * makes or checks a session cookie, sets claims, revokes or deletes an Auth user.
 */
const SESSION_TTL_MS = 5 * 24 * 60 * 60 * 1000; // 5 days

/**
 * The admin cookies' names (ADR-0052). Browsers keep a `__Host-` name for the exact host that set
 * it, so a page on a subdomain (a brand's own page) can't plant one here. They ask for Secure in
 * return, so a local run, which is http, uses the `plain` names. In production a plain name means
 * nothing: a subdomain can set one, so it never signs anyone in or picks a brand.
 *
 * Read, write and clear them only through readCookie, writeCookie and dropCookie.
 */
interface AdminCookie {
  host: `__Host-${string}`;
  plain: string;
}
const SESSION_COOKIE: AdminCookie = { host: "__Host-session", plain: "__session" };
const ACTIVE_TENANT_COOKIE: AdminCookie = { host: "__Host-active_tenant", plain: "active_tenant" };
/** Whose brand a Sign in again kept: the account id that signed out. See destroySession. */
const BRAND_KEPT_FOR_COOKIE: AdminCookie = { host: "__Host-brand_kept_for", plain: "brand_kept_for" };

type CookieJar = Awaited<ReturnType<typeof cookies>>;

export type AdminAccess =
  | "ready"
  | "needs_refresh"
  | "forbidden"
  | "not_set_up"
  | "email_not_verified"
  | "google_only"
  | "sign_in_again"
  | "address_updated"
  | "brand_unreadable"
  | "name_your_brand"
  | "link_closed"
  | "link_unreadable"
  | StoppedBrand;

/** The account's own brand is stopped: its name, for the page that says so. */
export interface StoppedBrand {
  stoppedBrand: string;
}

/**
 * The door. Verify the ID token (refusing revoked ones), read the account as Auth holds
 * it now, judge the sign-in (./trust.ts), check the admin lists (./allowlist.ts), and
 * BOOTSTRAP the tenant/role claims on first sign-in. Returns:
 *  - "forbidden"          → not a Google or password sign-in, a trojan on an established
 *                           account, an unverified Google email, or not an allowed account
 *                           (for a renamed Google admin: the new address isn't allowed, or
 *                           another account already has it)
 *  - "email_not_verified" → a password account that hasn't confirmed its emailed code yet
 *  - "google_only"        → allowed only through the domain list, but signed in with a password, and
 *                           made no brand with a sign-up link
 *  - "sign_in_again"      → a first sign-in the door can't trust: the Auth account was deleted
 *                           (it held nothing of ours yet) and the person must sign in again
 *  - "address_updated"    → moved a renamed Google admin to their new address. Firebase treats
 *                           an email change as a major account change and revokes the account's
 *                           tokens (this sign-in's too, and every other device's session), so a
 *                           refresh can't carry on: the client signs out and the admin signs in
 *                           with Google once more, which then passes as an ordinary sign-in
 *  - "needs_refresh"      → just minted claims; the client must refresh its ID token and call
 *                           again so the new token carries the claims
 *  - "ready"              → the token already has tenant_id+region; create the session
 *  - "not_set_up"         → an allowed account with no tenant yet, and no
 *                           ADMIN_BOOTSTRAP_TENANT_ID to put it in (the deployment
 *                           hasn't named its first workspace)
 *  - { stoppedBrand }     → the account's own brand is stopped (its name, for the stopped page)
 *  - "brand_unreadable"   → that brand couldn't be read, so nobody gets in on a guess: try again
 *  - "name_your_brand"    → a newcomer on no list, with a sign-up link that is open: no session until
 *                           they have made their brand (startBrand)
 *  - "link_closed"        → a newcomer on no list, whose link isn't open
 *  - "link_unreadable"    → whether it is open couldn't be read: try again
 *
 * Four questions, in this order (Work task 81):
 *  1. On the admin list? In, as before: a sign-up link plays no part.
 *  2. Made a brand with a sign-up link? Into that brand and no other (offTheList), whatever the
 *     switch says now.
 *  3. New here, with a link that is open? They name their brand.
 *  4. None of these? Not let in. That includes someone taken off the admin list who has a link.
 *
 * The account's own brand is read only when it isn't the main one, which can't be stopped or
 * deleted: one read, and only when someone signs in. A deleted brand's account is "forbidden".
 *
 * The door also remembers each account's Google account id (the `google_id` claim): the
 * bootstrap records it, and a Google sign-in on an account set up before that merges it in. It
 * is what tells a renamed Google address (same id) from someone else's Google account.
 *
 * The local emulator runs the same checks: the seeded demo admin is verified, has its claims,
 * and has password and Google sign-in linked for its own address (src/lib/dev/seedAdmin.ts).
 */
export async function ensureAdminAccess(idToken: string, now: number = Date.now(), signupLink?: unknown): Promise<AdminAccess> {
  try {
    return await askDoor(idToken, now, signupLink);
  } catch (err) {
    if (err instanceof CouldNotCheck) return err.answer;
    throw err;
  }
}

/** One of the door's questions couldn't be answered, so nobody gets in and nothing is made. */
class CouldNotCheck extends Error {
  constructor(readonly answer: "brand_unreadable" | "link_unreadable") {
    super(answer);
  }
}

/** Ask the registry, or say it couldn't be asked: logged once, with a code and the address's domain only. */
async function check<T>(answer: CouldNotCheck["answer"], who: { provider: string; email?: string }, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    logAuthEvent(`auth_${answer}`, "registry_read_failed", who.provider, who.email, { errorCode: String((err as { code?: unknown } | null)?.code ?? "unknown") });
    throw new CouldNotCheck(answer);
  }
}

async function askDoor(idToken: string, now: number, signupLink: unknown): Promise<AdminAccess> {
  const auth = adminAuth();
  let decoded: DecodedIdToken;
  try {
    decoded = await auth.verifyIdToken(idToken, true);
  } catch (err) {
    const stopped = await stoppedSinceSignIn(idToken, err);
    if (stopped) return stopped;
    throw err;
  }
  const account = await auth.getUser(decoded.uid);
  // AUTHENTICATION: which sign-ins the door trusts at all (rules 2 and 4).
  let verdict = judgeSignIn({ token: decoded, account, now });
  // An account that made a brand passed here then, though its claims may not say so yet. Never remove
  // it: the brand would have nobody.
  if (verdict.kind === "remove") {
    const who = { provider: verdict.provider, email: account.email };
    if (await check("brand_unreadable", who, () => signupBrandIdOf(decoded.uid))) verdict = judgeSignIn({ token: decoded, account, madeBrand: true, now });
  }
  if (verdict.kind === "remove") {
    // Remove only an account whose address could get in. Someone on no list who signs in again
    // later fails rule 4 too, but their account can never hold anything of ours: refuse it as
    // before, without deleting it or counting it as a removal (the alert watches removals).
    const could = isAllowedAdmin(decoded.email, decoded.hd as string | undefined, verdict.provider);
    if (could === "google_only") return "google_only";
    if (could !== "allowed") {
      const start = await mayStart(decoded.uid, account, verdict.provider, signupLink);
      if (start !== "name_your_brand") return start;
    }
    await removeAccount(decoded.uid, account.email, verdict);
    return "sign_in_again";
  }
  if (verdict.kind === "refuse") {
    if (verdict.reason === "trojan" || verdict.reason === "provider_email_changed") {
      logAuthEvent("auth_sign_in_refused", verdict.reason, verdict.provider, account.email);
    }
    return verdict.reason === "email_not_verified" && verdict.provider === "password"
      ? "email_not_verified"
      : "forbidden";
  }
  if (verdict.renamedEmail !== undefined) {
    return moveToRenamedAddress(decoded.uid, account.email, verdict.renamedEmail, decoded.hd as string | undefined);
  }
  // AUTHORIZATION: which tenant/role this verified identity gets.
  const listed = isAllowedAdmin(decoded.email, decoded.hd as string | undefined, verdict.provider);
  // On no list, "self_serve" included: that seam is for anyone starting a brand with no link, which
  // doesn't exist yet (isSelfServeSignupOpen is false until it ships). Or on the domain list, with a
  // password. Nobody from here on is ever put in the main brand.
  if (listed !== "allowed") return offTheList(decoded, account, verdict, listed === "google_only", signupLink);
  if (!decoded.tenant_id || !decoded.region) {
    // Set since this sign-in's token was made, as a founder's are when somebody lists them later: the
    // token only needs refreshing. Never written over.
    if (account.customClaims?.tenant_id && account.customClaims.region) return "needs_refresh";
    // The tenant a first-time admin joins. No default: a deployment names its own.
    const tenantId = process.env.ADMIN_BOOTSTRAP_TENANT_ID?.trim();
    if (!tenantId) return "not_set_up";
    const googleId = googleIdAtBootstrap(account);
    await auth.setCustomUserClaims(decoded.uid, {
      tenant_id: tenantId,
      region: process.env.ADMIN_BOOTSTRAP_REGION ?? "us",
      role: "admin",
      ...(googleId === null ? {} : { [GOOGLE_ID_CLAIM]: googleId }),
    });
    return "needs_refresh";
  }
  const brand = await check("brand_unreadable", { provider: verdict.provider, email: account.email }, () => ownBrand(decoded.tenant_id as string));
  if (brand === "gone") return "forbidden";
  if (brand !== "open") return brand;
  await backfillGoogleId(decoded.uid, account, googleIdToBackfill(decoded, account, verdict));
  return "ready";
}

/** How an account's own brand stands. The main brand is always open, unread. Throws when the registry can't be read. */
async function ownBrand(tenantId: string): Promise<"open" | "gone" | StoppedBrand> {
  if (isMainBrand(tenantId)) return "open";
  const brand = await getTenantById(tenantId);
  if (!brand) return "gone";
  return isStoppedBrand(brand) ? { stoppedBrand: brand.tenantName } : "open";
}

/**
 * Someone the admin list doesn't let in (Work task 81). The brand they made with a sign-up link and no
 * other, whatever their claims name; or, for a newcomer with a link that is open, Name your brand.
 * `googleOnly` when the domain list would let them in through Google: a password opens their own brand
 * all the same, since listing a domain takes nobody's brand away, and nothing else.
 */
async function offTheList(decoded: DecodedIdToken, account: UserRecord, verdict: Extract<TrustVerdict, { kind: "pass" }>, googleOnly: boolean, signupLink: unknown): Promise<AdminAccess> {
  const theirs = () =>
    check("brand_unreadable", { provider: verdict.provider, email: account.email }, async () => {
      const id = await signupBrandIdOf(decoded.uid);
      return id ? getTenantById(id) : null;
    });
  let brand = await theirs();
  if (!brand) {
    if (googleOnly) return "google_only";
    const start = await mayStart(decoded.uid, account, verdict.provider, signupLink);
    // They may stop here and come back tomorrow, when Google's having made the account just now no
    // longer explains it. The Google account that did is what will.
    if (start === "name_your_brand") await backfillGoogleId(decoded.uid, account, googleIdToBackfill(decoded, account, verdict));
    // Pressed twice, the first press may have made their brand since that look, and used the last place.
    if (start !== "name_your_brand" && signupLink) brand = await theirs();
    if (!brand) return start;
  }
  if (isStoppedBrand(brand)) return { stoppedBrand: brand.tenantName };
  if (decoded.tenant_id === brand.id && decoded.region) {
    await backfillGoogleId(decoded.uid, account, googleIdToBackfill(decoded, account, verdict));
    return "ready";
  }
  const claims = account.customClaims ?? {};
  if (claims.tenant_id !== brand.id || !claims.region) {
    const googleId = googleIdAtBootstrap(account);
    await adminAuth().setCustomUserClaims(decoded.uid, {
      ...claims,
      tenant_id: brand.id,
      region: brand.region,
      role: "admin",
      ...(googleId === null ? {} : { [GOOGLE_ID_CLAIM]: googleId }),
    });
  }
  return "needs_refresh";
}

/**
 * Make the brand a newcomer named (POST /api/start/brand). The door is asked again first, so it is only
 * for somebody it would ask to name one: anybody else gets the door's own answer, and nothing is made.
 * The brand's id once it is there, also when another tab made it a moment ago. It signs nobody in: the
 * client asks the door next, which finds the brand and puts it on their account.
 */
export async function startBrand(idToken: string, signupLink: unknown, brand: Pick<SignupBrand, "name" | "rootDomain" | "region" | "making">, now: number = Date.now()): Promise<AdminAccess | { brandId: string } | "not_made"> {
  const access = await ensureAdminAccess(idToken, now, signupLink);
  if (access !== "name_your_brand") return access;
  const { uid } = await adminAuth().verifyIdToken(idToken);
  try {
    const made = await makeSignupBrand({ ...brand, token: signupLink, accountId: uid, terms: legalVersion("terms"), privacy: legalVersion("privacy") }, undefined, now);
    return made.ok ? { brandId: made.tenantId } : "link_closed";
  } catch (err) {
    console.error("[start] brand_not_made", { code: String((err as { code?: unknown } | null)?.code ?? "unknown") });
    return "not_made";
  }
}

/** What a sign-up link does for an account on no list and with no brand: askSignupLink, in the door's own answers. */
async function mayStart(uid: string, account: UserRecord, provider: string, signupLink: unknown): Promise<"name_your_brand" | "link_closed" | "forbidden"> {
  const asked = await check("link_unreadable", { provider, email: account.email }, () => askSignupLink(signupLink, { uid, customClaims: account.customClaims }));
  return ({ start: "name_your_brand", closed: "link_closed", no: "forbidden" } as const)[asked];
}

/** Firebase's answer for a sign-in, or a session cookie, that was revoked. */
const REVOKED: ReadonlySet<unknown> = new Set(["auth/id-token-revoked", "auth/session-cookie-revoked"]);

/**
 * Stopping a brand signs its people out, so a page one of them left open comes back here with a
 * sign-in revoked a moment ago. Tell them their brand is stopped rather than that their session ran
 * out. Firebase answers "revoked" only for a token it signed that hasn't expired, so its claims can
 * be read. Never a session: anything else keeps the refusal it already had.
 */
async function stoppedSinceSignIn(token: string, err: unknown): Promise<StoppedBrand | null> {
  if (!REVOKED.has((err as { code?: unknown } | null)?.code)) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { tenant_id?: unknown };
    if (typeof claims.tenant_id !== "string") return null;
    const brand = await ownBrand(claims.tenant_id);
    return typeof brand === "object" ? brand : null;
  } catch {
    return null;
  }
}

/**
 * An established admin whose Google address was renamed (same Google account id, judged in
 * ./trust.ts): check the NEW address against the admin lists, then move the account to it. A founder
 * is on none before or after: the brand they made is what lets them keep their account. Moving
 * the email revokes the account's tokens (Firebase moves tokensValidAfterTime), so this sign-in
 * can't be refreshed into a session: the answer is "address_updated", and the admin's next Google
 * sign-in carries the new address and gets in. Not allowed, or another account already has the
 * address: refused, and nothing changes. Logs carry the old and new domains only.
 */
async function moveToRenamedAddress(
  uid: string,
  oldEmail: string | undefined,
  newEmail: string,
  hostedDomain: string | undefined,
): Promise<AdminAccess> {
  if (isAllowedAdmin(newEmail, hostedDomain, "google.com") !== "allowed") {
    if (!(await check("brand_unreadable", { provider: "google.com", email: oldEmail }, () => signupBrandIdOf(uid)))) return "forbidden";
  }
  const domains = { newEmailDomain: emailDomain(newEmail) };
  try {
    await adminAuth().updateUser(uid, { email: newEmail, emailVerified: true });
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (code === "auth/email-already-exists") {
      logAuthEvent("auth_google_rename_conflict", "email_already_exists", "google.com", oldEmail, domains);
      return "forbidden";
    }
    logAuthEvent("auth_google_rename_failed", "update_failed", "google.com", oldEmail, {
      ...domains,
      errorCode: typeof code === "string" ? code : "unknown",
    });
    throw err;
  }
  logAuthEvent("auth_google_address_renamed", "same_google_account", "google.com", oldEmail, domains);
  return "address_updated";
}

/**
 * Record the Google account id on an account set up before the door recorded one, merged into
 * its claims (none dropped). The door reads it from the account, so no token refresh is needed.
 * A failure doesn't keep the admin out: the next Google sign-in tries again.
 */
async function backfillGoogleId(uid: string, account: AccountFacts, googleId: string | null): Promise<void> {
  if (googleId === null) return;
  try {
    await adminAuth().setCustomUserClaims(uid, { ...(account.customClaims ?? {}), [GOOGLE_ID_CLAIM]: googleId });
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    logAuthEvent("auth_google_id_record_failed", "set_claims_failed", "google.com", account.email, {
      errorCode: typeof code === "string" ? code : "unknown",
    });
  }
}

/**
 * Rule 4: delete an Auth account the door can't trust on its first sign-in. It holds no
 * claims and no data of ours yet, and deleting (not cleaning) it is what stops any code
 * a squatter saved for it from working later.
 */
async function removeAccount(
  uid: string,
  email: string | undefined,
  verdict: Extract<TrustVerdict, { kind: "remove" }>,
): Promise<void> {
  try {
    await adminAuth().deleteUser(uid);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    // Already gone (a second door call for the same sign-in got there first): removed all the same.
    if (code !== "auth/user-not-found") {
      logAuthEvent("auth_account_remove_failed", verdict.reason, verdict.provider, email, {
        errorCode: typeof code === "string" ? code : "unknown",
      });
      throw err;
    }
  }
  logAuthEvent("auth_account_removed", verdict.reason, verdict.provider, email, {
    accountAgeSeconds: verdict.accountAgeSeconds,
  });
}

/**
 * One structured line for Cloud Logging (a JSON line becomes jsonPayload, so an alert can
 * match `jsonPayload.event`). Carries the address's domain only, never the address.
 */
function logAuthEvent(
  event: string,
  reason: string,
  provider: string,
  email: string | undefined,
  extra: Record<string, unknown> = {},
): void {
  console.warn(
    JSON.stringify({
      severity: "WARNING",
      message: `[auth] ${event}`,
      event,
      reason,
      provider,
      emailDomain: emailDomain(email),
      ...extra,
    }),
  );
}

/**
 * Sign out everywhere: revoke every refresh token the account holds. Every session cookie
 * minted before now then fails verifySessionCookie(checkRevoked), and every device must
 * sign in again. The caller clears this browser's cookies with destroySession.
 */
export async function revokeAllSessions(uid: string): Promise<void> {
  await adminAuth().revokeRefreshTokens(uid);
}

/** Whether this server is behind https, where cookies are Secure and can have `__Host-` names. */
const isSecure = () => process.env.NODE_ENV === "production";

/** The flags every admin cookie carries. With no `domain`: a `__Host-` name is refused with one. */
function adminCookieFlags() {
  return { httpOnly: true, secure: isSecure(), sameSite: "lax" as const, path: "/" };
}

const nameOf = (c: AdminCookie) => (isSecure() ? c.host : c.plain);

function readCookie(jar: CookieJar, c: AdminCookie): string | undefined {
  return jar.get(nameOf(c))?.value;
}

/** Set a cookie for SESSION_TTL_MS. */
function writeCookie(jar: CookieJar, c: AdminCookie, value: string): void {
  jar.set(nameOf(c), value, { ...adminCookieFlags(), maxAge: SESSION_TTL_MS / 1000 });
}

/**
 * Clear a cookie. `jar.delete(name)` alone sends no Secure, and a browser ignores that for a
 * `__Host-` name: the cookie would stay, and the person would still be signed in. So the flags go
 * too, without maxAge, which would win over the past date that does the clearing.
 */
function dropCookie(jar: CookieJar, c: AdminCookie): void {
  jar.delete({ name: nameOf(c), ...adminCookieFlags() });
}

/**
 * Exchange a freshly-minted ID token for a long-lived session cookie. The brand chosen gets the same
 * life again: a page renews its session for as long as it is open, and a switch that ran out by itself
 * meant that a page of that brand was answered from their own, and saved there. A brand a Sign in again
 * kept (destroySession) stays only when the same account signs back in; anyone else, or a token whose
 * account can't be read, starts at home.
 *
 * `startedOver`: there was neither a session nor a brand chosen here, so a page left open for longer
 * than both last has to open its own again.
 */
export async function createSession(idToken: string): Promise<{ startedOver: boolean }> {
  const jar = await cookies();
  let active = readCookie(jar, ACTIVE_TENANT_COOKIE);
  const startedOver = !active && !readCookie(jar, SESSION_COOKIE);
  const keptFor = readCookie(jar, BRAND_KEPT_FOR_COOKIE);
  if (keptFor !== undefined) {
    const uid = await adminAuth()
      .verifyIdToken(idToken)
      .then((d) => d.uid, () => null);
    if (uid === null || uid !== keptFor) {
      // Not the account that kept it: drop both now, which is safe even if this sign in fails.
      dropCookie(jar, ACTIVE_TENANT_COOKIE);
      dropCookie(jar, BRAND_KEPT_FOR_COOKIE);
      active = undefined;
    }
  }
  const cookie = await adminAuth().createSessionCookie(idToken, {
    expiresIn: SESSION_TTL_MS,
  });
  writeCookie(jar, SESSION_COOKIE, cookie);
  if (active) writeCookie(jar, ACTIVE_TENANT_COOKIE, active);
  // The same account is signed in again: the brand is theirs now. Only now, so a sign in that
  // failed above still ties the kept brand to its account for the next try.
  if (keptFor !== undefined) dropCookie(jar, BRAND_KEPT_FOR_COOKIE);
  return { startedOver };
}

/**
 * Sign this browser out. The brand chosen resets too, so the next session starts at home, unless
 * `keepBrandFor` names the account signing out: Sign in again (a fresh sign in to make a key) then
 * keeps the brand for that account only, and createSession drops it if anyone else signs in. Even
 * kept, the cookie stays a candidate that getAdminContext re-authorizes on every request.
 */
export async function destroySession(o: { keepBrandFor?: string } = {}): Promise<void> {
  const jar = await cookies();
  dropCookie(jar, SESSION_COOKIE);
  const active = readCookie(jar, ACTIVE_TENANT_COOKIE);
  if (o.keepBrandFor && active) {
    // A fresh life for both, so the brand can't lapse between signing out and back in.
    writeCookie(jar, ACTIVE_TENANT_COOKIE, active);
    writeCookie(jar, BRAND_KEPT_FOR_COOKIE, o.keepBrandFor);
    return;
  }
  dropCookie(jar, ACTIVE_TENANT_COOKIE);
  dropCookie(jar, BRAND_KEPT_FOR_COOKIE);
}

/**
 * Select the active brand for subsequent requests. Carries the SAME cookie
 * flags as the session cookie. The value is only ever a CANDIDATE —
 * getAdminContext re-authorizes it against `tenant_users` on every request, so
 * setting it can never grant access the user doesn't already have.
 */
export async function setActiveTenantCookie(tenantId: string): Promise<void> {
  writeCookie(await cookies(), ACTIVE_TENANT_COOKIE, tenantId);
}

export async function clearActiveTenantCookie(): Promise<void> {
  dropCookie(await cookies(), ACTIVE_TENANT_COOKIE);
}

/**
 * The HOME admin context straight from the verified session-cookie claims —
 * BEFORE any active-brand override. This is the user's base tenant; switching is
 * authorized relative to it, and the home tenant itself needs no membership row.
 * Most code wants getAdminContext() (the effective, post-override context).
 */
export async function getHomeAdminContext(): Promise<TenantContext | null> {
  const session = readCookie(await cookies(), SESSION_COOKIE);
  if (!session) return null;
  try {
    return homeOf(await adminAuth().verifySessionCookie(session, true));
  } catch {
    return null; // expired/invalid/revoked, or missing tenant_id/region claims
  }
}

/** The home context a verified session's claims name. Throws when they name no brand or region. */
function homeOf(decoded: DecodedIdToken): TenantContext {
  const claims: VerifiedClaims = {
    uid: decoded.uid,
    tenant_id: decoded.tenant_id as string | undefined,
    region: decoded.region as Region | undefined,
    role: decoded.role as TenantRole | undefined,
    email: decoded.email,
    emailVerified: decoded.email_verified,
  };
  return tenantContextFromClaims(claims);
}

/**
 * The closed brand this browser had open, for /login. A link on a page left open, a reload or a
 * bookmark comes there, and is told which it is:
 * - their own brand was stopped, and the session Stop revoked with it;
 * - a brand they had switched to was stopped or deleted. Their session still works, and nothing is
 *   answered with it until they go to their own brand, which drops the switch.
 * Null for everything else, and then it is the sign-in page: no session, one that ran out, a brand
 * that is open, or one that can't be read. Never a way in.
 */
export async function closedBrandHere(): Promise<ClosedBrand | null> {
  const jar = await cookies();
  const session = readCookie(jar, SESSION_COOKIE);
  if (!session) return null;
  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth().verifySessionCookie(session, true);
  } catch (err) {
    const stopped = await stoppedSinceSignIn(session, err);
    return stopped && { brand: stopped.stoppedBrand, own: null };
  }
  try {
    await resolveActiveTenant(homeOf(decoded), readCookie(jar, ACTIVE_TENANT_COOKIE));
    return null;
  } catch (err) {
    if (!(err instanceof ActiveBrandClosedError)) return null;
    const id = decoded.tenant_id as string;
    const own = await getTenantById(id).catch(() => null);
    return { brand: err.brandName, own: { id, name: own?.tenantName ?? null } };
  }
}

/** Whether the brand this browser had switched to is closed, for a page that has just had its session renewed. */
export async function switchedBrandClosed(): Promise<boolean> {
  if (!readCookie(await cookies(), ACTIVE_TENANT_COOKIE)) return false;
  return Boolean((await closedBrandHere())?.own);
}

/**
 * When the signed in person last signed in: `auth_time` from the verified session cookie (the
 * sign in the session was made from, not the session's own age), with whose session it is. Null
 * when there is no session, or it doesn't verify. Making a Work key asks for a sign in in the last
 * 10 minutes (K's Work slice, plan decision 6), since a key can last a year against a 5 day session.
 */
export async function sessionSignedInAt(): Promise<{ userId: string; at: Date } | null> {
  const session = readCookie(await cookies(), SESSION_COOKIE);
  if (!session) return null;
  try {
    const decoded = await adminAuth().verifySessionCookie(session, true);
    if (typeof decoded.auth_time !== "number" || !Number.isFinite(decoded.auth_time)) return null;
    return { userId: decoded.uid, at: new Date(decoded.auth_time * 1000) };
  } catch {
    return null; // expired/invalid/revoked
  }
}

/**
 * For Sign in with YouGrow's page and its Allow (website builder 9), from ONE verification of the
 * session: the person's home context, when they last signed in (`auth_time`, as sessionSignedInAt
 * reads it), and the context in `brandId` when they may open that brand, checked as a brand switch
 * is (resolveActiveTenant: their home brand, or a membership of a brand that is open).
 * `ctx` is null for no brand, a brand they can't open, or a registry error: never their home brand
 * in place of the one asked for. Null with no session, or one that doesn't verify. Never reads or
 * sets the active brand cookie: picking a brand for an app doesn't switch the person's own.
 */
export async function adminContextForBrand(
  brandId: string | null,
): Promise<{ home: TenantContext; ctx: TenantContext | null; signedInAt: Date } | null> {
  const session = readCookie(await cookies(), SESSION_COOKIE);
  if (!session) return null;
  let home: TenantContext;
  let signedInAt: Date;
  try {
    const decoded = await adminAuth().verifySessionCookie(session, true);
    if (typeof decoded.auth_time !== "number" || !Number.isFinite(decoded.auth_time)) return null;
    signedInAt = new Date(decoded.auth_time * 1000);
    home = homeOf(decoded);
  } catch {
    return null; // expired/invalid/revoked, or missing tenant_id/region claims
  }
  if (!brandId) return { home, ctx: null, signedInAt };
  try {
    const ctx = await resolveActiveTenant(home, brandId);
    return { home, ctx: ctx.tenantId === brandId ? ctx : null, signedInAt };
  } catch {
    return { home, ctx: null, signedInAt };
  }
}

/**
 * The EFFECTIVE context plus the home tenant id, from a SINGLE session
 * verification. The admin layout needs both: the effective (post-override)
 * context to scope the page, and the home tenant id so the brand switcher always
 * lists the user's home brand (which has no tenant_users membership row and so
 * would otherwise disappear once they switch away from it).
 */
export async function getAdminContextWithHome(): Promise<
  { ctx: TenantContext; homeTenantId: string; homeRole: TenantRole | undefined } | null
> {
  const home = await getHomeAdminContext();
  if (!home) return null;
  const active = readCookie(await cookies(), ACTIVE_TENANT_COOKIE);
  // resolveActiveTenant returns `home` cleanly when there's no cookie / it names
  // the home tenant (no read) and when it names somebody else's brand. It THROWS
  // when the brand they switched to was stopped or deleted, and on a genuine
  // registry error — which, by construction, happens only for a SWITCHED session.
  // Silently returning `home` there would operate under the wrong tenant/region
  // (a wrong-tenant write risk), so fail closed (null → /login) instead. /login
  // says which it is (closedBrandHere).
  try {
    const ctx = await resolveActiveTenant(home, active);
    // The home brand's role is the verified claims' (it has no tenant_users row): organisation
    // checks need it for the home brand even while another brand is active (isBrandAdminLive).
    return { ctx, homeTenantId: home.tenantId, homeRole: home.role };
  } catch {
    return null;
  }
}

/**
 * The authenticated admin's EFFECTIVE TenantContext — the home context with the
 * active-brand override applied. Null if not signed in.
 */
export async function getAdminContext(): Promise<TenantContext | null> {
  return (await getAdminContextWithHome())?.ctx ?? null;
}

/** Require a signed-in admin; redirect to /login otherwise. */
export async function requireAdminContext(): Promise<TenantContext> {
  const ctx = await getAdminContext();
  if (!ctx) redirect("/login");
  return ctx;
}
