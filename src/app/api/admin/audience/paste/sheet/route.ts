import { NextResponse } from "next/server";
import { z } from "zod";
import { DRIVE_FILE_ID } from "@/lib/connectors/files";
import { pasteAdmin } from "@/lib/crm/paste/admin";
import { readPickedSheet } from "@/lib/crm/paste/sheet";
import { sheetErrorText } from "@/lib/crm/paste/sheetErrors";
import { isPickSheetEnabled } from "@/lib/raise/brief/flags";
import { isRateLimited } from "@/lib/tenant";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
/** As a pasted list (the route above): someone reading a long sheet in one sitting, never a script. */
const READ_LIMIT = { prefix: "paste_read", burstLimit: 10, hourlyLimit: 60 };

const Body = z
  .object({
    connectionId: z.string().regex(DATA_CONNECTION_ID_RE),
    fileId: z.string().regex(DRIVE_FILE_ID),
    /** The last row read, by the sheet's own number. 0: from the start. */
    after: z.number().int().min(0).max(10_000_000),
    source: z.string().max(200),
    list: z.object({ listId: z.string().max(40), stage: z.string().max(40).nullable() }).strict().nullable().optional(),
    board: z.object({ stage: z.string().regex(/^opt_[a-z0-9]{8}$/) }).strict().nullable().optional(),
    investors: z.boolean().optional(),
  })
  .strict();

/**
 * Pick a Google Sheet (isPickSheetEnabled), admins only: read the next rows of a sheet picked in
 * Google's Picker into one card waiting in Review, as Paste a list reads pasted ones. It answers what
 * that route answers, with `part`: which rows these were, and how many come after, and with a
 * refusal's words in `message`. Only the file's id and the connection come from the browser, and only
 * an admin's own Google account is read.
 */
export async function POST(req: Request) {
  const gate = await pasteAdmin(req);
  if (!gate.ok) return gate.response;
  const ctx = gate.ctx;
  const answer = (status: number, body: unknown) => NextResponse.json(body, { status, headers: noStore });
  if (!isPickSheetEnabled()) return answer(404, { error: "not_found" });
  if (await isRateLimited(`user:${ctx.tenantId}:${ctx.userId}`, READ_LIMIT)) return answer(429, { error: "rate_limited" });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return answer(400, { error: "invalid_input" });
  try {
    const r = await readPickedSheet(ctx, parsed.data);
    if (!r.ok) return answer(r.status, { error: r.error, message: sheetErrorText(r.error) });
    const { read, part } = r;
    if (read.outcome === "nothing_to_add") return answer(200, { batch: null, skipped: read.skipped, warning: null, part, error: "nothing_to_add" });
    return answer(201, { batch: read.batch, skipped: read.skipped, warning: read.warning, part });
  } catch (err) {
    // A code only: never the sheet's name, a cell or a count of who.
    console.error(`[paste] sheet read failed tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return answer(500, { error: "failed" });
  }
}
