import { handleCopyImageToPagePictures } from "@/lib/sites/pages/pictureAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Copy one of the brand's Images into its page pictures, which are public (SITES_FULL_EDITOR_ENABLED). Admins only. */
export async function POST(req: Request) {
  return handleCopyImageToPagePictures(req);
}
