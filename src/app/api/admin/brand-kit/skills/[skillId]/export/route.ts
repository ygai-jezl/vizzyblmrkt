import { exportFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Download a skill as a .zip in the open format (?version=, the newest by default; anyone in the brand). */
export async function GET(req: Request, { params }: RouteParams) {
  return exportFromRequest(req, (await params).skillId);
}
