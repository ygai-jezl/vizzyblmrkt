import { removeFromRequest, saveFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Save a skill's words as its next version (anyone in the brand). The version in use stays. */
export async function PUT(req: Request, { params }: RouteParams) {
  return saveFromRequest(req, (await params).skillId);
}

/** Remove a skill with every version: an admin, or the member who wrote it while it was never on. */
export async function DELETE(req: Request, { params }: RouteParams) {
  return removeFromRequest(req, (await params).skillId);
}
