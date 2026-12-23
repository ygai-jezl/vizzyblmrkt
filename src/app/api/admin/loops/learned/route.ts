import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { learnedGet, learnedPost, type LearnedAnswer } from "@/lib/loops/editLoops/handler";
import { EDIT_LOOPS } from "@/lib/loops/editLoops/registry";
import type { EditLoop } from "@/lib/loops/editLoops/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What an edit loop learned (Work task 55): the card every edit loop shows, by the loop's name.
 * - GET ?loop=<name>, for any member: the card.
 * - POST ?loop=<name> { op, ... }, admins only: Undo, Edit the rules, Forget, Pause and Resume, Keep these
 *   rules and Go back (src/lib/loops/editLoops/handler.ts).
 * The order: the loop on (an unknown loop, or one whose switch is off, doesn't exist: 404), same
 * origin, sign in (401), then the admin role for any change (403). The brand and the member come
 * from the session, never the request.
 */

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const send = (a: LearnedAnswer) => json(a.status, a.body);

/** The loop a request names, when it is on. */
const loopOf = (name: unknown): EditLoop | null => (typeof name === "string" ? (EDIT_LOOPS.find((l) => l.loop === name && l.isOn()) ?? null) : null);

export async function GET(req: Request) {
  const loop = loopOf(new URL(req.url).searchParams.get("loop"));
  if (!loop) return json(404, { error: "not_found" });
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return json(401, { error: "unauthorized" });
  return send(await learnedGet(ctx, loop));
}

export async function POST(req: Request) {
  const loop = loopOf(new URL(req.url).searchParams.get("loop"));
  if (!loop) return json(404, { error: "not_found" });
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return json(401, { error: "unauthorized" });
  if (ctx.role !== "admin") return json(403, { error: "forbidden" });
  return send(await learnedPost(ctx, loop, await req.json().catch(() => null)));
}
