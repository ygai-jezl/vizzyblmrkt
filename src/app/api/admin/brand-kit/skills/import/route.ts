import { importFromRequest } from "@/lib/brandSkills/importApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Save a brought skill as version 1, off (anyone in the brand). The file is read and checked again here. */
export const POST = (req: Request) => importFromRequest(req);
