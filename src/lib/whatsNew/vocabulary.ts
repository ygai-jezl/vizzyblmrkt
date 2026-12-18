import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { RepoAnalysis } from "@/lib/types/repoAnalysis";

/**
 * The product's own words, for What's new (Work task 39): what the model may call its screens and
 * features when it sorts and writes. From the product's catalog (its onboarding steps and glossary,
 * which its team wrote or accepted) and its latest finished Learn from repo map (the summary, and
 * each step with the files that prove it, so a file name in a pull request can be matched to a
 * step people know). Capped, and every `<` and `>` taken out: it goes inside a fenced block.
 */

export const VOCABULARY_LIMITS = { steps: 20, glossary: 40, definition: 160, summary: 600, mapSteps: 20, pathsPerStep: 3, chars: 4_000 } as const;

export interface ProductVocabulary {
  productName: string;
  summary: string;
  /** The catalog's onboarding steps, in order. */
  steps: string[];
  glossary: Array<{ term: string; definition: string }>;
  /** The latest map's steps with the paths of the files that prove them. */
  mapSteps: Array<{ label: string; paths: string[] }>;
}

const plain = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The vocabulary from a product and its latest map. Pure. */
export function vocabularyOf(conn: Pick<ProductConnection, "name" | "catalog">, analysis: Pick<RepoAnalysis, "map"> | null): ProductVocabulary {
  const L = VOCABULARY_LIMITS;
  const catalog = conn.catalog;
  const steps = [...(catalog?.onboardingSteps ?? [])]
    .sort((a, b) => a.order - b.order)
    .map((s) => plain(s.label, 120))
    .filter(Boolean)
    .slice(0, L.steps);
  const glossary = (catalog?.glossary ?? [])
    .map((g) => ({ term: plain(g.term, 80), definition: plain(g.definition, L.definition) }))
    .filter((g) => g.term)
    .slice(0, L.glossary);
  const map = analysis?.map ?? null;
  const mapSteps = (map?.onboardingSteps ?? [])
    .map((s) => ({
      label: plain(s.label, 120),
      paths: (s.evidence ?? [])
        .filter((e) => e.kind !== "test")
        .map((e) => plain(e.path, 300))
        .filter(Boolean)
        .slice(0, L.pathsPerStep),
    }))
    .filter((s) => s.label)
    .slice(0, L.mapSteps);
  return { productName: plain(conn.name, 120), summary: plain(map?.summary, L.summary), steps, glossary, mapSteps };
}

/** The vocabulary as the prompts show it, cut to VOCABULARY_LIMITS.chars. Pure. */
export function vocabularyText(v: ProductVocabulary): string {
  const parts: string[] = [`Product: ${v.productName || "(unnamed)"}`];
  if (v.summary) parts.push(`What it is: ${v.summary}`);
  if (v.steps.length) parts.push(`Its onboarding steps: ${v.steps.join("; ")}`);
  if (v.glossary.length) parts.push(`Its words:\n${v.glossary.map((g) => `- ${g.term}${g.definition ? `: ${g.definition}` : ""}`).join("\n")}`);
  if (v.mapSteps.length) parts.push(`Where its steps live in the code:\n${v.mapSteps.map((s) => `- ${s.label}${s.paths.length ? `: ${s.paths.join(", ")}` : ""}`).join("\n")}`);
  const text = parts.join("\n\n");
  return text.length > VOCABULARY_LIMITS.chars ? text.slice(0, VOCABULARY_LIMITS.chars) : text;
}

/** The product's words a line may use without its source naming them: its name, step labels and glossary terms. Pure. */
export function knownNames(v: ProductVocabulary): string[] {
  return [v.productName, ...v.steps, ...v.glossary.map((g) => g.term)].filter(Boolean);
}

/** The latest finished Learn from repo map for a product, or null. */
export async function latestMap(ctx: TenantContext, connectionId: string, deps: { db?: FirestoreLike } = {}): Promise<RepoAnalysis | null> {
  const runs = await forTenant(ctx, deps.db)
    .repoAnalyses.find({ where: [["connectionId", "==", connectionId]], limit: 21 })
    .catch(() => [] as RepoAnalysis[]);
  const done = runs.filter((r) => (r.status === "done" || r.status === "incomplete") && r.map);
  done.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return done[0] ?? null;
}
