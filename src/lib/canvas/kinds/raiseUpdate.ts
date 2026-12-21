import { z } from "zod";
import type { TenantContext } from "@/lib/tenant/types";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import { canUseRaiseKit, overLimit } from "@/lib/raise/docs/adminApi";
import { UPDATE_DRAFT_LIMIT, UPDATE_SAVE_LIMIT } from "@/lib/raise/updates/adminApi";
import { figuresIn, termsIn, updateChecks } from "@/lib/raise/updates/checks";
import { draftUpdate, updatePlaces, type DraftLeftOut, type UpdateDraftDeps } from "@/lib/raise/updates/draft";
import { capTableCheck, capTableIssueLines, type CapMatchDeps } from "@/lib/raise/capTableMatch";
import { isVizzyRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";
import { updateHref } from "@/lib/raise/updates/paths";
import { listAllUpdates, readUpdate, saveUpdate, type UpdateStoreDeps } from "@/lib/raise/updates/store";
import { RAISE_UPDATE_ID, RAISE_UPDATE_LIMITS as L, type RaiseUpdate } from "@/lib/raise/updates/types";
import { longMonth } from "@/lib/raise/updates/words";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind, CanvasSaved } from "../types";

/**
 * The `raise_update` canvas kind (VIZZY_RAISE_ENABLED with RAISE_UPDATES_ENABLED): Vizzy drafts
 * this month's investor update from chat (`draft`), and changes its words (`revise`), each saved as
 * a draft a person opens on Content › Raise kit › Updates. Vizzy never sends one: only an admin
 * does, from its page. Numbers are filled by the server; a revise that offers shares or terms, or
 * writes a new figure into the words, is refused (a figure a person wrote already may stay). The brand comes from the signed token, so another brand's id is simply not found.
 */

const RaiseUpdateInput = z.object({
  scope: z.object({ kind: z.literal("raise_update").optional(), updateId: z.string().regex(RAISE_UPDATE_ID).nullish() }).optional(),
  mode: z.enum(["draft", "revise"]),
  /** revise: the version Vizzy read. */
  baseVersion: z.number().int().min(1).optional(),
  title: z.string().max(L.subject).optional(),
  intro: z.string().max(L.intro).optional(),
  wins: z.array(z.string().max(L.item)).max(L.items).optional(),
  hard: z.array(z.string().max(L.item)).max(L.items).optional(),
  help: z.array(z.string().max(L.item)).max(L.items).optional(),
});

export interface RaiseUpdateDeps extends UpdateStoreDeps {
  draft?: Omit<UpdateDraftDeps, keyof UpdateStoreDeps>;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  /** The cap table match's read (tests pass their own). */
  capTable?: CapMatchDeps;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });

export const UPDATE_CARD_NOTE = "A draft only. An admin sends it from its page, after the UK reminder.";

export function updateCard(u: RaiseUpdate): CanvasCard {
  const checks = updateChecks(u, null);
  return {
    kind: "raise_update",
    id: u.id,
    title: u.title,
    subtitle: longMonth(u.month),
    url: updateHref(u.id),
    stats: [
      { label: "numbers", value: u.numbers.length },
      { label: "version", value: u.version, labelFirst: true },
    ],
    warnings: checks.blocks.length + checks.warnings.length,
    note: UPDATE_CARD_NOTE,
    cta: "Open the update",
  };
}

function saved(u: RaiseUpdate, summary: string, what: CanvasSaved, capNotice?: string | null): CanvasAuthorOutcome {
  // The cap table tool couldn't be read: the summary, the warnings and the card each say the numbers went unchecked.
  const told = capNotice ? { summary: summary.includes(capNotice) ? summary : `${summary} ${capNotice}`, warnings: [capNotice], card: { ...updateCard(u), unchecked: capNotice }, capNotice } : null;
  return { ok: true, id: u.id, status: u.status, url: updateHref(u.id), summary, warnings: [], card: updateCard(u), saved: what, ...told };
}

const linesLeft = (n: number): string => (n === 1 ? "One line was left out." : `${n} lines were left out.`);

