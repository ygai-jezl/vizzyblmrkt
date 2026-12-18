import { handleDeletePagePicture } from "@/lib/sites/pages/pictureAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Delete a page picture, refused while a page uses it (SITES_FULL_EDITOR_ENABLED). Admins only. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleDeletePagePicture(req, (await params).id);
}
