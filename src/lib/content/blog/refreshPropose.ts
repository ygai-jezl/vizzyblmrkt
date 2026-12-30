import { syncPlanPageSoftly } from "./pageActions";
import { countMade } from "@/lib/loops/count";
import { rootOf } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import { pinOriginal } from "@/lib/content/create/aiOriginals";
import { createHash } from "node:crypto";
import { generateTextWithDeadline } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { isBlogRefreshEnabled } from "@/lib/brandMap/flags";
import { isTheirFiguresEnabled } from "./flags";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan, updateContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import type { ArticleReviewDoc, ProposalKind, ReviewEvidence, ReviewProposal } from "@/lib/types/articleRefresh";
import { BlogSourceSchema, type BlogArticleFreshness, type BlogBrief, type BlogSource, type ContentNode } from "@/lib/types/contentPlan";
import { articleFigures, figureSet, wordsOf } from "./figures";
import { articleFreshness, nextEvents } from "./freshness";
import { inlineLinks } from "./markdown";
import { leaveDueList, markChecked } from "./refreshAdmin";
import { keepDueAnswer } from "./refreshDue";
import { reviewId } from "./refreshHold";
import { readReview, type StepFn, type StepResult } from "./refreshReview";
import { saveVersion } from "./versions";
import { settledTheirPoints } from "./theirNewPoints";
import { settledNewerSource } from "./newerSourceReason";
import { recordDecision } from "./refreshRecords";
import { foundNow, settle } from "./settled";
import { figureProposals, staleFigureChanges, swapsOf } from "./refreshOwnFigures";
import { keepArticleFigures, statedNow } from "@/lib/brandFigures/articles";
import { statedAfter, stillStated, withStated, withSwaps } from "@/lib/brandFigures/stated";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";

/**
 * Article refresh's last step and what a person does with it (BLOG_REFRESH_ENABLED). One model
 * call proposes at most 8 changes, each tied to evidence the review found; code checks every one
 * and drops what fails. Dead and moved links, and the brand's own figures that moved on
 * (refreshOwnFigures.ts), are proposed by code alone. Apply changes the copy in
 * code (no model rewrites the rest), keeps the copy it replaces as a version, adds new sources to
 * the brief and sends the article back for approval. The open article runs the fact check right
 * after, as its own request, so Apply answers in seconds. Only a change to the words is a real
 * update that moves Updated: Google's rule against freshening dates.
 */

export const PROPOSE = {
  MAX: 8,
  /**
   * The model call: a whole article and its evidence, like the fact check's (75s). 40s with
   * thinking uncapped ran out on dev's first real article (25 Nov), so thinking is capped too.
   */
  TIMEOUT_MS: 70_000,
  THINKING_BUDGET: 2048,
  /** The most a review may add, in words: this share of the article, and never more than MAX_WORDS. */
  GROWTH: 0.25,
  MAX_WORDS: 600,
  SECTION_MIN_WORDS: 30,
  SECTION_MAX_WORDS: 200,
} as const;

const MODEL_KINDS = new Set<ProposalKind>(["newer_figure", "answer_search", "new_question", "product_fact", "note"]);
/** Which evidence a kind may stand on. */
const STANDS_ON: Record<ProposalKind, ReviewEvidence["kind"][]> = {
  // A newer source the press led to (press_source) is a checked original, as a new_fact is.
  newer_figure: ["new_fact", "source_changed", "press_source"],
  // A point competitors cover that the article doesn't: covered in our own words, as a new section or a sentence.
  answer_search: ["page_search", "new_question", "open_question", "their_point"],
  new_question: ["new_question", "open_question", "page_search", "their_point"],
  product_fact: ["product_fact"],
  note: ["note"],
  dead_source: ["dead_link"],
  source_link: ["source_moved"],
  own_newer: ["own_figure"],
  own_withdrawn: ["own_figure"],
};
/**
 * What the model is told about their points (REFRESH_THEIR_POINTS_ENABLED), filled into the prompt's
 * `their_points` placeholder only when a review found some: with none, the prompt is as before.
 */
export const THEIR_POINTS_ASK =
  " Or cover, in your own words, a point competitors' articles on this question make that the article doesn't (a their_point item): never their wording, and never a figure, name or link from it.";

/**
 * What the model is told about newer sources the press led to (PUBLISHER_REFRESH_ENABLED), filled into
 * the prompt's `press_sources` placeholder only when a review found some: with none, the prompt is as before.
 */
