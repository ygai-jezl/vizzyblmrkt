import { NextResponse } from "next/server";
import { forgetReviewCount } from "@/lib/review/summary";
import { isWorkKeysEnabled } from "../flags";
import type { WorkScope } from "../scope";
import type { WorkKeyResult } from "./service";

/**
 * The keys routes' answers (/api/admin/work/keys), as Work's own (src/lib/work/http.ts): never
 * stored by a cache, since a key is shown once, with `{error, message}` on a refusal.
 */

const NO_STORE = { "cache-control": "no-store" };

/** While WORK_KEYS_ENABLED is off the keys routes aren't there: 404, before the session is read. */
export function keysOff(): NextResponse | null {
  return isWorkKeysEnabled() ? null : NextResponse.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
}

export function respondKey<T>(r: WorkKeyResult<T>): NextResponse {
  if (r.ok) return NextResponse.json(r.value, { status: r.status, headers: NO_STORE });
  return NextResponse.json({ error: r.error, message: r.message }, { status: r.status, headers: NO_STORE });
}

/**
 * A key made or revoked: on success the brand's cached Review count is forgotten (a key about to
 * expire is a Review item for its person), so the sidebar shows it on its next poll.
 */
export function respondKeyChanged<T>(scope: WorkScope, r: WorkKeyResult<T>): NextResponse {
  if (r.ok) forgetReviewCount(scope.ctx.tenantId);
  return respondKey(r);
}

