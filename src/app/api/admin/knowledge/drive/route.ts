import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isContentMatrixTopic } from "@/lib/content/contentMatrix";
import { DRIVE_FILE_ID } from "@/lib/connectors/files";
import { addDriveFile, refreshDriveFile } from "@/lib/knowledge/drive";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { normalizeTags } from "@/lib/knowledge/tags";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";
import { KnowledgeOwnerKind } from "@/lib/types/knowledgeBase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reading, embedding and storing a long file (200 chunks, 3 embedding requests at once) all happen in the request.
export const maxDuration = 120;

/**
 * Add a file picked in Google's Picker to a programme's knowledge, or read one again
 * (KNOWLEDGE_GOOGLE_DRIVE_ENABLED). Only the file's id and the connection come from the browser:
 * its name, kind and text come from Drive. Adding is only for the admin who signed in to the
 * connection, as the Picker is; Refresh is for any admin, through the connection the file was added
 * with. The whole read happens in the request and it answers once the text is stored, so a file
 * that can't be read says why at once (src/lib/knowledge/drive.ts). Nothing runs after the response:
 * on App Hosting an instance gets CPU only while it serves a request. A read whose request stops part
 * way counts as failed after 15 minutes.
 */
const Body = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("add"),
      ownerKind: KnowledgeOwnerKind,
      ownerId: z.string().min(1).max(200),
      connectionId: z.string().regex(DATA_CONNECTION_ID_RE),
      fileId: z.string().regex(DRIVE_FILE_ID),
      topic: z.string().min(1).max(100).nullish(),
      tags: z.array(z.string().max(40)).max(20).optional(),
    })
    .strict(),
  z.object({ op: z.literal("refresh"), ticketId: z.string().min(1).max(100) }).strict(),
]);

export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isKnowledgeDriveEnabled()) return NextResponse.json({ error: "knowledge_drive_disabled" }, { status: 503 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const body = parsed.data;
  if (body.op === "add" && body.topic && !isContentMatrixTopic(body.topic)) return NextResponse.json({ error: "invalid_topic" }, { status: 400 });

  const result =
    body.op === "add"
      ? await addDriveFile(ctx, { ownerKind: body.ownerKind, ownerId: body.ownerId, connectionId: body.connectionId, fileId: body.fileId, topic: body.topic ?? null, tags: normalizeTags(body.tags) })
      : await refreshDriveFile(ctx, body.ticketId);
  return NextResponse.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}
