import { toPlainText } from "@/lib/search/text";
import type { LifecycleDraft, LifecycleNode, WaitConfig } from "@/lib/types/lifecycle";
import type { DraftPart } from "@/lib/types/aiDraft";

/**
 * A product journey's draft as parts (Work task 56): each email's subject, preview and body, each
 * wait and each condition, in the order a person goes through the journey. Generate's drafts,
 * Vizzy's, and a launch's on the new engine all read this way. Pure.
 */

/** The nodes in the order a person reaches them from the start, then any the start doesn't reach. */
function flowOrder(draft: LifecycleDraft): LifecycleNode[] {
  const byId = new Map(draft.graph.nodes.map((n) => [n.id, n] as const));
  const next = new Map<string, string[]>();
  for (const e of draft.graph.edges) next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  const seen = new Set<string>();
  const out: LifecycleNode[] = [];
  const queue = draft.graph.nodes.filter((n) => n.type === "trigger").map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    const node = byId.get(id);
    if (!node) continue;
    seen.add(id);
    out.push(node);
    queue.push(...(next.get(id) ?? []));
  }
  for (const n of draft.graph.nodes) if (!seen.has(n.id)) out.push(n);
  return out;
}

/** A wait in words that change when its timing does. */
const waitText = (w: WaitConfig | undefined): string =>
  w
    ? [`${w.minHours} hours`, w.sinceEnrolHours !== undefined ? `${w.sinceEnrolHours} hours since joining` : "", w.after ?? "", w.differentLocalDay ? "another day" : "", w.windowExemptHours !== undefined ? `${w.windowExemptHours} hours send now` : ""]
        .filter(Boolean)
        .join(", ")
    : "";

export function lifecycleDraftParts(draft: LifecycleDraft): DraftPart[] {
  const pools = new Map(draft.pools.map((p) => [p.id, p] as const));
  const done = new Set<string>();
  const parts: DraftPart[] = [];
  for (const node of flowOrder(draft)) {
    if (node.type === "email") {
      const pool = node.data.poolId ? pools.get(node.data.poolId) : undefined;
      if (!pool || done.has(pool.id)) continue;
      done.add(pool.id);
      for (const item of pool.items) {
        const key = `email:${pool.id}:${item.id}`;
        parts.push({ key: `${key}:subject`, kind: "subject", text: item.subject });
        if (item.previewText?.trim()) parts.push({ key: `${key}:preview`, kind: "preview", text: item.previewText });
        parts.push({ key: `${key}:body`, kind: "body", text: toPlainText(item.body, "html") });
      }
    } else if (node.type === "wait") {
      parts.push({ key: `wait:${node.id}`, kind: "wait", text: waitText(node.data.wait) });
    } else if (node.type === "condition") {
      parts.push({ key: `condition:${node.id}`, kind: "condition", text: JSON.stringify(node.data.branches ?? []) });
    }
  }
  return parts;
}
