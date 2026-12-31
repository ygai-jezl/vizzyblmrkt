// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StrategyView } from "@/lib/brandStrategy/adminApi";
import { RESULT_WORDS as W } from "@/lib/results/words";
import type { Strategy } from "@/lib/types/brandStrategy";

/** The quarter's goal on the Strategy tab: how they'll know is the brand's one number, picked on Insights and never typed here (BRAND_RESULT_ENABLED). */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));

const { BrandMapStrategy } = await import("./BrandMapStrategy");

const GOAL = { text: "Fill the February classes", measure: "enquiries", measureKey: null, from: "typed", setAt: "" };
const NUMBER = { name: "Workshop bookings", source: "From Kiln Club" };
const viewOf = (over: Partial<StrategyView>, goal: typeof GOAL | null = GOAL): StrategyView =>
  ({
    rev: 3,
    state: "draft",
    draft: { focusSituationIds: [], audiences: [], competitors: [], claims: [], isNotProposals: [], goal, sources: [] } as unknown as Strategy,
    approved: null,
    situations: [],
    competitors: [],
    identity: { category: "", statement: "", isNot: [], avoid: [] },
    goalStart: { want: "", goals: [] },
    finder: { on: false, granted: false, quickUsed: false, used: 0, limit: null },
    canPropose: false,
    canMonitor: false,
    joined: false,
    suggestion: null,
    ...over,
  }) as StrategyView;

let root: Root;
let host: HTMLDivElement;
let shown: StrategyView;
let sent: unknown[];

const section = () => [...host.querySelectorAll("section")].find((s) => s.textContent!.includes("The quarter's goal"))!;
const words = () => [...section().querySelectorAll("p")].map((p) => p.textContent!.trim());
const link = () => section().querySelector("a");
const button = (name: string) => [...section().querySelectorAll("button")].find((b) => b.textContent === name)!;
const field = (label: string) => section().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const press = (name: string) => act(async () => button(name).click());
const mount = async (view: StrategyView, canEdit = true) => {
  shown = view;
  await act(async () => root.render(createElement(BrandMapStrategy, { canEdit })));
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)));
      return Response.json({ strategy: shown });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("how they'll know", () => {
  it("is the number the brand picked, with where to change it, in place of what was typed", async () => {
    await mount(viewOf({ goalNumber: { picked: NUMBER } }));
    expect(words()).toEqual(["“Fill the February classes”", "How we'll know: Workshop bookings · From Kiln Club Change the number"]);
    expect(link()!.getAttribute("href")).toBe("/admin/analytics?number=change");
  });

  it("isn't typed here: the box is gone, and saving the goal leaves what was typed before as it was", async () => {
    await mount(viewOf({ goalNumber: { picked: NUMBER } }));
    await press("Edit");
    expect(field("The goal")!.value).toBe("Fill the February classes");
    expect(field("How we'll know")).toBeNull();
    // Still said, while the goal is being edited.
    expect(words()).toEqual(["How we'll know: Workshop bookings · From Kiln Club Change the number"]);
    await press("Save goal");
    expect(sent).toEqual([{ baseRev: 3, goal: { text: "Fill the February classes", measure: "enquiries" } }]);
  });

  it("asks an admin to pick one while there is none, beside what was typed", async () => {
    await mount(viewOf({ goalNumber: { picked: null } }));
    expect(words()).toEqual(["“Fill the February classes” · measure: enquiries", "How we'll know: Pick your one number"]);
    expect(link()!.textContent).toBe(W.goalPick);
    expect(link()!.getAttribute("href")).toBe("/admin/analytics?number=change");
  });

  it("is shown to a member, who can't change it, and says nothing to one while none is picked", async () => {
    await mount(viewOf({ goalNumber: { picked: NUMBER } }), false);
    expect(words()).toEqual(["“Fill the February classes”", "How we'll know: Workshop bookings · From Kiln Club"]);
    expect(link()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(viewOf({ goalNumber: { picked: null } }), false);
    expect(words()).toEqual(["“Fill the February classes” · measure: enquiries"]);
  });

  it("asks nobody to pick one when it couldn't be looked up: they may have one", async () => {
    await mount(viewOf({ goalNumber: { unread: true } }));
    expect(words()).toEqual(["“Fill the February classes” · measure: enquiries", `How we'll know: ${W.unread}`]);
    expect(link()).toBeNull();
    await press("Edit");
    expect(field("How we'll know")).toBeNull();
  });

  it("is what somebody typed, in its own box, with the switch off", async () => {
    await mount(viewOf({}));
    expect(words()).toEqual(["“Fill the February classes” · measure: enquiries"]);
    expect(link()).toBeNull();
    await press("Edit");
    expect(field("How we'll know")!.value).toBe("enquiries");
  });
});
