// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { OWN_POST_WORDS } from "@/lib/carousel/words";
import { CreatePanel } from "./CreatePanel";
import { CreateWizard } from "./CreateWizard";

/** Choosing a LinkedIn post that stands on its own in Create, and its row in the list (CAROUSELS_ENABLED). The brand is made up. */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let sent: Array<{ url: string; body: Record<string, unknown> }>;
let answer: { status: number; body: unknown };

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => {
  const b = button(text);
  if (!b) throw new Error(`no button ${text}`);
  await act(async () => b.click());
  await flush();
};
const typeName = (value: string) =>
  act(async () => {
    const box = container.querySelector<HTMLInputElement>('input[placeholder^="e.g. Weekly"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  sent = [];
  answer = { status: 200, body: { plan: { id: "plan_1" } } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, body: init.body ? JSON.parse(String(init.body)) : {} });
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** The wizard on its last step. */
const atTopology = async (over: Record<string, unknown> = {}) => {
  await act(async () => root.render(createElement(CreateWizard, { workspaceId: "ws_1", topics: [], initialSources: [], ownPosts: true, onCreated: () => undefined, onCancel: () => undefined, ...over })));
  await typeName("Why our ovens open at 4am");
  for (let i = 0; i < 3; i++) await press("Next");
};

describe("a LinkedIn post on its own in Create", () => {
  it("is offered beside a newsletter and a blog only where the brand may make one", async () => {
    await atTopology();
    expect(["Newsletter", "Blog (SEO/GEO)", "LinkedIn post"].map((t) => Boolean(button(t)))).toEqual([true, true, true]);
    expect(container.textContent).toContain(OWN_POST_WORDS.hubHint);
    act(() => root.unmount());
    root = createRoot(container);
    await atTopology({ ownPosts: false });
    expect(button("LinkedIn post")).toBeUndefined();
    expect(container.textContent).toContain("The comprehensive centerpiece.");
  });

  it("asks for nothing around it, and sends one post with no spokes", async () => {
    await atTopology();
    expect(container.textContent).toContain("Spoke channels");
    await press("LinkedIn post");
    expect(container.textContent).not.toContain("Spoke channels");
    expect(container.textContent).not.toContain("pre-hub teaser");
    expect(container.textContent).toContain(OWN_POST_WORDS.note);
    await press("Build workflow");
    const made = sent.filter((s) => s.url.endsWith("/content-plans"));
    expect(made).toHaveLength(1);
    expect(made[0]!.body).toMatchObject({ name: "Why our ovens open at 4am", topology: { hubChannel: "linkedin", spokeChannels: [] } });
    expect(made[0]!.body).not.toHaveProperty("blog");
    expect(made[0]!.body).not.toHaveProperty("whatsNewFrom");
    // Changing back still offers the spokes a newsletter has.
    await press("Newsletter");
    expect(container.textContent).toContain("Spoke channels");
  });

  it("says why when the brand can't make one", async () => {
    await atTopology();
    await press("LinkedIn post");
    answer = { status: 403, body: { error: "not_included" } };
    await press("Build workflow");
    expect(container.textContent).toContain(OWN_POST_WORDS.notIncluded);
  });
});

describe("its row in the list", () => {
  const plan = (nodes: Array<{ type: string; status: string }>, hubChannel = "linkedin") =>
    ({
      id: `plan_${nodes.length}_${nodes[0]?.status ?? "none"}_${hubChannel}`,
      name: "Why our ovens open at 4am",
      status: "ready",
      topology: { hubChannel, spokeChannels: [] },
      graph: { nodes: nodes.map((n, i) => ({ id: `n${i}`, channel: "linkedin", body: "", ...n })), edges: [] },
    }) as unknown as ContentPlan;
  const rowOf = async (p: ContentPlan) => {
    await act(async () => root.render(createElement(CreatePanel, { key: p.id, workspaceId: "ws_1", initialPlans: [p], topics: [], initialSources: [] })));
    return container.querySelector("li")!.textContent;
  };

  it("says what it is and whether it is written, not how many spokes it has", async () => {
    expect(await rowOf(plan([{ type: "hub", status: "generated" }]))).toContain("LinkedIn post · written");
    expect(await rowOf(plan([{ type: "hub", status: "empty" }]))).toContain("LinkedIn post · not written yet");
    expect(await rowOf(plan([]))).toContain("LinkedIn post · not built yet");
    // Posts someone added beside it are counted, as in any workflow.
    expect(await rowOf(plan([{ type: "hub", status: "approved" }, { type: "spoke", status: "empty" }]))).toContain("LinkedIn post · 0 spokes · 1/2 generated");
    expect(await rowOf(plan([{ type: "hub", status: "generated" }], "newsletter"))).toContain("newsletter hub · 0 spokes · 1/1 generated");
  });
});
