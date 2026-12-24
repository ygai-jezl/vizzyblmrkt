import { lookFromRequest } from "@/lib/brandSkills/importApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Look inside a skill someone wants to bring in: what it holds and what the check marked. Keeps nothing. */
export const POST = (req: Request) => lookFromRequest(req);