/** What a draft left out and why, for Vizzy's reply: counts and reasons, never a figure. */
export function leftOutWords(l: DraftLeftOut): string[] {
  return [
    ...(l.figures ? [`${linesLeft(l.figures)} ${l.figures === 1 ? "It" : "Each"} wrote a figure of its own or offered terms: numbers go in the update's number blocks.`] : []),
    ...(l.cap ? [`${linesLeft(l.cap)} ${l.capWhy ?? `${l.cap === 1 ? "It" : "Each"} had a number that matches a figure in your cap table, and cap table figures stay out of updates.`}`] : []),
    ...(l.capTitle ? [l.cap ? "The title was replaced with the brand's name and month, for the same reason." : `The title was replaced with the brand's name and month. ${l.capWhy ?? "It had a number that matches a figure in your cap table, and cap table figures stay out of updates."}`] : []),
  ];
}

export async function authorRaiseUpdate({ ctx, input, brief }: CanvasAuthorArgs, deps: RaiseUpdateDeps = {}): Promise<CanvasAuthorOutcome> {
  if (!isVizzyRaiseUpdatesEnabled()) return refused(503, "unavailable");
  // Any member drafts and edits updates, as on the page; a token without a role fails closed.
  if (ctx.role !== "admin" && ctx.role !== "member") return refused(403, "forbidden");
  const parsed = RaiseUpdateInput.safeParse(input);
  if (!parsed.success) return refused(400, "invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  const req = parsed.data;

  if (req.mode === "draft") {
    if (!(await canUseRaiseKit(ctx, deps))) return refused(403, "not_included");
    if (await overLimit(ctx, UPDATE_DRAFT_LIMIT, deps)) return refused(429, "rate_limited");
    const r = await draftUpdate(ctx, { brief: brief.slice(0, L.brief), ai: true, by: "vizzy" }, { db: deps.db, now: deps.now, ...deps.draft });
    if (!r.ok) return refused(r.status, r.error);
    const u = r.value.update;
    const l = r.value.leftOut;
    const words = r.value.drafted
      ? `Drafted the ${longMonth(u.month)} update with ${u.numbers.length} numbers YouGrow filled.`
      : l.all
        ? `Started the ${longMonth(u.month)} update with ${u.numbers.length} numbers. Every line Vizzy wrote was left out, so add the words on its page.`
        : `Started the ${longMonth(u.month)} update with ${u.numbers.length} numbers; add the words on its page.`;
    // The words count under raise_write where draftUpdate saves them, so the canvas counts none of its own.
    return saved(u, [words, ...leftOutWords(l), "It's a draft: an admin checks it and sends it from its page."].join(" "), "none", l.capNotice);
  }

  if (req.baseVersion === undefined) return refused(400, "invalid_input", ["baseVersion: read the update first"]);
  if (await overLimit(ctx, UPDATE_SAVE_LIMIT, deps)) return refused(429, "rate_limited");
  const id = req.scope?.updateId ?? (await listAllUpdates(ctx, deps)).find((u) => u.status === "draft")?.id;
  const u = id ? await readUpdate(ctx, id, deps) : null;
  if (!u) return refused(404, "update_not_found");
  if (u.status !== "draft") return refused(409, "already_sent");
  const text = { title: req.title ?? u.title, intro: req.intro ?? u.intro, wins: req.wins ?? u.wins, hard: req.hard ?? u.hard, help: req.help ?? u.help };
  const terms = termsIn({ ...text, numbers: u.numbers });
  if (terms.length) return refused(422, "terms", terms.slice(0, 3));
  // Vizzy never writes a figure into an update's words: numbers are blocks with their source and date.
  const figures = figuresIn(text).filter((l) => !figuresIn(u).includes(l));
  if (figures.length) return refused(422, "figures", figures.slice(0, 3));
  // Nor one of the brand's own cap table figures, even in words ("twenty million"), unless it was there before (capTableMatch.ts).
  const check = await capTableCheck(ctx, { places: updatePlaces(text), before: updatePlaces(u) }, { db: deps.db, ...deps.capTable });
  if (check.issues.length) return refused(422, check.issues[0]!.code, capTableIssueLines(check.issues).slice(0, 3));
  const r = await saveUpdate(ctx, u.id, { baseVersion: req.baseVersion, text, by: "vizzy" }, deps);
  if (!r.ok) return refused(r.status, r.error);
  if (!r.value.saved) return saved(r.value.update, "Nothing changed.", "none");
  return saved(r.value.update, `Saved version ${r.value.update.version}. It's a draft: an admin sends it from its page.`, "rewritten", check.notice);
}

export const raiseUpdateCanvasKind: CanvasKind<"raise_update"> = {
  kind: "raise_update",
  label: "Investor update",
  authorDraft: (args) => authorRaiseUpdate(args),
};