export const PRESS_SOURCES_ASK =
  " Or from a press_source item: a newer figure the press reported, checked on its original page. Cite that item's URL, the original, and never name or cite the publication that reported it.";

/**
 * The names a change standing on this evidence never gives: every competitor that makes a their_point
 * item's point, and the publication that reported a press_source item's figure (the change cites the
 * original, never it), unless that publication's own research is the original.
 */
const theirNames = (e: ReviewEvidence) =>
  (e.kind === "their_point" ? (e.names ?? []) : e.kind === "press_source" && e.cite && !e.cite.own && e.cite.via.trim() !== e.cite.publisher.trim() ? [e.cite.via] : [])
    .map((n) => n.trim())
    .filter((n) => n.length >= 3);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The closing sections a new section goes before, when it names none to follow. */
const CLOSING = /^##\s+(sources|references|faq|frequently asked questions|next step|the bottom line|bottom line)\b/i;

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const occurrences = (hay: string, needle: string) => (needle ? hay.split(needle).length - 1 : 0);
const stripLinks = (t: string) => t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "");
const isHeadingOrDate = (t: string) => /^\s*#/.test(t) || /last updated|^\s*\*?published\b/i.test(t);

export function fingerprintOf(kind: ProposalKind, evidence: ReviewEvidence[]): string {
  const keys = evidence.map((e) => `${e.kind}|${(e.url ?? "").toLowerCase()}|${e.text.toLowerCase().replace(/\s+/g, " ").slice(0, 200)}`).sort();
  return createHash("sha256").update(`${kind}#${keys.join("#")}`).digest("hex").slice(0, 16);
}

/** The words change, not only a link: applying it moves Updated. */
export function isRealChange(old: string | null, next: string): boolean {
  const a = [...wordsOf(stripLinks(old ?? ""))].sort().join(" ");
  const b = [...wordsOf(stripLinks(next))].sort().join(" ");
  return a !== b;
}

/** The evidence a proposal may cite a source from: a new fact, or a newer source the press led to. */
const CITES = new Set<ReviewEvidence["kind"]>(["new_fact", "press_source"]);

/** A source a proposal cites, from the new_fact or press_source it stands on: the original, as the brief keeps sources. */
function sourceOf(e: ReviewEvidence): ReviewProposal["source"] {
  if (!CITES.has(e.kind) || !e.url) return null;
  if (e.kind === "press_source") {
    const publisher = (e.cite?.publisher || e.detail.split(",")[0] || "").trim().slice(0, 120);
    return { url: e.url, title: (e.cite?.title || publisher).slice(0, 200), publisher, year: e.year, fact: e.text };
  }
  const publisher = e.detail.split(",")[0]?.trim() ?? "";
  return { url: e.url, title: publisher, publisher, year: e.year, fact: e.text };
}

export interface Candidate {
  kind: string;
  old: string | null;
  new: string;
  after: string | null;
  evidence: string[];
  why: string;
}

/**
 * Check one proposed change against the copy and its evidence. Null when it fails: the reason is
 * logged for us, never shown, as a person only ever sees changes that passed.
 */
