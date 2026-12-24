import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { AiDraft } from "@/lib/types/lifecycle";
import { escapeHtml } from "@/lib/email/emailRender";
import { zodReason } from "@/lib/connect/protocol";
import { AI_LINE_MARKER } from "./drafts";
import { validateAiLine, validateAiSubject } from "./insightValidator";
import { isPersonViewEnabled } from "@/lib/audience/flags";
import { personHref } from "@/lib/audience/paths";
import { countStamped, lineDecisionSignal } from "@/lib/loops/decisions";
import { keepPick, pickHash } from "@/lib/loops/picks/keep";
import type { LinePick } from "@/lib/types/loopPicks";

/**
 * The Approvals queue for AI lines: what's waiting (soonest send first), what
 * was decided, and the decisions themselves. Decisions are admin-only, name the
 * `draftVersion` they saw (409 if it moved), and close 15 minutes before the
 * send. An edited line is re-validated (422 with the reasons if it fails).
 */

export type ApiResult = { status: number; body: unknown };

const ok = (body: unknown, status = 200): ApiResult => ({ status, body });
const fail = (status: number, error: string, detail?: unknown): ApiResult => ({
  status,
  body: detail === undefined ? { error } : { error, detail },
});

const DECIDABLE: ReadonlyArray<AiDraft["status"]> = ["awaiting_approval", "approved", "use_fallback", "skipped"];

export function renderPreview(d: Pick<AiDraft, "previewHtml" | "aiLine">): string | null {
  if (!d.previewHtml) return null;
  return d.previewHtml.split(AI_LINE_MARKER).join(escapeHtml(d.aiLine ?? ""));
}

async function view(ctx: TenantContext, drafts: AiDraft[], nowMs: number, db?: FirestoreLike) {
  const repo = forTenant(ctx, db);
  const journeyIds = [...new Set(drafts.map((d) => d.journeyId))];
  const userIds = [...new Set(drafts.map((d) => d.productUserId))];
  const [journeys, users] = await Promise.all([
    Promise.all(journeyIds.map((id) => repo.lifecycleJourneys.getById(id))),
    Promise.all(userIds.map((id) => repo.productUsers.getById(id))),
  ]);
  const personView = isPersonViewEnabled();
  const jName = new Map(journeys.flatMap((j) => (j ? [[j.id, j.name] as const] : [])));
  const uById = new Map(users.flatMap((u) => (u ? [[u.id, u] as const] : [])));
  return drafts.map((d) => {
    const u = uById.get(d.productUserId);
    return {
      id: d.id,
      journeyId: d.journeyId,
      journeyName: jName.get(d.journeyId) ?? null,
      enrolmentId: d.enrolmentId,
      itemLabel: d.itemLabel,
      externalUserId: d.externalUserId,
      user: u ? { email: u.email ?? null, firstName: u.firstName ?? null } : null,
      // Their page, where the person view is on, and whether their approved plan steered this line.
      personHref: personView && u?.status === "active" ? personHref(d.productUserId) : null,
      planned: Boolean(d.planAt),
      status: d.status,
      requireApproval: d.requireApproval,
      sendAt: d.sendAt,
      approvalDeadline: d.approvalDeadline,
      closed: nowMs > Date.parse(d.approvalDeadline),
      insightSentence: d.insightSentence ?? null,
      aiLine: d.aiLine ?? null,
      subjectVariant: d.subjectVariant ?? null,
      standardSubject: d.standardSubject ?? null,
      factsSnapshot: d.factsSnapshot,
      allowedTerms: d.allowedTerms,
      attestedTerms: d.attestedTerms,
      validationIssues: d.validationIssues,
      fallbackReason: d.fallbackReason ?? null,
      draftVersion: d.draftVersion,
      decidedBy: d.decidedBy ?? null,
      decidedAt: d.decidedAt ?? null,
      usedVersion: d.usedVersion ?? null,
      previewHtml: renderPreview(d),
    };
  });
}

export type ApprovalView = Awaited<ReturnType<typeof view>>[number];

