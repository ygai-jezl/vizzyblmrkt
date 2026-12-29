import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { asWriterFigures } from "@/lib/brandFigures/forWriting";
import { brandWords } from "@/lib/brandFigures/offers";
import { statedNow } from "@/lib/brandFigures/articles";
import { figureSwaps, placeOf, saidElsewhere, saidTogether } from "@/lib/brandFigures/stated";
import { figuresById, usableFigures, type FigureDeps } from "@/lib/brandFigures/store";
import { figureLine, figureNumber, periodWords, roughSize } from "@/lib/brandFigures/words";
import type { TenantContext } from "@/lib/tenant/types";
import type { ProposalKind, ReviewEvidence, ReviewProposal, Swap } from "@/lib/types/articleRefresh";
import type { ContentNode } from "@/lib/types/contentPlan";

/**
 * The brand's own figures in a refresh review (BRAND_FIGURES_ENABLED): one the article states that
 * the team has since approved for a newer month is swapped in, and one they withdrew comes out. Both
 * are worked out here, with no model, and a person applies them like any other change.
 */

/** Every place one proposal changes. */
export const swapsOf = (p: Pick<ReviewProposal, "old" | "new" | "also">): Swap[] => (p.old === null ? [] : [{ old: p.old, new: p.new }, ...(p.also ?? [])]);

/** Said when a figure moved on but code can't change every place the article says it. */
export const changeByHandSaid = (line: string, withdrawn: boolean) =>
  `Your team ${withdrawn ? "withdrew" : "approved a newer count for"} “${line}”, but this review can't change every place the article says it. Change it yourself in the article.`;

/** Said when the article reads a figure beside one of the same month that has no newer count yet. */
export const besideOlderSaid = (line: string, still: string) =>
  `Your team approved a newer count for “${line}”, but the article says it beside “${still}”, which has no newer count approved. Approve one for that too and review again, or change both yourself in the article.`;

/** Said when a figure's new number is of another size, which words round it may still describe. */
export const sizeSaid = (from: string, to: string) => `“${from}” becomes “${to}”. Read the words round it before you apply: they may still describe the old number, such as “hundreds” or “less than half”.`;

/** Said when a change leaves the same number in other words of the article, which may be about something else. */
export const alsoSaid = (said: string, places: readonly string[]) =>
  `“${said}” is also in words this review leaves as they are. If you apply the change to your figure, check them: ${places.map((t) => `“${t.length > 90 ? `${t.slice(0, 90).trimEnd()}…` : t}”`).join(" ")}`;

export const OWN_FIGURES_UNREAD = "Your figures couldn't be read, so this review didn't look for newer or withdrawn ones.";

