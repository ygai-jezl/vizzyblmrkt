import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { isConsentWordingEnabled } from "@/lib/consent/flags";
import { saveWordingAnswer, wordingView } from "@/lib/consent/wordingAdmin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const off = () => NextResponse.json({ error: "consent_wording_disabled" }, { status: 503, headers: noStore });
const IDEA_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * What people agree to (CONSENT_WORDING_ENABLED, piece F3): GET the brand's statements and their
 * versions, and with `?idea=<id>` that idea's words. Anyone on the team reads them.
 */
export async function GET(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isConsentWordingEnabled()) return off();
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  const ideaId = new URL(req.url).searchParams.get("idea");
  if (ideaId !== null && !IDEA_ID.test(ideaId)) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const view = await wordingView(ctx, { ideaId });
  if (!view) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  return NextResponse.json(view, { headers: noStore });
}

/**
 * Admins change one statement at a time, each change a new version in Settings › History:
 * `{ key, baseRev, text }` for new words, `{ key: "offers", baseRev, on }` for the offers box, or
 * `{ key, baseRev, reset: true }` for the words before (an idea's: the brand's; the brand's: YouGrow's).
 * `key` is signup, newsletter, offers or idea:<id>. 409 when someone saved since `baseRev`.
 */
export async function PUT(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isConsentWordingEnabled()) return off();
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403, headers: noStore });
  const r = await saveWordingAnswer(ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