export async function listApprovals(
  ctx: TenantContext,
  opts: { view: "waiting" | "decided" },
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<ApiResult> {
  const repo = forTenant(ctx, db).lifecycleDrafts;
  const drafts =
    opts.view === "waiting"
      ? // Still decidable only: once the window closes the standard version goes out.
        await repo.find({
          where: [
            ["status", "==", "awaiting_approval"],
            ["approvalDeadline", ">", new Date(nowMs).toISOString()],
          ],
          orderBy: [["approvalDeadline", "asc"]],
          limit: 100,
        })
      : await repo.find({
          where: [["status", "in", ["approved", "use_fallback", "skipped", "used"]]],
          orderBy: [["updatedAt", "desc"]],
          limit: 50,
        });
  return ok({ drafts: await view(ctx, drafts, nowMs, db) });
}

/** How many AI lines are waiting for a decision (still decidable) — the sidebar badge. */
export async function countWaitingApprovals(ctx: TenantContext, db?: FirestoreLike, nowMs = Date.now()): Promise<number> {
  return forTenant(ctx, db).lifecycleDrafts.count([
    ["status", "==", "awaiting_approval"],
    ["approvalDeadline", ">", new Date(nowMs).toISOString()],
  ]);
}

const DecideInput = z.object({
  action: z.enum(["approve", "fallback", "skip"]),
  draftVersion: z.number().int().min(1),
  aiLine: z.string().max(400).optional(),
  subjectVariant: z.string().max(120).nullable().optional(),
  attestedTerms: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
});

/**
 * Which journey email a kept answer about an AI line is for (PICKS_KEPT_ENABLED, Work task 54): a hash
 * of the journey, the email's pool and the email, whose own id is unique only inside its pool. Nothing
 * says whose line it was: a draft's id would.
 */
export function emailPickKey(d: Pick<AiDraft, "journeyId" | "poolId" | "itemId">): string {
  return pickHash(d.journeyId, d.poolId, d.itemId);
}

/** What a first decision keeps for that email: the line kept or edited, swapped for the standard version, or the email skipped. */
function linePick(action: z.infer<typeof DecideInput>["action"], signal: "kept" | "edited" | "declined"): LinePick {
  if (action === "approve") return signal === "edited" ? "edited" : "kept";
  return action === "fallback" ? "swapped" : "skipped";
}

export async function decideApproval(
  ctx: TenantContext,
  draftId: string,
  input: unknown,
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<ApiResult> {
  const parsed = DecideInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const repo = forTenant(ctx, db).lifecycleDrafts;
  const draft = await repo.getById(draftId);
  if (!draft) return fail(404, "not_found");
  if (!DECIDABLE.includes(draft.status)) return fail(409, "not_open");
  if (nowMs > Date.parse(draft.approvalDeadline)) return fail(409, "closed");
  if (draft.draftVersion !== parsed.data.draftVersion) return fail(409, "stale");

  const now = new Date(nowMs).toISOString();
  const who = ctx.email ?? ctx.userId ?? "admin";
  let patch: Partial<Omit<AiDraft, "id" | "tenantId">>;
  const { action } = parsed.data;
  if (action === "approve") {
    if (!draft.insightId) return fail(409, "no_insight");
    const line = (parsed.data.aiLine ?? draft.aiLine ?? "").trim();
    const subject = (parsed.data.subjectVariant === undefined ? draft.subjectVariant : parsed.data.subjectVariant)?.trim() || null;
    const attested = parsed.data.attestedTerms ?? draft.attestedTerms;
    const allowed = [...draft.allowedTerms, ...attested];
    const lineCheck = validateAiLine(line, allowed, { language: draft.language });
    if (!lineCheck.ok) return fail(422, "invalid_line", lineCheck.issues);
    if (subject) {
      const subjectCheck = validateAiSubject(subject, allowed, { language: draft.language });
      if (!subjectCheck.ok) return fail(422, "invalid_subject", subjectCheck.issues);
    }
    patch = {
      status: "approved",
      aiLine: line,
      subjectVariant: subject,
      attestedTerms: attested,
      validationIssues: [],
      fallbackReason: null,
    };
  } else if (action === "fallback") {
    patch = { status: "use_fallback", fallbackReason: "staff_choice" };
  } else {
    patch = { status: "skipped", fallbackReason: null };
  }

  // What the line was when this decision claimed it, for the count below.
  let decidedFrom: AiDraft | null = null;
  const done = await repo.claim(draftId, (cur) => {
    if (!(cur.draftVersion === parsed.data.draftVersion && DECIDABLE.includes(cur.status) && nowMs <= Date.parse(cur.approvalDeadline))) return null;
    decidedFrom = cur;
    return { ...patch, decidedBy: who.slice(0, 254), decidedAt: now, draftVersion: cur.draftVersion + 1, updatedAt: now };
  });
  if (!done) return fail(409, "stale");
  // A first decision on a line with a stamp counts kept, edited or declined (learning loops step 5).
  const from = decidedFrom as AiDraft | null;
  const signal = from
    ? lineDecisionSignal(from, action === "approve" ? { action, line: patch.aiLine ?? "", subject: patch.subjectVariant ?? null } : { action })
    : null;
  if (from && signal) {
    await countStamped(ctx, from.made, { [signal]: 1 }, { db });
    await keepPick(ctx, "lifecycle_lines", emailPickKey(from), { picked: linePick(action, signal) }, { db, now: new Date(nowMs) });
  }
  const [shown] = await view(ctx, [done], nowMs, db);
  return ok({ draft: shown });
}
