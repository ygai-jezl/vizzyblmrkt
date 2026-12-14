import { saveSlidesFromRequest, slidesAdmin } from "@/lib/raise/docs/slides/save";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Creating and filling a Slides file takes several calls to Google.
export const maxDuration = 120;

/** Save to Google Slides: the deck's current version as a new file in the signer's Drive (RAISE_SLIDES_EXPORT_ENABLED). Admins. */
export async function POST(req: Request, { params }: { params: Promise<{ docId: string }> }) {
  const g = await slidesAdmin(req);
  if (!g.ok) return g.response;
  const { docId } = await params;
  return saveSlidesFromRequest(g.ctx, req, docId, await req.json().catch(() => null));
}
