import { createFromRequest, listFromRequest } from "@/lib/brandSkills/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Brand › Skills: the brand's skills, and writing one (anyone in the brand; it starts off). */
export const GET = (req: Request) => listFromRequest(req);
export const POST = (req: Request) => createFromRequest(req);
