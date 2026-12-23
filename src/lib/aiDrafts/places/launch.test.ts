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
