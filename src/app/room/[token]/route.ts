import { clientIp } from "@/lib/http/clientIp";
import { ROOM_PAGE_HEADERS } from "@/lib/raise/room/pageHtml";
import { roomPage } from "@/lib/raise/room/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * An investor's private room page (RAISE_ROOM_LINKS_ENABLED): /room/r-<24 characters>, no sign in,
 * no app shell and no script. Kept out of search engines and sending no Referer, by header here
 * and in next.config.ts. See src/lib/raise/room/public.ts.
 */

type Ctx = { params: Promise<{ token: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { token } = await params;
  const r = await roomPage(token, { ip: clientIp(req.headers) });
  return new Response(r.html, { status: r.status, headers: ROOM_PAGE_HEADERS });
}

export async function HEAD(req: Request, { params }: Ctx) {
  const { token } = await params;
  const r = await roomPage(token, { ip: clientIp(req.headers) });
  return new Response(null, { status: r.status, headers: ROOM_PAGE_HEADERS });
}
