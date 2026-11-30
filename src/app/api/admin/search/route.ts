import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isSearchEnabled } from "@/lib/search/flags";
import { MAX_QUERY_CHARS, searchBrand } from "@/lib/search/query";
import { dedupeKinds, IndexKindInput, PEOPLE_SEARCH_KINDS, SEARCH_KIND_ALIAS_COUNT, SEARCH_KINDS } from "@/lib/search/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  q: z.string().trim().min(1).max(MAX_QUERY_CHARS),
  kinds: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((k) => k.trim()).filter(Boolean) : []))
    // Today's kinds, or an alias read as one (SEARCH_KIND_ALIASES), each once. A people kind may be
    // named; searchBrand keeps it only for an admin (ADR-0032).
    .pipe(z.array(IndexKindInput).max(SEARCH_KINDS.length + PEOPLE_SEARCH_KINDS.length + SEARCH_KIND_ALIAS_COUNT).transform(dedupeKinds)),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * Search what the signed-in brand wrote, by words and meaning (SEARCH_ENABLED). Any member may
 * search; a connection's searches (ADR-0013) show only when this person may read the connection,
 * and sign-up voice chats (SEARCH_KIND_VOICE_CHAT_ENABLED, ADR-0032) only when they are an admin.
 */
export async function GET(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isSearchEnabled()) return NextResponse.json({ error: "search_disabled" }, { status: 503 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const parsed = QuerySchema.safeParse({
    q: url.searchParams.get("q") ?? "",
    kinds: url.searchParams.get("kinds") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const out = await searchBrand(ctx, parsed.data.q, { kinds: parsed.data.kinds, limit: parsed.data.limit, viewer: { role: ctx.role, uid: ctx.userId ?? "" } });
  if (!out.ok) {
    return out.error === "not_granted"
      ? NextResponse.json({ error: "search_not_granted" }, { status: 403 })
      : NextResponse.json({ error: out.error }, { status: 503 });
  }
  return NextResponse.json(out.result);
}
