import { newlyApproved, readOriginal } from "@/lib/content/create/aiOriginals";
import type { TenantContext } from "@/lib/tenant/types";
import type { BlogBrief, ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Made } from "@/lib/types/loopStamp";
import { researchDraftId, type DraftPart, type DraftTrigger, type PartChange, type SourceMark } from "@/lib/types/aiDraft";
import { isAiDraftsKeptEnabled } from "../flags";
import { keepDraft, pairDraft, type DraftDeps } from "../keep";

/**
 * A link as research and the article both write it, whatever its scheme, a leading www or a
 * closing slash: `https://www.example.com/a/` and `http://example.com/a` are one source. Pure.
 */
export function normUrl(url: string): string {
  const s = url.trim();
  try {
    const u = new URL(s);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[#].*$/, "").replace(/\/+$/, "");
  }
}

/** Every link an article's text holds, as normUrl writes it. Pure. */
export function linksIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s)\]>"'<]+/g)) out.add(normUrl(m[0].replace(/[.,;:!?]+$/, "")));
  return out;
}

/**
 * A brief's sources and the brand's own pages as parts (Work task 56): each by its link, with the
 * fact it may cite or the page's label, sorted, so reordering the brief never reads as a change.
 * `only: "research"` keeps just what research offered, leaving out rows a person added. Pure.
 */
export function researchParts(brief: Pick<BlogBrief, "sources" | "links">, only?: "research"): DraftPart[] {
  const seen = new Set<string>();
  const parts: DraftPart[] = [];
  const add = (key: string, kind: string, text: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    parts.push({ key, kind, text });
  };
  for (const s of brief.sources) if (!only || s.status !== "operator") add(`source:${normUrl(s.url)}`, "source", s.fact);
  for (const l of brief.links) if (!only || l.by === "research") add(`page:${normUrl(l.url)}`, "page", l.label);
  return parts.sort((a, b) => a.key.localeCompare(b.key));
}

const urlOf = (key: string) => key.slice(key.indexOf(":") + 1);

/** Research's marks on a pair's changes, from the approved article and the AI's (null when no AI original was kept). Pure. */
export function markSources(changes: PartChange[], article: string, aiArticle: string | null): PartChange[] {
  const used = linksIn(article);
  const aiUsed = aiArticle === null ? null : linksIn(aiArticle);
  return changes.map((c) => {
    let mark: SourceMark;
    if (c.state === "removed") mark = "removed";
    else if (c.state === "added") mark = "added";
    else if (used.has(urlOf(c.key))) mark = "kept";
    else if (!aiUsed) mark = "not_in_article";
    else mark = aiUsed.has(urlOf(c.key)) ? "cut" : "never_used";
    return { ...c, mark };
  });
}

/** Keep the sources a research run found, after the brief is saved, under the purpose it searched for. Never throws. */
export async function keepResearch(
  ctx: TenantContext,
  args: { workspaceId: string; planId: string; brief: BlogBrief; made: Made; kind: "blog_research" | "autopilot_research" },
  deps: DraftDeps = {},
): Promise<boolean> {
  const { brief } = args;
  return keepDraft(ctx, { id: researchDraftId(args.planId), kind: args.kind, parts: () => researchParts(brief, "research"), made: args.made, workspaceId: args.workspaceId, planId: args.planId }, deps);
}

/**
 * Pair the latest research with the brief and the article as approved: by a person on the canvas
 * (approve) or by being found live (found_live). The AI's article is read from its AI original,
 * where one was kept. Nothing with the switch off. Never throws.
 */
export async function pairResearch(
  ctx: TenantContext,
  args: { planId: string; brief: BlogBrief; hub: Pick<ContentNode, "id" | "body">; trigger: DraftTrigger; keptBefore?: string },
  deps: DraftDeps = {},
): Promise<boolean> {
  if (!isAiDraftsKeptEnabled()) return false;
  try {
    const ai = await readOriginal(ctx, args.planId, args.hub.id, { db: deps.db });
    const aiArticle = ai?.original.body ?? null;
    const { brief, hub } = args;
    const pair = await pairDraft(
      ctx,
      {
        id: researchDraftId(args.planId),
        parts: () => researchParts(brief),
        trigger: args.trigger,
        mark: (changes) => markSources(changes, hub.body, aiArticle),
        ...(args.keptBefore ? { keptBefore: args.keptBefore } : {}),
      },
      deps,
    );
    return Boolean(pair);
  } catch (err) {
    console.warn("[ai-drafts] pairing research failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/** A plan save that approved its blog article pairs its research. Nothing with the switch off. Never throws. */
export async function pairApprovedResearch(ctx: TenantContext, args: { before: ContentPlan; after: ContentPlan | null }, deps: DraftDeps = {}): Promise<boolean> {
  if (!isAiDraftsKeptEnabled() || !args.after?.blog) return false;
  try {
    const hub = newlyApproved(args.before, args.after).find((n) => n.type === "hub" && n.channel === "blog");
    if (!hub) return false;
    return pairResearch(ctx, { planId: args.before.id, brief: args.after.blog, hub, trigger: "approve", keptBefore: args.after.updatedAt }, deps);
  } catch (err) {
    console.warn("[ai-drafts] pairing research failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}