export async function ownFigureEvidence(ctx: TenantContext, node: Pick<ContentNode, "body" | "blog">, deps: FigureDeps = {}): Promise<{ evidence: Omit<ReviewEvidence, "id">[]; byHand: string[]; notes: string[] }> {
  const evidence: Omit<ReviewEvidence, "id">[] = [];
  const byHand: string[] = [];
  const notes: string[] = [];
  const language = node.blog?.language || "en";
  if (!isBrandFiguresEnabled() || !node.blog?.ownFigures) return { evidence, byHand, notes };
  try {
    const stated = await statedNow(ctx, node, deps);
    if (!stated) return { evidence, byHand, notes };
    const [records, usable, { brand }] = await Promise.all([figuresById(ctx, stated.figures.map((s) => s.id), deps), usableFigures(ctx, deps), brandWords(ctx, deps)]);
    const byId = new Map(asWriterFigures(records).map((f) => [f.id, f] as const));
    const newest = new Map(asWriterFigures(usable).map((f) => [f.key, f] as const));
    const moving = stated.figures.flatMap((from) => {
      const was = byId.get(from.id);
      if (!was) return [];
      const now = newest.get(was.key) ?? null;
      const withdrawn = !now && records.some((r) => r.id === from.id && r.status === "withdrawn");
      const newer = now && (now.id !== from.id || figureNumber(now, language) !== from.said);
      return withdrawn || newer ? [{ from, was, now }] : [];
    });
    // Newer months of figures read as one month's are one change: half of it would set two months side by side.
    const groups = moving.reduce<(typeof moving)[]>((all, m) => {
      const joins = (g: typeof moving) => Boolean(m.now) && g.some((o) => o.now && saidTogether(node.body, stated, o.from.ref, m.from.ref));
      return [...all.filter((g) => !joins(g)), [...all.filter(joins).flat(), m]];
    }, []);
    for (const group of groups) {
      // One beside it that the team has approved no newer month of: approving that one too is the easy way out.
      const behind = group.flatMap(({ from, now }) =>
        !now || periodWords(now.period, language) === from.dates ? [] : stated.figures.filter((o) => o.dates === from.dates && !moving.some((m) => m.now && m.from.ref === o.ref) && saidTogether(node.body, stated, from.ref, o.ref)),
      );
      const still = behind.flatMap((o) => byId.get(o.id) ?? [])[0];
      if (still) {
        byHand.push(...group.map(({ was }) => besideOlderSaid(figureLine(was, was.words), figureLine(still, still.words))));
        continue;
      }
      const figure = figureSwaps(node.body, { brand, language, stated, records: byId, changes: group.map(({ from, now }) => ({ from: from.id, to: now })) });
      if (!figure?.swaps.length) {
        byHand.push(...group.map(({ was, now }) => changeByHandSaid(figureLine(was, was.words), !now)));
        continue;
      }
      // The number, and the old month when the figure moves to another, in words that may be about something else.
      const gone = group.flatMap(({ from, now }) => [from.said, ...(now && periodWords(now.period, language) !== from.dates ? [from.dates] : [])]);
      for (const words of new Set(gone)) {
        const elsewhere = saidElsewhere(node.body, stated, words, language);
        if (elsewhere.length) notes.push(alsoSaid(words, elsewhere));
      }
      notes.push(...group.flatMap(({ from, was, now }) => (now && roughSize(now) !== roughSize(was) ? [sizeSaid(from.said, figureNumber(now, language))] : [])));
      const text = group.map(({ was, now }) => figureLine(now ?? was, (now ?? was).words)).join("; ");
      evidence.push({ kind: "own_figure", text, url: null, year: null, detail: group[0]!.now ? "approved since this article was written" : "withdrawn by your team", figure });
    }
  } catch (err) {
    console.warn(`[refresh] the brand's figures couldn't be read: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    notes.push(OWN_FIGURES_UNREAD);
  }
  return { evidence, byHand, notes };
}

/**
 * Of these changes, the ones that are no longer what the team decided: a review can wait for days, and
 * by then its newer count may be withdrawn or replaced, or a withdrawn figure approved again. All of
 * them when the figures can't be read, so an article never gains a number nobody could check.
 */
export async function staleFigureChanges(ctx: TenantContext, proposals: readonly ReviewProposal[], language: string, deps: FigureDeps = {}): Promise<ReviewProposal[]> {
  const own = proposals.filter((p) => p.figure);
  if (!own.length) return [];
  try {
    const moves = (p: ReviewProposal) => [p.figure!, ...(p.figure!.with ?? [])];
    const records = new Map((await figuresById(ctx, own.flatMap(moves).map((m) => m.to?.id ?? m.from), deps)).map((f) => [f.id, f] as const));
    return own.filter((p) =>
      moves(p).some(({ from, to }) => {
        const now = records.get(to?.id ?? from);
        return to ? now?.status !== "approved" || figureNumber(now, language) !== to.said : now?.status !== "withdrawn";
      }),
    );
  } catch (err) {
    console.warn(`[refresh] the brand's figures couldn't be read to apply a change: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return own;
  }
}

/** The change each own_figure makes, as a proposal: every place in one, so a number is never half changed. */
export function figureProposals(body: string, evidence: readonly ReviewEvidence[], dismissed: ReadonlySet<string>, fingerprintOf: (kind: ProposalKind, evidence: ReviewEvidence[]) => string): ReviewProposal[] {
  const out: ReviewProposal[] = [];
  for (const e of evidence) {
    const [first, ...also] = e.figure?.swaps ?? [];
    if (e.kind !== "own_figure" || !first) continue;
    // Edited since the review read it: the next one looks again.
    if ([first, ...also].some((s) => placeOf(body, s.old) === null)) continue;
    const { swaps: _swaps, ...figure } = e.figure!;
    const { to } = figure;
    const kind = to ? "own_newer" : "own_withdrawn";
    const fingerprint = fingerprintOf(kind, [e]);
    if (dismissed.has(fingerprint)) continue;
    out.push({
      id: `p${out.length + 1}`,
      kind,
      old: first.old,
      new: first.new,
      ...(first.reads ? { reads: first.reads } : {}),
      ...(also.length ? { also } : {}),
      figure,
      after: null,
      evidenceIds: [e.id],
      why: to ? `Your team approved ${figure.with ? "newer counts" : "a newer count"}` : "Your team withdrew this figure",
      real: true,
      ticked: true,
      fingerprint,
      source: null,
    });
  }
  return out;
}
