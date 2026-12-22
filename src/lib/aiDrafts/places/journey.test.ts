import { describe, expect, it } from "vitest";
import type { LifecycleDraft } from "@/lib/types/lifecycle";
import { lifecycleDraftParts } from "./journey";

// A journey draft as parts, in the order a person goes through it (Work task 56). Made up journey.

const item = (id: string, subject: string, previewText: string | null = null) => ({ id, label: id, subject, previewText, body: `<p>${subject} body</p>`, format: "branded" as const, messageClass: "marketing" as const, personalization: "none" as const });
const node = (id: string, type: "trigger" | "email" | "wait" | "condition" | "exit", data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target });

const draft = {
  graph: {
    // Stored out of order: the parts follow the edges from the start.
    nodes: [node("e2", "email", { poolId: "nudge" }), node("w1", "wait", { wait: { minHours: 24 } }), node("t", "trigger"), node("e1", "email", { poolId: "welcome" }), node("x", "exit"), node("c1", "condition", { branches: [] })],
    edges: [edge("t", "e1"), edge("e1", "w1"), edge("w1", "e2"), edge("e2", "x")],
  },
  pools: [
    { id: "welcome", label: "Welcome", items: [item("i_welcome", "Welcome to Lumen", "Start here")] },
    { id: "nudge", label: "Nudge", items: [item("i_nudge", "Your first note")] },
  ],
  settings: {},
} as unknown as LifecycleDraft;

describe("lifecycleDraftParts", () => {
  it("lists each email's subject, preview and body, each wait and condition, in the journey's order", () => {
    expect(lifecycleDraftParts(draft).map((p) => [p.key, p.text])).toEqual([
      ["email:welcome:i_welcome:subject", "Welcome to Lumen"],
      ["email:welcome:i_welcome:preview", "Start here"],
      ["email:welcome:i_welcome:body", "Welcome to Lumen body"],
      ["wait:w1", "24 hours"],
      ["email:nudge:i_nudge:subject", "Your first note"],
      ["email:nudge:i_nudge:body", "Your first note body"],
      // Not reached from the start: last.
      ["condition:c1", "[]"],
    ]);
  });

  it("lists a pool once when two email nodes send from it", () => {
    const twice = { ...draft, graph: { ...draft.graph, nodes: [...draft.graph.nodes, node("e3", "email", { poolId: "welcome" })] } } as LifecycleDraft;
    expect(lifecycleDraftParts(twice).filter((p) => p.key === "email:welcome:i_welcome:subject")).toHaveLength(1);
  });
});
