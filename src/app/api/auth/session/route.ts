import { NextResponse } from "next/server";
import {
  ensureAdminAccess,
  createSession,
  destroySession,
  getHomeAdminContext,
  revokeAllSessions,
  switchedBrandClosed,
} from "@/lib/auth/session";
import { WORKSPACE_NOT_SET_UP_MESSAGE } from "@/lib/auth/accessDenied";
import { sameOriginGuard } from "@/lib/http/sameOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The door (ADR-0014): exchange a Google or password sign-in's ID token for a session cookie.
 * Same-origin requests only, or another site could sign a visitor in to an account they didn't
 * choose (ADR-0052):
 *  - 403 { error: "cross_site_forbidden" | "bad_origin" } from anywhere else, and no cookie
 *  - 400 { error: "missing_id_token" } with no token
 *  - 401 { error: "invalid_id_token" } if the token is bad, expired or revoked
 *  - 403 { error: "access_denied" } if the account isn't an allowed admin, or can't be trusted
 *  - 403 { error: "workspace_not_set_up" } if it is allowed but has no tenant and
 *    ADMIN_BOOTSTRAP_TENANT_ID is unset, so there is nowhere to put it
 *  - 403 { error: "email_not_verified" } for a password account that hasn't confirmed its code
 *  - 403 { error: "google_only" } if it is allowed only through the domain list, but signed in
 *    with a password
 *  - 409 { error: "sign_in_again" } if the door removed the account (an unexplained first
 *    sign-in); the client must sign out of Firebase and sign in again
 *  - 409 { error: "address_updated" } if the door moved a renamed Google admin to their new
 *    address, which revokes this sign-in; the client must sign out of Firebase, and the admin
 *    signs in with Google again
 *  - 403 { error: "brand_stopped", brand } if the account's own brand is stopped, with its name for
 *    the page that says so. Any session this browser still holds is cleared too
 *  - 503 { error: "brand_unreadable" } if that brand couldn't be read: no session, try again
 *  - 200 { nameYourBrand: true } for a newcomer with a sign-up link that is open (`signupLink` in the
 *    body, what the link's address ends with): no session until they have made their brand
 *    (POST /api/start/brand)
 *  - 403 { error: "link_closed" } when their link isn't open, and 503 { error: "link_unreadable" }
 *    when that couldn't be checked: try again
 *  - 200 { needsRefresh: true } on first sign-in: claims were just minted; the
 *    client must force-refresh its ID token and POST again
 *  - 200 { ok: true } + Set-Cookie once the token carries the tenant/role claims. With
 *    `brandClosed: true` when the brand this browser had switched to was stopped or deleted: they are
 *    signed in, and /login says so and takes them to their own
 */
export async function POST(req: Request) {
  const elsewhere = sameOriginGuard(req);
  if (elsewhere) return elsewhere;
  const body = (await req.json().catch(() => null)) as { idToken?: unknown; signupLink?: unknown } | null;
  if (!body?.idToken || typeof body.idToken !== "string") {
    return NextResponse.json({ error: "missing_id_token" }, { status: 400 });
  }
  try {
    const access = await ensureAdminAccess(body.idToken, Date.now(), body.signupLink);
    if (typeof access === "object") {
      await destroySession();
      return NextResponse.json({ error: "brand_stopped", brand: access.stoppedBrand }, { status: 403 });
    }
    switch (access) {
      case "forbidden":
        return NextResponse.json({ error: "access_denied" }, { status: 403 });
      case "not_set_up":
        return NextResponse.json({ error: "workspace_not_set_up", message: WORKSPACE_NOT_SET_UP_MESSAGE }, { status: 403 });
      case "email_not_verified":
        return NextResponse.json({ error: "email_not_verified" }, { status: 403 });
      case "google_only":
        return NextResponse.json({ error: "google_only" }, { status: 403 });
      case "sign_in_again":
        return NextResponse.json({ error: "sign_in_again" }, { status: 409 });
      case "address_updated":
        return NextResponse.json({ error: "address_updated" }, { status: 409 });
      case "brand_unreadable":
      case "link_unreadable":
        return NextResponse.json({ error: access }, { status: 503 });
      case "link_closed":
        return NextResponse.json({ error: "link_closed" }, { status: 403 });
      case "name_your_brand":
        return NextResponse.json({ nameYourBrand: true });
      case "needs_refresh":
        return NextResponse.json({ needsRefresh: true });
      case "ready": {
        await createSession(body.idToken);
        // A page left open in a brand that closed asks here for a new session, and would ask for ever.
        const closed = await switchedBrandClosed().catch(() => false);
        return NextResponse.json({ ok: true, ...(closed ? { brandClosed: true } : {}) });
      }
      default: {
        const unknown: never = access;
        throw new Error(`unknown access ${String(unknown)}`);
      }
    }
  } catch {
    return NextResponse.json({ error: "invalid_id_token" }, { status: 401 });
  }
}

/**
 * Sign out.
 *  - No query: clear this browser's session cookie, and the brand chosen.
 *  - ?keep=brand: the same, but keep the brand chosen for the account signing out, for Sign in
 *    again: when that account signs back in, it comes back to the brand it left. Anyone else
 *    starts at home, and with no valid session this is a plain sign out.
 *  - ?scope=everywhere: needs a valid session (else 401 { error: "unauthorized" }); revokes
 *    every refresh token the account holds, so every device's session stops working, then
 *    clears this browser's cookies. Same-origin requests only.
 *  - Any other scope: 400 { error: "invalid_scope" }; any other keep, or keep with a scope:
 *    400 { error: "invalid_keep" }. Nothing is signed out.
 */
export async function DELETE(req: Request) {
  const query = new URL(req.url).searchParams;
  const scope = query.get("scope");
  const keeps = [...query].filter(([name]) => name === "keep").map(([, value]) => value);
  if (keeps.length > 0) {
    if (keeps.length > 1 || keeps[0] !== "brand" || scope !== null) {
      return NextResponse.json({ error: "invalid_keep" }, { status: 400 });
    }
    const home = await getHomeAdminContext();
    await destroySession(home?.userId ? { keepBrandFor: home.userId } : {});
    return NextResponse.json({ ok: true });
  }
  if (scope === null) {
    await destroySession();
    return NextResponse.json({ ok: true });
  }
  if (scope !== "everywhere") {
    return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  }
  const bad = sameOriginGuard(req);
  if (bad) return bad;
  const home = await getHomeAdminContext();
  if (!home?.userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    await revokeAllSessions(home.userId);
  } catch {
    // Keep this browser signed in so the person can try again: nothing was revoked.
    return NextResponse.json({ error: "sign_out_failed" }, { status: 500 });
  }
  await destroySession();
  return NextResponse.json({ ok: true });
}
