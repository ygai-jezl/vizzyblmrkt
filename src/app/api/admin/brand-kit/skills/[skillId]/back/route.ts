import { goBackFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Go back to an earlier version: a copy of it becomes the newest (anyone in the brand). */
export async function POST(req: Request, { params }: RouteParams) {
  return goBackFromRequest(req, (await params).skillId);
}
