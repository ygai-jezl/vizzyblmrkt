import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { asWriterFigures } from "@/lib/brandFigures/forWriting";
import { brandWords } from "@/lib/brandFigures/offers";
import { figureSwaps, stillStated, type StatedFigure } from "@/lib/brandFigures/stated";
import { figuresById, usableFigures, type FigureDeps } from "@/lib/brandFigures/store";
import { figureLine, figureNumber } from "@/lib/brandFigures/words";
import type { TenantContext } from "@/lib/tenant/types";
import type { ProposalKind, ReviewEvidence, ReviewProposal } from "@/lib/types/articleRefresh";
import type { ContentNode } from "@/lib/types/contentPlan";

/**
 * The brand's own figures in a refresh review (BRAND_FIGURES_ENABLED): one the article states that
 * the team has since approved for a newer month is swapped in, and one they withdrew comes out. Both
 * are worked out here, with no model, and a person applies them like any other change.
 */

/** Said when a figure moved on but code can't change every place the article says it. */
export const changeByHandSaid = (line: string, withdrawn: boolean) =>
  `Your team ${withdrawn ? "withdrew" : "approved a newer count for"} “${line}”, but this review can't change every place the article says it. Change it yourself in the article.`;

export const OWN_FIGURES_UNREAD = "Your figures couldn't be read, so this review didn't look for newer or withdrawn ones.";

export async function ownFigureEvidence(ctx: TenantContext, node: Pick<ContentNode, "body" | "blog">, deps: FigureDeps = {}): Promise<{ evidence: Omit<ReviewEvidence, "id">[]; notes: string[] }> {
  const evidence: Omit<ReviewEvidence, "id">[] = [];
  const notes: string[] = [];
  const stated = isBrandFiguresEnabled() ? stillStated(node.body, node.blog?.ownFigures) : [];
  if (!stated.length) return { evidence, notes };
  try {
    const [records, usable, { brand }] = await Promise.all([figuresById(ctx, stated.map((s) => s.id), deps), usableFigures(ctx, deps), brandWords(ctx, deps)]);
    const language = node.blog?.language || "en";
    const byId = new Map(asWriterFigures(records).map((f) => [f.id, f] as const));
    const newest = new Map(asWriterFigures(usable).map((f) => [f.key, f] as const));
    for (const from of stated) {
      const was = byId.get(from.id);
      if (!was) continue;
      const now = newest.get(was.key) ?? null;
      const withdrawn = !now && records.some((r) => r.id === from.id && r.status === "withdrawn");
      const newer = now && (now.id !== from.id || figureNumber(now, language) !== from.said);
      if (!withdrawn && !newer) continue;
      const line = figureLine(was, was.words);
      const figure = figureSwaps(node.body, { brand, language, stated, records: byId, from, to: now });
      // Two in one sentence can't both be changed at once: the second waits for the next review.
      const taken = evidence.some((e) => e.figure!.swaps.some((s) => figure?.swaps.some((x) => x.old === s.old)));
      if (!figure?.swaps.length || taken) notes.push(changeByHandSaid(line, withdrawn));
      else evidence.push({ kind: "own_figure", text: figureLine(now ?? was, (now ?? was).words), url: null, year: null, detail: now ? "approved since this article was written" : "withdrawn by your team", figure });
    }
  } catch (err) {
    console.warn(`[refresh] the brand's figures couldn't be read: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    notes.push(OWN_FIGURES_UNREAD);
  }
  return { evidence, notes };
}

/** The change each own_figure makes, as a proposal: every place in one, so a number is never half changed. */
export function figureProposals(body: string, evidence: readonly ReviewEvidence[], dismissed: ReadonlySet<string>, fingerprintOf: (kind: ProposalKind, evidence: ReviewEvidence[]) => string): ReviewProposal[] {
  const out: ReviewProposal[] = [];
  for (const e of evidence) {
    const [first, ...also] = e.figure?.swaps ?? [];
    if (e.kind !== "own_figure" || !first) continue;
    // Edited since the review read it: the next one looks again.
    if ([first, ...also].some((s) => body.split(s.old).length !== 2)) continue;
    const { from, to } = e.figure!;
    const kind = to ? "own_newer" : "own_withdrawn";
    const fingerprint = fingerprintOf(kind, [e]);
    if (dismissed.has(fingerprint)) continue;
    out.push({
      id: `p${out.length + 1}`,
      kind,
      old: first.old,
      new: first.new,
      ...(also.length ? { also } : {}),
      figure: { from, to },
      after: null,
      evidenceIds: [e.id],
      why: to ? "Your team approved a newer count" : "Your team withdrew this figure",
      real: true,
      ticked: true,
      fingerprint,
      source: null,
    });
  }
  return out;
}

/** What the article states once these changes are in its copy. */
export function ownFiguresAfter(body: string, stated: readonly StatedFigure[] | undefined, applied: readonly ReviewProposal[]): StatedFigure[] {
  const changes = new Map(applied.flatMap((p) => (p.figure ? [[p.figure.from, p.figure.to] as const] : [])));
  return stillStated(body, (stated ?? []).flatMap((s) => (changes.has(s.id) ? (changes.get(s.id) ?? []) : s)));
}
