import { declineFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Say no to the waiting version the admin read (admins, checked live). What is on stays on. */
export async function POST(req: Request, { params }: RouteParams) {
  return declineFromRequest(req, (await params).skillId);
}
