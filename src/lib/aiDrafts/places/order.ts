/**
 * A journey's nodes in the order a person goes through them: from each start, down one branch to
 * its end before the next, then any node no start reaches, in stored order. A split's branches go
 * by their handle, then their target, never by where their edges sit in the list, so a change in
 * one branch never moves the parts of another, and a graph saved with its edges reordered reads
 * the same. A node two branches share sits where it is first reached. Both journey engines read
 * this way. Pure.
 */
export function flowOrder<N extends { id: string; type: string }>(
  nodes: readonly N[],
  edges: readonly { source: string; target: string; sourceHandle?: string | null }[],
): N[] {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const next = new Map<string, { target: string; handle: string }[]>();
  for (const e of edges) next.set(e.source, [...(next.get(e.source) ?? []), { target: e.target, handle: e.sourceHandle ?? "" }]);
  for (const list of next.values()) list.sort((a, b) => a.handle.localeCompare(b.handle) || a.target.localeCompare(b.target));
  const seen = new Set<string>();
  const out: N[] = [];
  for (const start of nodes.filter((n) => n.type === "trigger")) {
    const stack = [start.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      const node = byId.get(id);
      if (!node) continue;
      seen.add(id);
      out.push(node);
      // Pushed last first, so the first branch is walked to its end first.
      const children = next.get(id) ?? [];
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!.target);
    }
  }
  for (const n of nodes) if (!seen.has(n.id)) out.push(n);
  return out;
}
