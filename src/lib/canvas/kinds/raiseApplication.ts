import { z } from "zod";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { APPLICATIONS_LIMIT, viewOf } from "@/lib/raise/applications/api";
import { brandFigures, type FigureDeps } from "@/lib/raise/applications/checks";
import { isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { applicationHref } from "@/lib/raise/applications/paths";
import { indexApplicationAfterSave } from "@/lib/raise/applications/search";
import { saveVizzyAnswers, type AppStoreDeps } from "@/lib/raise/applications/store";
import { APPLICATION_QUESTION_ID, RAISE_APPLICATION_ID, RAISE_APPLICATION_LIMITS as L, type ApplicationView } from "@/lib/raise/applications/types";
import { APPLICATION_CARD_WORDS as W } from "@/lib/raise/applications/words";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind } from "../types";

/**
 * The `raise_application` canvas kind (RAISE_APPLICATIONS_ENABLED with VIZZY_RAISE_ENABLED): Vizzy
 * saves its answers to an application's questions from the chat, admins only, each marked as Vizzy's
 * on Content › Raise kit › Applications. An answer a person wrote is never replaced unless the founder
 * asked (`replace`). Each saved answer is checked, as on the page, for a figure that isn't in the
 * brand's decks or numbers, the question's limit, a gap left to fill, dashes and AI tells: warnings
 * only, which Vizzy relays. YouGrow never submits anything. The brand comes from the signed token,
 * so another brand's id is simply not found. Nothing is counted as made: the answers are copied out
 * of YouGrow, so there is no outcome to learn from (its loops line is none).
 */

const Input = z.object({
  scope: z.object({ kind: z.literal("raise_application").optional(), applicationId: z.string().regex(RAISE_APPLICATION_ID) }),
  mode: z.literal("answer"),
  /** The version Vizzy read. */
  baseVersion: z.number().int().min(1),
  answers: z
    .array(z.object({ questionId: z.string().regex(APPLICATION_QUESTION_ID), answer: z.string().trim().min(1).max(L.answer) }).strict())
    .min(1)
    .max(L.answersPerCall),
  /** Only when the founder asked to rewrite an answer a person wrote. */
  replace: z.boolean().optional(),
});

export interface RaiseApplicationDeps extends AppStoreDeps, FigureDeps {
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext) => Promise<boolean>;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });

export function applicationCard(v: ApplicationView): CanvasCard {
  const toCheck = v.questions.filter((q) => q.warnings.length).length;
  return {
    kind: "raise_application",
    id: v.id,
    title: v.name,
    url: applicationHref(v.id),
    stats: [
      { label: W.answered, value: v.answered },
      { label: W.questions, value: v.questions.length },
      { label: "version", value: v.version },
    ],
    warnings: toCheck,
    note: W.note,
    cta: W.cta,
  };
}

export async function authorRaiseApplication({ ctx, input }: CanvasAuthorArgs, deps: RaiseApplicationDeps = {}): Promise<CanvasAuthorOutcome> {
  if (!isVizzyRaiseApplicationsEnabled()) return refused(503, "unavailable");
  // Only admins change applications, as on the page; a token without a role fails closed.
  if (ctx.role !== "admin") return refused(403, "forbidden");
  const parsed = Input.safeParse(input);
  if (!parsed.success) return refused(400, "invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  if (!(await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false))) return refused(403, "not_included");
  if (await (deps.limited ?? ((c) => isRateLimited(`tenant:${c.tenantId}`, APPLICATIONS_LIMIT, { db: deps.db })))(ctx)) return refused(429, "rate_limited");
  const req = parsed.data;
  const id = req.scope.applicationId;
  const r = await saveVizzyAnswers(ctx, id, { baseVersion: req.baseVersion, answers: req.answers, replace: req.replace }, deps);
  if (!r.ok) return refused(r.status, r.error, r.questions ?? (r.version !== undefined ? [`version now: ${r.version}`] : undefined));
  const app = r.value.application;
  const view = viewOf(app, ctx, await brandFigures(ctx, deps));
  if (r.value.saved) indexApplicationAfterSave(ctx, app);
  const saidFor = new Set(req.answers.map((x) => x.questionId));
  // What to check in the answers this call saved, for Vizzy to relay: "Question 3: ...".
  const warnings = view.questions.flatMap((q, i) => (saidFor.has(q.id) ? q.warnings.map((w) => `Question ${i + 1}: ${w.text}`) : []));
  const summary =
    r.value.saved === 0
      ? "Nothing changed: those answers were already saved."
      : `Saved ${r.value.saved} answer${r.value.saved === 1 ? "" : "s"} as version ${app.version}. ${warnings.length ? `${warnings.length} thing${warnings.length === 1 ? "" : "s"} to check.` : "Nothing to check."} The team checks each answer and copies it into the form: YouGrow never submits anything.`;
  return { ok: true, id: app.id, status: "draft", url: applicationHref(app.id), summary, warnings, card: applicationCard(view), saved: "none" };
}

export const raiseApplicationCanvasKind: CanvasKind<"raise_application"> = {
  kind: "raise_application",
  label: "Application",
  authorDraft: (args) => authorRaiseApplication(args),
};

