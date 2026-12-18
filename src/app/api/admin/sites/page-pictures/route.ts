import { handleListPagePictures, handleUploadPagePicture } from "@/lib/sites/pages/pictureAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The brand's page pictures (SITES_FULL_EDITOR_ENABLED). Members may look. */
export async function GET(req: Request) {
  return handleListPagePictures(req);
}

/** Upload a page picture (`file` in FormData): stored without its metadata. Admins only. */
export async function POST(req: Request) {
  return handleUploadPagePicture(req);
}
