import { z } from "zod";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { APPLICATIONS_LIMIT, viewOf } from "@/lib/raise/applications/api";
import { brandFigures, type FigureDeps } from "@/lib/raise/applications/checks";
import { CAP_TABLE_SAVE_WAIT_MS, applicationCapOffer, capHoldOf, capLastingLine, capSaveNotice, type CapOfferDeps } from "@/lib/raise/capTable/applications";
import { vizzyActor } from "@/lib/raise/capTable/read";
import { isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { applicationHref } from "@/lib/raise/applications/paths";
import { indexApplicationAfterSave } from "@/lib/raise/applications/search";
import { readApplication, saveVizzyAnswers, type AppStoreDeps, type SkippedQuestion } from "@/lib/raise/applications/store";
import { APPLICATION_QUESTION_ID, RAISE_APPLICATION_ID, RAISE_APPLICATION_LIMITS as L, type ApplicationView } from "@/lib/raise/applications/types";
import { APPLICATION_CARD_WORDS as W, questionNumbers } from "@/lib/raise/applications/words";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind } from "../types";

/**
 * The `raise_application` canvas kind (RAISE_APPLICATIONS_ENABLED with VIZZY_RAISE_ENABLED): Vizzy
 * saves its answers to an application's questions from the chat, admins only, each marked as Vizzy's
 * on Content › Raise kit › Applications. An answer a person wrote is never replaced unless the founder
 * asked (`replace`): without it the other answers still save, and the summary, the card and `skipped`
 * say which questions were left, so Vizzy asks before sending them again. Each saved answer is checked, as on the page, for a figure that isn't in the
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

export interface RaiseApplicationDeps extends AppStoreDeps, FigureDeps, Pick<CapOfferDeps, "capTable" | "capTableDeps"> {
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext) => Promise<boolean>;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });

/** The chat's card: how the application stands, and after a save how many answers it saved and which it left. */
export function applicationCard(v: ApplicationView, save?: { saved: number; skipped: readonly SkippedQuestion[] }): CanvasCard {
  const toCheck = v.questions.filter((q) => q.warnings.length).length;
  return {
    kind: "raise_application",
    id: v.id,
    title: v.name,
    url: applicationHref(v.id),
    stats: [
      ...(save ? [{ label: W.saved, value: save.saved }] : []),
      { label: W.answered, value: v.answered },
      { label: W.questions, value: v.questions.length },
      { label: "version", value: v.version, labelFirst: true },
    ],
    warnings: toCheck,
    note: save?.skipped.length ? W.left(save.saved, save.skipped.map((x) => x.n)) : W.note,
    cta: W.cta,
  };
}

/**
 * What Vizzy relays after a save: how many it saved, which it left and why, and what to check. A save
 * that changed no words but held answers or the name out of brand search (`held`, `nameHeld`) still
 * wrote a version, so it says which, and Vizzy's next save starts from it.
 */
export function savedSummary(saved: number, version: number, skipped: readonly SkippedQuestion[], warnings: number, held = 0, nameHeld = false): string {
  const it = skipped.length === 1 ? "it" : "them";
  const left = skipped.length
    ? ` Left ${questionNumbers(skipped.map((x) => x.n))} as ${skipped.length === 1 ? "it is" : "they are"}: someone on the team wrote ${it}. Ask the founder before sending ${it} again with replace true.`
    : "";
  if (!saved && (held || nameHeld)) {
    const kept = [held ? `${held} answer${held === 1 ? "" : "s"}` : null, nameHeld ? "the application's name" : null].filter(Boolean).join(" and ");
    return `Saved no new words. Kept ${kept} out of brand search with no words changed, as version ${version}.${left}`;
  }
  if (!saved) return skipped.length ? `Saved no answers.${left}` : "Nothing changed: those answers were already saved.";
  const check = warnings ? `${warnings} thing${warnings === 1 ? "" : "s"} to check.` : "Nothing to check.";
  return `Saved ${saved} answer${saved === 1 ? "" : "s"} as version ${version}.${left} ${check} The team checks each answer and copies it into the form: YouGrow never submits anything.`;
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
  // The version first, as on the page, so a stale or missing application spends no cap table read (S8-7).
  const current = await readApplication(ctx, id, { db: deps.db });
  if (!current) return refused(404, "not_found");
  if (current.version !== req.baseVersion) return refused(409, "stale_version", [`version now: ${current.version}`]);
  // The cap table first, as on the page: an answer with one of its figures is held out of brand
  // search, and such a figure is never flagged.
  const [figures, cap] = await Promise.all([brandFigures(ctx, deps), applicationCapOffer(ctx, vizzyActor(ctx), deps, CAP_TABLE_SAVE_WAIT_MS)]);
  const r = await saveVizzyAnswers(ctx, id, { baseVersion: req.baseVersion, answers: req.answers, replace: req.replace, capHold: capHoldOf(cap), current }, deps);
  if (!r.ok) return refused(r.status, r.error, r.questions ?? (r.version !== undefined ? [`version now: ${r.version}`] : undefined));
  const app = r.value.application;
  const { saved, held, nameHeld, heldIndexed, skipped } = r.value;
  const view = viewOf(app, ctx, figures, cap);
  if (saved || held || nameHeld) await indexApplicationAfterSave(ctx, app, heldIndexed, { db: deps.db });
  const leftIds = new Set(skipped.map((x) => x.id));
  const saidFor = new Set(req.answers.map((x) => x.questionId).filter((qid) => !leftIds.has(qid)));
  // What to check in the answers this call saved (not the ones it left), for Vizzy to relay: "Question 3: ...".
  const warnings = view.questions.flatMap((q, i) => (saidFor.has(q.id) ? q.warnings.map((w) => `Question ${i + 1}: ${w.text}`) : []));
  const summary = savedSummary(saved, app.version, skipped, warnings.length, held, nameHeld);
  // A save that couldn't read the cap table whole tells the person, as every raise write does
  // (capNotice): in the summary, the warnings and on the card, for Vizzy to say in those words. A cause
  // that lasts adds the list's line, which says what to do, to the summary and the warnings.
  const capNotice = capSaveNotice(cap);
  const capLine = capLastingLine(cap);
  const told = [capNotice, capLine].filter((x): x is string => !!x);
  const card = applicationCard(view, { saved, skipped });
  return {
    ok: true,
    id: app.id,
    status: "draft",
    url: applicationHref(app.id),
    summary: [summary, ...told].join(" "),
    warnings: [...warnings, ...told],
    card: capNotice ? { ...card, unchecked: capNotice } : card,
    saved: "none",
    ...(skipped.length ? { skipped } : {}),
    ...(capNotice ? { capNotice } : {}),
  };
}

export const raiseApplicationCanvasKind: CanvasKind<"raise_application"> = {
  kind: "raise_application",
  label: "Application",
  authorDraft: (args) => authorRaiseApplication(args),
};

