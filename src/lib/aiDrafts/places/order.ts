/**
 * A journey's nodes in the order a person reaches them from its start, following the edges, then
 * any node the start doesn't reach, in stored order. Both journey engines read this way. Pure.
 */
export function flowOrder<N extends { id: string; type: string }>(nodes: readonly N[], edges: readonly { source: string; target: string }[]): N[] {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  const seen = new Set<string>();
  const out: N[] = [];
  const queue = nodes.filter((n) => n.type === "trigger").map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    const node = byId.get(id);
    if (!node) continue;
    seen.add(id);
    out.push(node);
    queue.push(...(next.get(id) ?? []));
  }
  for (const n of nodes) if (!seen.has(n.id)) out.push(n);
  return out;
}
