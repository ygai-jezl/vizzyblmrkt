import { adaptFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type RouteParams = { params: Promise<{ skillId: string }> };

/** Ask Vizzy for an adapted draft of the version on screen (anyone in the brand, up to 20 a day). Nothing is saved. */
export async function POST(req: Request, { params }: RouteParams) {
  return adaptFromRequest(req, (await params).skillId);
}
