import { handleWorkRead } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: whoami (the key, its person and what it sees). */
export async function GET(req: Request) {
  return handleWorkRead(req, "whoami", {});
}
