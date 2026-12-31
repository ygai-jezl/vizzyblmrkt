import { NextResponse } from "next/server";
import { z } from "zod";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { DATA_SIGNAL_ID, DATA_SIGNAL_RULES } from "@/lib/types/dataSignal";
import { isConnectorSignalsEnabled, isSignalCutoffLearningEnabled } from "../flags";
import { keepCutoff, putCutoffBack, takeCutoff, type CutoffAnswered } from "./cutoffs";
import { CUTOFF_WORDS } from "./cutoffWords";
import { dismissSignal, planFromSignal, SUGGESTION_BUSY, type DecideError } from "./review";

/**
 * The two Review decisions on a suggestion from collected numbers (CONNECTOR_SIGNALS_ENABLED):
 * POST /api/admin/data-signals/<signalId>/approve (Plan an article) and .../dismiss. In order: the
 * origin check, the switch (404 while off, as the connector routes answer), sign in and the admin
 * role (integrationsAdmin), then the id (`dsg_` and 24 hex) and the body. The brand is the
 * session's, never the request's.
 *
 * And the brand's own cut offs (SIGNAL_CUTOFF_LEARNING_ENABLED): POST /api/admin/data-signals/cutoffs
 * takes an offer or keeps the number as it is, and DELETE puts YouGrow's own back. The same order.
 * The numbers in the body are only what the person saw: one that no longer stands answers 409.
 */

const PlanBody = z.object({ workspaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional() }).strict();

const STATUS: Record<DecideError, number> = { not_found: 404, changed: 409, no_programme: 409, busy: 503 };
const MESSAGE: Record<DecideError, string> = {
  not_found: "That suggestion isn't there any more.",
  changed: "That suggestion was decided already. Refresh Review to see what is waiting.",
  no_programme: "Choose the programme to write it in, or add one first.",
  busy: SUGGESTION_BUSY,
};
const fail = (e: DecideError) => NextResponse.json({ error: e, message: MESSAGE[e] }, { status: STATUS[e], headers: { "cache-control": "no-store" } });

type Gate = { ok: true; ctx: Parameters<typeof planFromSignal>[0] } | { ok: false; response: Response };

async function gate(req: Request, signalId: string): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isConnectorSignalsEnabled()) return { ok: false, response: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  const admin = await integrationsAdmin(req, { adminOnly: true });
  if (!admin.ok) return { ok: false, response: admin.response };
  if (!DATA_SIGNAL_ID.test(signalId)) return { ok: false, response: NextResponse.json({ error: "invalid_input" }, { status: 400 }) };
  return { ok: true, ctx: admin.ctx };
}

export async function approveRoute(req: Request, signalId: string): Promise<Response> {
  const g = await gate(req, signalId);
  if (!g.ok) return g.response;
  const text = await req.text().catch(() => "");
  let raw: unknown = {};
  try {
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const body = PlanBody.safeParse(raw);
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const r = await planFromSignal(g.ctx, signalId, body.data);
  return r.ok ? NextResponse.json({ ok: true, href: r.value.href }, { headers: { "cache-control": "no-store" } }) : fail(r.error);
}

export async function dismissRoute(req: Request, signalId: string): Promise<Response> {
  const g = await gate(req, signalId);
  if (!g.ok) return g.response;
  const r = await dismissSignal(g.ctx, signalId);
  return r.ok ? NextResponse.json({ ok: true, dismissedUntil: r.value.dismissedUntil }, { headers: { "cache-control": "no-store" } }) : fail(r.error);
}

const Seen = z.number().int().min(1).max(1_000_000);
const AnswerBody = z.object({ rule: z.enum(DATA_SIGNAL_RULES), from: Seen, to: Seen, answer: z.enum(["use", "keep"]) }).strict();
const BackBody = z.object({ rule: z.enum(DATA_SIGNAL_RULES), now: Seen }).strict();

/** The gate of both, then the body, then what is asked. `changed` is what it says when that had moved. */
async function cutoff<T>(req: Request, body: z.ZodType<T>, changed: string, act: (ctx: Parameters<typeof planFromSignal>[0], b: T) => Promise<CutoffAnswered>): Promise<Response> {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isSignalCutoffLearningEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const admin = await integrationsAdmin(req, { adminOnly: true });
  if (!admin.ok) return admin.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const headers = { "cache-control": "no-store" };
  try {
    const r = await act(admin.ctx, parsed.data);
    return r.ok ? NextResponse.json({ ok: true }, { headers }) : NextResponse.json({ error: r.error, message: changed }, { status: 409, headers });
  } catch (err) {
    console.warn("[connectors] answering a cut off failed:", err instanceof Error ? err.name : "error");
    return NextResponse.json({ error: "not_saved", message: CUTOFF_WORDS.failed }, { status: 503, headers });
  }
}

export const answerCutoffRoute = (req: Request): Promise<Response> => cutoff(req, AnswerBody, CUTOFF_WORDS.changed, (ctx, { answer, ...seen }) => (answer === "use" ? takeCutoff(ctx, seen) : keepCutoff(ctx, seen)));
export const cutoffBackRoute = (req: Request): Promise<Response> => cutoff(req, BackBody, CUTOFF_WORDS.changedBack, (ctx, seen) => putCutoffBack(ctx, seen));
