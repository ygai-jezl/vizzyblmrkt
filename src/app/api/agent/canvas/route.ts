import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isCanvasAuthConfigured,
  tenantContextFromCanvasToken,
  verifyCanvasContext,
} from "@/lib/canvas/auth";
import { canvasKindNames, getCanvasKind } from "@/lib/canvas/registry";
import { countCanvasMade } from "@/lib/canvas/made";
import { learnedFor } from "@/lib/loops/read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Agent canvas authoring endpoint. Vizzy's specialists (Campaign Ops for launch
 * journeys, Lifecycle Ops for connected-product journeys) call this to save a
 * DRAFT. NOT under /admin: there is no admin session here — auth is the signed
 * capability token in `X-Canvas-Context`, minted by the verified admin-chat
 * proxy and echoed back by the agent tool. The tenant scope is reconstructed
 * from the TOKEN, never from the body.
 *
 * Kind-generic: each kind parses its own scope (a launch, or a product
 * connection + journey) and writes its own summary. `action` is limited to
 * "save_draft": this route can never activate or publish anything.
 *
 * Every draft is stamped here (learning loops step 5, 4.1): `canvas.<kind>`, made by Vizzy,
 * handed to the kind to keep on the draft it writes, and counted made once a new draft is saved
 * (`saved: "created"`; a rewrite of one already counted, or nothing new, counts nothing). With
 * LOOPS_ENABLED off the stamp is `{ unstamped: "loops_off" }`, nothing is read or counted, and
 * every draft is written as before.
 */
const Body = z
  .object({
    kind: z.string().min(1),
    brief: z.string().max(4000).optional(),
    action: z.literal("save_draft"),
  })
  .passthrough();

export async function POST(req: Request) {
  if (!isCanvasAuthConfigured()) {
    return NextResponse.json({ error: "canvas_auth_unconfigured" }, { status: 503 });
  }

  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) {
    return NextResponse.json({ error: "unauthorized", reason: verified.error }, { status: 401 });
  }
  const ctx = tenantContextFromCanvasToken(verified.claims);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { kind, brief } = parsed.data;

  const canvasKind = getCanvasKind(kind);
  if (!canvasKind) {
    return NextResponse.json({ error: "unknown_kind", known: canvasKindNames() }, { status: 400 });
  }

  const { stamp: made } = await learnedFor(ctx, `canvas.${canvasKind.kind}`, { by: "vizzy" });
  const outcome = await canvasKind.authorDraft({ ctx, input: parsed.data, brief: brief ?? "", made });
  if (!outcome.ok) {
    return NextResponse.json(
      { error: outcome.error, ...(outcome.issues ? { issues: outcome.issues } : {}) },
      { status: outcome.status },
    );
  }
  // Made counts once per saved record (decision 20): not for a draft already waiting, a person
  // already in People, or Vizzy's new words on a draft it already counted.
  await countCanvasMade(ctx, canvasKind.kind, outcome.saved, made);

  return NextResponse.json({
    ok: true,
    kind,
    id: outcome.id,
    // Kept for the Campaign Ops client, which reads `journeyId`.
    journeyId: outcome.id,
    status: outcome.status,
    url: outcome.url,
    warnings: outcome.warnings,
    summary: outcome.summary,
    card: outcome.card,
    ...(outcome.notBuilt ? { notBuilt: outcome.notBuilt } : {}),
    ...(outcome.skipped?.length ? { skipped: outcome.skipped } : {}),
    ...(outcome.capNotice ? { capNotice: outcome.capNotice } : {}),
  });
}