export function checkProposal(body: string, c: Candidate, evidence: Map<string, ReviewEvidence>, dismissed: Set<string>, id: string): ReviewProposal | null {
  const kind = c.kind as ProposalKind;
  if (!MODEL_KINDS.has(kind)) return null;
  const used = c.evidence.map((x) => evidence.get(x)).filter((e): e is ReviewEvidence => Boolean(e));
  if (!used.length || used.length !== c.evidence.length || !used.every((e) => STANDS_ON[kind].includes(e.kind))) return null;
  const next = (c.new ?? "").trim();
  if (!next) return null;
  const old = c.old?.length ? c.old : null;
  const section = old === null;
  if (section) {
    // A new section: its own H2 and a short answer, after a heading the article has (or before the close).
    if (kind === "product_fact" || kind === "newer_figure") return null;
    if (!/^##\s+\S/.test(next) || next.split("\n").filter((l) => /^#{1,2}\s/.test(l)).length !== 1) return null;
    const n = words(next.replace(/^##.*$/m, ""));
    if (n < PROPOSE.SECTION_MIN_WORDS || n > PROPOSE.SECTION_MAX_WORDS) return null;
    if (c.after && !body.split("\n").some((l) => l.replace(/^##\s+/, "").trim() === c.after!.trim() && /^##\s/.test(l))) return null;
  } else {
    if (occurrences(body, old) !== 1 || isHeadingOrDate(old) || old.includes("\n\n")) return null;
    // About as long as what it replaces: a sentence, not a rewrite.
    if (words(next) > Math.max(words(old) * 2, words(old) + 40)) return null;
  }
  // House style: nothing it adds breaks it.
  const before = old ?? "";
  if (dashesIn(next).length > dashesIn(before).length) return null;
  const tellsBefore = new Set(aiTellsIn(before));
  if (aiTellsIn(next).some((t) => !tellsBefore.has(t))) return null;
  // Every figure it states is in what it replaces or in its evidence, never only in a competitor's
  // number that research carried into a question (CONTENT_THEIR_FIGURES_ENABLED), and never from a
  // point competitors make (their_point: it is never support for a figure).
  const known = figureSet(before);
  for (const e of used) {
    if (e.kind === "their_point") continue;
    const theirs = new Set(isTheirFiguresEnabled() ? (e.theirFigures ?? []) : []);
    // A press_source's figures are those of its original's own sentence, never of the names beside it.
    for (const f of figureSet(e.kind === "press_source" ? e.text : `${e.text} ${e.detail}`)) if (!theirs.has(f)) known.add(f);
  }
  if (articleFigures(next).some((f) => !known.has(f.core))) return null;
  // Every link goes to a page its evidence names, or one it already had; never to a competitor's (their_point has no address).
  const allowed = new Set([...used.filter((e) => e.kind !== "their_point").map((e) => e.url).filter(Boolean), ...inlineLinks(before).map((l) => l.href)]);
  if (inlineLinks(next).some((l) => !allowed.has(l.href))) return null;
  // A change standing on their point never names who makes it, nor one standing on a newer source the publication that reported it.
  const named = used.flatMap(theirNames);
  if (named.some((n) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}($|[^\\p{L}\\p{N}])`, "iu").test(next) && !new RegExp(escapeRe(n), "i").test(before))) return null;
  const fingerprint = fingerprintOf(kind, used);
  if (dismissed.has(fingerprint)) return null;
  const cited = used.find((e) => CITES.has(e.kind) && e.url && inlineLinks(next).some((l) => l.href === e.url));
  return {
    id,
    kind,
    old,
    new: next,
    after: section ? (c.after?.trim() || null) : null,
    evidenceIds: used.map((e) => e.id),
    why: (c.why ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
    real: isRealChange(old, next),
    ticked: kind !== "note",
    fingerprint,
    source: cited ? sourceOf(cited) : null,
  };
}

/** Changes to links alone, from code: a dead link loses its link and keeps its words; a moved one points to where it went. */
export function linkProposals(body: string, evidence: ReviewEvidence[], dismissed: Set<string>, startAt: number): ReviewProposal[] {
  const out: ReviewProposal[] = [];
  for (const e of evidence) {
    if (!e.url || (e.kind !== "dead_link" && e.kind !== "source_moved")) continue;
    const link = inlineLinks(body).find((l) => l.href === e.url);
    if (!link) continue;
    const md = `[${link.text}](${link.href})`;
    if (occurrences(body, md) !== 1) continue;
    const kind: ProposalKind = e.kind === "dead_link" ? "dead_source" : "source_link";
    const to = e.kind === "source_moved" ? e.detail.replace(/^Now at /, "").trim() : "";
    if (kind === "source_link" && !/^https:\/\//.test(to)) continue;
    const fingerprint = fingerprintOf(kind, [e]);
    if (dismissed.has(fingerprint)) continue;
    out.push({
      id: `p${startAt + out.length + 1}`,
      kind,
      old: md,
      new: kind === "dead_source" ? link.text : `[${link.text}](${to})`,
      after: null,
      evidenceIds: [e.id],
      why: kind === "dead_source" ? "The page it links to is gone" : "The page moved",
      real: false,
      ticked: true,
      fingerprint,
      source: null,
    });
  }
  return out;
}

/** Found and changed by code alone, so the model isn't told. */
const CODE_ONLY = new Set<ReviewEvidence["kind"]>(["dead_link", "source_moved", "own_figure"]);

/** Whether two passages of the copy, each in it once, share any of its words. */
function overlap(body: string, a: string, b: string): boolean {
  const [x, y] = [body.indexOf(a), body.indexOf(b)];
  return x >= 0 && y >= 0 && x < y + b.length && y < x + a.length;
}

const evidenceBlock = (evidence: ReviewEvidence[]) =>
  evidence
    // Their point goes without who makes it: the model never sees a competitor's name.
    .map((e) => (e.kind === "their_point" ? `${e.id} [their_point] ${e.text}` : `${e.id} [${e.kind}] ${e.text}${e.url ? ` (URL: ${e.url})` : ""}${e.year ? ` (year: ${e.year})` : ""}${e.detail ? ` (${e.detail})` : ""}`))
    .join("\n");

/** Read the model's changes; anything that isn't a list of changes is none. */
export function readCandidates(raw: string | null): Candidate[] {
  if (!raw) return [];
  try {
    const json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")) as { changes?: unknown };
    if (!Array.isArray(json.changes)) return [];
    return json.changes.slice(0, PROPOSE.MAX * 2).flatMap((x): Candidate[] => {
      if (!x || typeof x !== "object") return [];
      const o = x as Record<string, unknown>;
      if (typeof o.kind !== "string" || typeof o.new !== "string") return [];
      return [
        {
          kind: o.kind,
          old: typeof o.old === "string" ? o.old : null,
          new: o.new,
          after: typeof o.after === "string" ? o.after : null,
          evidence: Array.isArray(o.evidence) ? o.evidence.filter((e): e is string => typeof e === "string") : [],
          why: typeof o.why === "string" ? o.why : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

/**
 * The review's last step: code's own changes, then the model's, checked, within the growth cap.
 * A figure's come before a link's, so a link in a sentence whose number changes is still found.
 * Finding nothing worth changing counts as a check: the clock starts again and Updated stays. A
 * figure a person has to change is something found, so the review waits for them.
 */
export const proposeStep: StepFn = async (ctx, { review, plan, node, usage, deadlineMs }, deps) => {
  const body = node.body;
  const dismissed = new Set(review.dismissed);
  const proposals = figureProposals(body, review.evidence, dismissed, fingerprintOf);
  const ownSwaps = proposals.flatMap((p) => swapsOf(p).map((s) => s.old));
  proposals.push(...linkProposals(body, review.evidence, dismissed, proposals.length));
  // A search blanked by a Disconnect since it was found says nothing.
  const forModel = review.evidence.filter((e) => !CODE_ONLY.has(e.kind) && !(e.kind === "page_search" && !e.text));
  if (forModel.length && proposals.length < PROPOSE.MAX) {
    const generate = deps.generate ?? generateTextWithDeadline;
    const prompt = renderPrompt("content.blog_refresh_propose", {
      brand_name: (plan.blog?.publisherName || plan.name).slice(0, 120),
      today: new Date().toISOString().slice(0, 10),
      max: PROPOSE.MAX - proposals.length,
      evidence: evidenceBlock(forModel),
      article: body,
      their_points: forModel.some((e) => e.kind === "their_point") ? THEIR_POINTS_ASK : "",
      press_sources: forModel.some((e) => e.kind === "press_source") ? PRESS_SOURCES_ASK : "",
    });
    const timeoutMs = Math.max(10_000, Math.min(PROPOSE.TIMEOUT_MS, deadlineMs - Date.now() - 3_000));
    const raw = await generate(await inBrandLanguage(prompt, usage), { timeoutMs, json: true, temperature: 0.2, thinkingBudget: PROPOSE.THINKING_BUDGET, usage });
    if (raw === null) return { error: "propose_failed" } satisfies StepResult;
    const byId = new Map(review.evidence.map((e) => [e.id, e] as const));
    const cap = Math.min(PROPOSE.MAX_WORDS, Math.round(words(body) * PROPOSE.GROWTH));
    let grown = 0;
    for (const c of readCandidates(raw)) {
      if (proposals.length >= PROPOSE.MAX) break;
      const p = checkProposal(body, c, byId, dismissed, `p${proposals.length + 1}`);
      if (!p || proposals.some((x) => x.fingerprint === p.fingerprint || (p.old && x.old === p.old))) continue;
      // A sentence whose own figure code changes is code's: one change to it, not two.
      if (p.old && ownSwaps.some((s) => overlap(body, s, p.old!))) continue;
      const adds = Math.max(0, words(p.new) - words(p.old ?? ""));
      if (grown + adds > cap) continue;
      grown += adds;
      proposals.push(p);
    }
  }
  const found = proposals.length > 0 || Boolean(review.byHand?.length);
  if (!found) await checkedByReview(ctx, review, deps);
  return { proposals, finish: found ? "ready" : "nothing" } satisfies StepResult;
};

// ---- Apply and dismiss -----------------------------------------------------------------------

/** Insert a new section after the named H2's section, else before the closing sections, else at the end. */
export function insertSection(body: string, section: string, after: string | null): string {
  const lines = body.split("\n");
  let at = -1;
  if (after) {
    const start = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, "").trim() === after.trim());
    if (start >= 0) {
      const next = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
      at = next >= 0 ? next : lines.length;
    }
  }
  if (at < 0) {
    const closing = lines.findIndex((l) => CLOSING.test(l));
    at = closing >= 0 ? closing : lines.length;
  }
  const head = lines.slice(0, at).join("\n").replace(/\s+$/, "");
  const tail = lines.slice(at).join("\n").replace(/^\s+/, "");
  return `${head}\n\n${section.trim()}\n${tail ? `\n${tail}` : ""}`;
}

/** The copy with these changes made, and the ones that no longer fit it (the copy changed since). */
export function applyChanges(body: string, proposals: ReviewProposal[], language = "en"): { body: string; applied: ReviewProposal[]; skipped: ReviewProposal[] } {
  let out = body;
  const applied: ReviewProposal[] = [];
  const skipped: ReviewProposal[] = [];
  for (const p of proposals) {
    if (p.old === null) {
      out = insertSection(out, p.new, p.after);
      applied.push(p);
      continue;
    }
    if (p.figure) {
      // Everywhere it is said, or nowhere: an article never gives two counts for one thing.
      const changed = withSwaps(out, swapsOf(p), language);
      if (changed === null) skipped.push(p);
      else {
        out = changed;
        applied.push(p);
      }
      continue;
    }
    if (occurrences(out, p.old) === 1) {
      out = out.replace(p.old, () => p.new);
      applied.push(p);
    } else {
      skipped.push(p);
    }
  }
  return { body: out, applied, skipped };
}

export interface ApplyDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

export type ApplyResult =
  | { ok: true; node: ContentNode; applied: number; skipped: number; real: boolean; review: ArticleReviewDoc | null; brief: BlogBrief | null }
  | { ok: false; status: number; error: string };

/** The brief's sources with the ones applied changes cite added, and the links taken out dropped. */
function sourcesAfter(current: BlogSource[], applied: ReviewProposal[], evidence: ReviewEvidence[]): BlogSource[] {
  const gone = new Set(applied.filter((p) => p.kind === "dead_source").flatMap((p) => p.evidenceIds.map((id) => evidence.find((e) => e.id === id)?.url ?? "")));
  const kept = current.filter((s) => !gone.has(s.url));
  for (const p of applied) {
    if (!p.source || kept.some((s) => s.url === p.source!.url)) continue;
    const s = BlogSourceSchema.safeParse({ ...p.source, status: "verified", origin: "web" });
    if (s.success) kept.unshift(s.data);
  }
  return kept.slice(0, 12);
}

/**
 * Apply the ticked changes. The copy it replaces is kept as a version first; the rest of the
 * proposals are dismissed. A real change moves Updated to now and starts the clock from it; link
 * fixes alone count as a check. The article goes back to "generated" for a person to approve.
 */
export async function applyReview(
  ctx: TenantContext,
  args: { workspace: { id: string; name: string; audience?: string | null }; planId: string; ids: string[] },
  deps: ApplyDeps = {},
): Promise<ApplyResult> {
  if (!isBlogRefreshEnabled()) return { ok: false, status: 503, error: "unavailable" };
  const review = await readReview(ctx, args.planId, deps);
  if (!review || review.workspaceId !== args.workspace.id) return { ok: false, status: 404, error: "not_found" };
  if (review.state !== "ready") return { ok: false, status: 409, error: "not_ready" };
  const chosen = review.proposals.filter((p) => args.ids.includes(p.id));
  if (!chosen.length || chosen.length !== new Set(args.ids).size) return { ok: false, status: 400, error: "invalid_input" };
  const plan = await getContentPlan(ctx, review.workspaceId, review.planId, deps.db);
  const node = plan?.graph.nodes.find((n) => n.id === review.nodeId);
  if (!plan || !node) return { ok: false, status: 404, error: "not_found" };
  if (node.distributionStatus || node.scheduledAt) return { ok: false, status: 409, error: "locked" };

  const language = node.blog?.language || "en";
  const stale = await staleFigureChanges(ctx, chosen, language, { db: deps.db, now: deps.now });
  const { body, applied, skipped: unfit } = applyChanges(node.body, chosen.filter((p) => !stale.includes(p)), language);
  const skipped = [...unfit, ...stale];
  if (!applied.length) return { ok: false, status: 409, error: "nothing_fits" };
  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  const real = applied.some((p) => p.real);

  // At the same moment as the change, so the daily look can tell which copy its page showed before it.
  await saveVersion(ctx, { plan, node, reason: "apply" }, { ...deps, now: () => now });
  // The brief keeps the sources the changes cite (so the fact check keeps their links); the canvas takes it back.
  // The question the review was started for (Next up's Add to that article), once a change for it is
  // applied, joins the brief's questions with its map id: the brand map counts it as answered here.
  const asked = review.why.question ?? null;
  const askedUsed =
    asked && applied.some((p) => p.evidenceIds.some((id) => review.evidence.find((e) => e.id === id && e.kind === "open_question" && e.text === asked.text)));
  const questions =
    plan.blog && asked && askedUsed && !plan.blog.questions.some((q) => q.ref === asked.id) && plan.blog.questions.length < 10
      ? [...plan.blog.questions, { question: asked.text, intent: "other" as const, by: "operator" as const, ref: asked.id }]
      : null;
  const brief = plan.blog ? { ...plan.blog, sources: sourcesAfter(plan.blog.sources, applied, review.evidence), ...(questions ? { questions } : {}) } : null;
  if (brief) await updateContentPlan(ctx, plan.workspaceId, plan.id, { blog: brief }, deps.db);
  // The applied copy is the review's, grown from the article it changed (`root`).
  const { stamp } = await learnedFor(ctx, "blog_refresh", { promptId: "content.blog_refresh_propose", root: rootOf(node.made) });
  // The brand's own figures it states move with the copy (BRAND_FIGURES_ENABLED).
  const own = node.blog?.ownFigures && (await statedNow(ctx, node, { db: deps.db, now: deps.now }).catch(() => node.blog!.ownFigures!));
  const blog = node.blog?.ownFigures
    ? { blog: withStated(node.blog, own && stillStated(body, statedAfter(own, applied.map((p) => ({ swaps: swapsOf(p), figure: p.figure }))), language)) }
    : {};
  const updated = await updateContentPlanNode(ctx, plan.workspaceId, plan.id, node.id, { body, status: "generated", made: stamp, ...blog }, deps.db, {
    ...(real ? { setDates: (stored) => (stored?.published ? { ...stored, updated: { at, source: "change" as const } } : stored) } : {}),
    setFreshness: (stored, current) => (stored ? freshnessAfter(stored, current, plan.blog?.sources ?? [], at, real, now) : stored),
  });
  if (!updated) return { ok: false, status: 404, error: "not_found" };
  await countMade(ctx, "blog_refresh", stamp, { type: "content_plan", db: deps.db });
  await leaveDueList(ctx, plan.id, at, deps);
  await keepArticleFigures(ctx, { plan, before: node, after: updated }, { db: deps.db, now: deps.now });
  // The applied copy is the review's: it is the article's new AI original (the fact check below moves it on).
  await pinOriginal(
    ctx,
    { plan, node: updated, body: updated.body, madeBy: { purpose: "blog_refresh", promptId: "content.blog_refresh_propose", sources: ["review"] } },
    { db: deps.db },
  ).catch(() => null);

  // The rest are dismissed: none of them comes back on this article. A ticked figure that no longer fits, or has moved on, isn't one of them.
  const left = review.proposals.filter((p) => !applied.includes(p) && !(p.figure && skipped.includes(p))).map((p) => p.fingerprint);
  const after = await forTenant(ctx, deps.db)
    .articleReviews.claim(reviewId(plan.id), (cur) =>
      cur.reviewId === review.reviewId && cur.state === "ready" ? { state: "applied", dismissed: [...new Set([...cur.dismissed, ...left])].slice(-50), updatedAt: at } : null,
    )
    .catch(() => null);

  // No fact check here: it can take over a minute, and a page left waiting that long could save its
  // old copy over the applied one. The open article runs it next, as its own request; it reads the
  // saved copy, so the new sources keep their links through it. The new question counts on the
  // brand map now, whether or not the check runs.
  if (questions) await syncPlanPageSoftly(ctx, { workspaceId: plan.workspaceId, planId: plan.id }, { db: deps.db });
  await recordDecision(ctx, review, { outcome: "applied", accepted: applied.length, real, byUid: ctx.userId ?? null }, deps);
  // Links alone aren't a change to what the article says: that is an answer only when a real one was
  // turned down beside them, and one a person ticked that no longer fits is no answer. Nor is it with
  // a figure to change by hand: they may well have changed that, as with Done (dismissReview).
  const turnedDown = !review.byHand?.length && !skipped.some((p) => p.real) && review.proposals.some((p) => p.real && !applied.includes(p));
  if (real || turnedDown) await keepDueAnswer(ctx, plan.id, review.why.due, real ? "changed" : "nothing", deps);
  return { ok: true, node: updated, applied: applied.length, skipped: skipped.length, real, review: after, brief };
}

/** The article's freshness after Apply: a real change starts the clock from now as an update; links alone, as a check. Either way what it was due for is settled. */
function freshnessAfter(stored: BlogArticleFreshness, current: ContentNode, sources: readonly BlogSource[], at: string, real: boolean, now: Date): BlogArticleFreshness {
  const dates = current.blog?.dates;
  const state = articleFreshness(
    { publishedAt: dates?.published?.at ?? null, updatedAt: real ? at : (dates?.updated?.at ?? null), checkedAt: real ? stored.checkedAt : at, clockDays: stored.clockDays, signals: [] },
    now,
  );
  return {
    ...stored,
    ...(real ? {} : { checkedAt: at }),
    openAtStart: null,
    settled: settle(stored, foundNow({ body: current.body, sources, dates, deadLinks: stored.deadLinks }, now), at),
    // Checked or updated: what a competitor published that it didn't cover is let go; what was compared stays seen.
    ...(stored.theirPoints ? { theirPoints: settledTheirPoints(stored.theirPoints) } : {}),
    // So is a newer source the press led to (PUBLISHER_REFRESH_ENABLED).
    ...(stored.newerSource ? { newerSource: settledNewerSource(stored.newerSource) } : {}),
    ...(state ? { state: state.state, reasons: state.reasons, dueAt: state.dueAt } : {}),
    events: nextEvents(stored.events, { at, kind: real ? "updated" : "checked", clockDays: stored.clockDays }),
  };
}

/**
 * Dismiss every proposal: none of them comes back, and the article counts as checked (a person
 * looked and changed nothing), so its clock starts again and Updated stays.
 */
export async function dismissReview(
  ctx: TenantContext,
  args: { workspaceId: string; planId: string },
  deps: ApplyDeps = {},
): Promise<{ ok: true; review: ArticleReviewDoc; node: ContentNode | null } | { ok: false; status: number; error: string }> {
  if (!isBlogRefreshEnabled()) return { ok: false, status: 503, error: "unavailable" };
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const review = await forTenant(ctx, deps.db)
    .articleReviews.claim(reviewId(args.planId), (cur) =>
      cur.workspaceId === args.workspaceId && cur.state === "ready"
        ? { state: "dismissed", dismissed: [...new Set([...cur.dismissed, ...cur.proposals.map((p) => p.fingerprint)])].slice(-50), updatedAt: at }
        : null,
    )
    .catch(() => null);
  if (!review) return { ok: false, status: 409, error: "not_ready" };
  const checked = await markChecked(ctx, { workspaceId: args.workspaceId, planId: args.planId, nodeId: review.nodeId }, deps, "review").catch(() => null);
  await recordDecision(ctx, review, { outcome: "dismissed", accepted: 0, real: false, byUid: ctx.userId ?? null }, deps);
  // With a figure to change by hand on it, Done may well mean it was: that is no answer either way.
  if (!review.byHand?.length) await keepDueAnswer(ctx, args.planId, review.why.due, "nothing", deps);
  return { ok: true, review, node: checked?.ok ? checked.node : null };
}

/** A review that found nothing worth changing counts as a check: the clock starts again, Updated stays. */
export async function checkedByReview(ctx: TenantContext, review: ArticleReviewDoc, deps: ApplyDeps = {}): Promise<void> {
  await markChecked(ctx, { workspaceId: review.workspaceId, planId: review.planId, nodeId: review.nodeId }, deps, "review").catch(() => null);
}
