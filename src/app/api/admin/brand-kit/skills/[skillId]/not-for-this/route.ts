import { notForThisFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Say a skill wasn't right for one Vizzy answer (anyone in the brand). */
export async function POST(req: Request, { params }: RouteParams) {
  return notForThisFromRequest(req, (await params).skillId);
}
