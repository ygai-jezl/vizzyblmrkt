import { isRaiseSlidesExportEnabled } from "@/lib/raise/docs/flags";
import { chartPicture } from "@/lib/raise/docs/slides/chartPicture";
import { openChartToken } from "@/lib/raise/docs/slides/chartToken";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });

/**
 * A chart picture for a Google Slides copy (Save to Google Slides): Google's createImage fetches
 * it once while it fills the file. Public, since Google fetches it with no sign in, but only with a
 * sealed token that names one chart and stops working 15 minutes after the save began
 * (src/lib/raise/docs/slides/chartToken.ts). Anything else, and the switch off, is a plain 404.
 */
export async function GET(_req: Request, { params }: Params) {
  if (!isRaiseSlidesExportEnabled()) return notFound();
  const ref = openChartToken((await params).token);
  if (!ref) return notFound();
  const png = await chartPicture(ref).catch(() => null);
  if (!png) return notFound();
  return new Response(new Uint8Array(png), {
    status: 200,
    headers: {
      "content-type": "image/png",
      "content-length": String(png.length),
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
    },
  });
}
