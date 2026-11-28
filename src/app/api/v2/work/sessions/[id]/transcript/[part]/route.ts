import { handleWorkTranscriptPart } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; part: string }> };

/**
 * The hook's second door for a person's Work key (K's Work slice, decision S10): one gzipped part
 * of a coding session's transcript, at most 4 MiB, read as a stream and never whole, scanned again
 * here and kept in the region's bucket. It takes transcript parts and nothing else.
 */
export async function PUT(req: Request, { params }: Params) {
  const { id, part } = await params;
  return handleWorkTranscriptPart(req, id, part);
}
