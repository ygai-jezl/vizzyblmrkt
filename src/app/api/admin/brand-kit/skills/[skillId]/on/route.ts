import { turnOffFromRequest, turnOnFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ skillId: string }> };

/** Turn on the version the admin read (admins, checked live). */
export async function PUT(req: Request, { params }: RouteParams) {
  return turnOnFromRequest(req, (await params).skillId);
}

/** Turn a skill off, or leave a waiting one off (admins, checked live). */
export async function DELETE(req: Request, { params }: RouteParams) {
  return turnOffFromRequest(req, (await params).skillId);
}
