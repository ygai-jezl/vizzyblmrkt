import { describe, expect, it } from "vitest";
import type { JourneyGraph } from "@/lib/types/journey";
import { launchGraphParts } from "./launch";

// A launch's welcome emails on the original engine, as parts (Work task 56). Made up copy.

const graph = {
  nodes: [
    { id: "w1", type: "wait", position: { x: 0, y: 200 }, data: { waitHours: 24 } },
    { id: "e2", type: "email", position: { x: 0, y: 300 }, data: { subject: "Still there?", body: "<p>A <b>nudge</b></p>" } },
    { id: "t", type: "trigger", position: { x: 0, y: 0 }, data: {} },
    {
      id: "e1",
      type: "email",
      position: { x: 0, y: 100 },
      data: { subject: "Welcome", body: "<p>Hi</p>", abTest: { enabled: true, splitPercent: 50, variants: [{ variantId: "b", subject: "Hello", body: "<p>Hey</p>" }] } },
    },
    { id: "lost", type: "email", position: { x: 0, y: 400 }, data: { subject: "Orphan", body: "" } },
  ],
  edges: [
    { id: "a", source: "t", target: "e1", sourceHandle: null },
    { id: "b", source: "e1", target: "w1", sourceHandle: null },
    { id: "c", source: "w1", target: "e2", sourceHandle: null },
  ],
} as unknown as JourneyGraph;

describe("launchGraphParts", () => {
  it("reads the emails in the order a person gets them, with each test variant and wait, then any unreached node", () => {
    expect(launchGraphParts(graph).map((p) => [p.key, p.text])).toEqual([
      ["email:e1:subject", "Welcome"],
      ["email:e1:body", "Hi"],
      ["email:e1:b:subject", "Hello"],
      ["email:e1:b:body", "Hey"],
      ["wait:w1", "24 hours"],
      ["email:e2:subject", "Still there?"],
      ["email:e2:body", "A nudge"],
      ["email:lost:subject", "Orphan"],
      ["email:lost:body", ""],
    ]);
  });
});

describe("launchGraphParts with a split", () => {
  const n = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const e = (source: string, target: string, sourceHandle: string | null = null) => ({ id: `${source}-${target}`, source, target, sourceHandle });
  const nodes = [
    n("t", "trigger"),
    n("c", "condition", { branches: [{ id: "b1", conditions: [] }] }),
    n("e1", "email", { subject: "One", body: "<p>One</p>" }),
    n("w1", "wait", { waitHours: 24 }),
    n("e2", "email", { subject: "Two", body: "<p>Two</p>" }),
    n("e3", "email", { subject: "Three", body: "<p>Three</p>" }),
  ];
  const edges = [e("t", "c"), e("c", "e1", "b1"), e("c", "e3", "default"), e("e1", "w1"), e("w1", "e2")];
  const keys = (g: { nodes: unknown[]; edges: unknown[] }) => launchGraphParts(g as unknown as JourneyGraph).map((p) => p.key);

  it("walks each branch to its end, by its handle, whatever order the edges are saved in", () => {
    const order = ["condition:c", "email:e1:subject", "email:e1:body", "wait:w1", "email:e2:subject", "email:e2:body", "email:e3:subject", "email:e3:body"];
    expect(keys({ nodes, edges })).toEqual(order);
    expect(keys({ nodes, edges: [...edges].reverse() })).toEqual(order);
  });

  it("keeps the other branch's order when one branch grows", () => {
    const grown = keys({ nodes: [...nodes, n("w0", "wait", { waitHours: 2 })], edges: [e("t", "c"), e("c", "w0", "b1"), e("w0", "e1"), e("c", "e3", "default"), e("e1", "w1"), e("w1", "e2")] });
    expect(grown.filter((k) => k !== "wait:w0")).toEqual(keys({ nodes, edges }));
  });
});
