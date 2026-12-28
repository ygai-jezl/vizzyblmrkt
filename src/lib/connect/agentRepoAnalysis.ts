import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isProposal, type RepoAnalysis } from "@/lib/types/repoAnalysis";
import { proves, type Evidence, type MapSection } from "./productMapSchema";
import { listRepoAnalyses, startRepoAnalysis } from "./repoAnalysis";

/**
 * "Learn from repo" for Vizzy (lifecycle_ops). Vizzy can START a read-only
 * analysis and READ a compact summary of what it found — items, whether each is
 * backed by verified code, gaps — but never code excerpts, and it can't accept
 * anything into the catalog: that's a person's decision on the review screen.
 */

type Result = { status: number; body: unknown };

/** Backed by code that runs (for a fact: where its value is kept, not just its type). */
const backed = (evidence: Evidence[], section: MapSection) => evidence.some((e) => proves(e, section));

export function summariseAnalysis(a: RepoAnalysis, connectionId: string) {
  const m = a.map;
  return {
    id: a.id,
    status: a.status,
    repos: a.repos.map((r) => ({ url: r.url, ref: r.ref })),
    createdAt: a.createdAt,
    finishedAt: a.finishedAt ?? null,
    error: a.error ?? null,
    acceptedAt: a.acceptedAt ?? null,
    stats: a.stats ? { files: a.stats.files, items: a.stats.items, verifiedItems: a.stats.verifiedItems } : null,
    reviewUrl: `/admin/products/${connectionId}`,
    map: m
      ? {
          summary: m.summary,
          onboardingSteps: m.onboardingSteps.map((s) => ({ id: s.id, label: s.label, completion: s.completion, detection: s.detection, confidence: s.confidence, backedByCode: backed(s.evidence, "onboardingSteps") })),
          events: m.events.map((e) => ({ name: e.name, when: e.when, confidence: e.confidence, backedByCode: backed(e.evidence, "events") })),
          traits: m.traits.map((t) => ({ key: t.key, type: t.type, confidence: t.confidence, backedByCode: backed(t.evidence, "traits") })),
          facts: m.facts.map((f) => ({ id: f.id, label: f.label, unit: f.unit ?? null, source: f.source, appliesWhen: f.appliesWhen || null, confidence: f.confidence, backedByCode: backed(f.evidence, "facts") })),
          glossary: m.glossary.map((g) => g.term),
          hooks: m.hooks.map((h) => ({ kind: h.kind, description: h.description })),
          warnings: m.warnings,
        }
      : null,
  };
}

/**
 * The newest run learned from code. A proposal from a builder's AI is never shown to Vizzy (its text came
 * from that builder's workspace, not from code, and no one has reviewed it): only that one waits for review.
 */
export async function agentGetRepoAnalysis(ctx: TenantContext, connectionId: string, db?: FirestoreLike): Promise<Result> {
  const runs = await listRepoAnalyses(ctx, connectionId, db);
  const latest = runs.find((a) => !isProposal(a));
  // Only one the Learn from repo tab shows: newer than the newest run learned from code.
  const proposal = runs.find((a) => isProposal(a) && a.status === "done" && !a.acceptedAt && (!latest || a.createdAt > latest.createdAt));
  const proposalWaiting = proposal ? { createdAt: proposal.createdAt, reviewUrl: `/admin/products/${connectionId}?tab=learn` } : null;
  if (!latest) return { status: 200, body: { analysis: null, reviewUrl: `/admin/products/${connectionId}`, proposalWaiting } };
  return { status: 200, body: { analysis: summariseAnalysis(latest, connectionId), proposalWaiting } };
}

export async function agentStartRepoAnalysis(ctx: TenantContext, connectionId: string, input: unknown, db?: FirestoreLike): Promise<Result> {
  const r = await startRepoAnalysis(ctx, connectionId, input, { db });
  if (!r.ok) return { status: r.status, body: { error: r.error, detail: r.detail } };
  return { status: 202, body: { analysis: summariseAnalysis(r.value.analysis, connectionId) } };
}
