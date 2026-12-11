import { clientIp } from "@/lib/http/clientIp";
import { ROOM_PAGE_HEADERS } from "@/lib/raise/room/pageHtml";
import { roomAsk, roomPage, roomPostAllowed } from "@/lib/raise/room/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * An investor's private room page (RAISE_ROOM_LINKS_ENABLED): /room/r-<24 characters>, no sign in,
 * no app shell and no script. Kept out of search engines and sending no Referer, by header here
 * and in next.config.ts. See src/lib/raise/room/public.ts.
 *
 * POST is Ask the room's question box (ROOM_CHAT_ENABLED): a plain form from the page itself,
 * answered, kept and sent back to the page with 303. A link that isn't live answers as GET does.
 */

type Ctx = { params: Promise<{ token: string }> };

/** The note a question post sent the page back with: a short code, nothing else. */
const noteOf = (req: Request) => {
  const n = new URL(req.url).searchParams.get("asked");
  return n && /^[a-z]{1,12}$/.test(n) ? n : null;
};

export async function GET(req: Request, { params }: Ctx) {
  const { token } = await params;
  const r = await roomPage(token, { ip: clientIp(req.headers), note: noteOf(req) });
  return new Response(r.html, { status: r.status, headers: ROOM_PAGE_HEADERS });
}

export async function HEAD(req: Request, { params }: Ctx) {
  const { token } = await params;
  const r = await roomPage(token, { ip: clientIp(req.headers) });
  return new Response(null, { status: r.status, headers: ROOM_PAGE_HEADERS });
}

/** The question box's form: `q`, at most 500 characters once cleaned. */
export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params;
  const form = await req.formData().catch(() => null);
  const q = form?.get("q");
  const r = await roomAsk(token, { question: typeof q === "string" ? q.slice(0, 4000) : "" }, { ip: clientIp(req.headers), sameOrigin: roomPostAllowed(req.headers) });
  if (r.location) return new Response(null, { status: 303, headers: { ...ROOM_PAGE_HEADERS, Location: r.location } });
  return new Response(r.html, { status: r.status, headers: ROOM_PAGE_HEADERS });
}
