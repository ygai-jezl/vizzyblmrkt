import { handleDraftUpload } from "@/lib/sites/built/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Where an editor sends a page it built, as a zip (SITES_HOSTING_ENABLED): with the pass from
 * save_page_draft in the Authorization header, once. It saves the idea's draft and nothing else.
 */
export async function PUT(req: Request) {
  return handleDraftUpload(req);
}
