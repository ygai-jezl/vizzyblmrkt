// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";
import { RELEASE_KIND_WORDS } from "@/lib/pressReleases/words";
import { CreatePanel } from "./CreatePanel";
import { CreateWizard } from "./CreateWizard";

/** Choosing a press release in Create, and its row in the list (PRESS_RELEASES_ENABLED). Wrenfold Cycles is made up. */

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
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
  await act(async () => root.render(createElement(CreateWizard, { workspaceId: "ws_1", topics: [], initialSources: [], releases: true, onCreated: () => undefined, onCancel: () => undefined, ...over })));
  await typeName("Repair van for villages");
  for (let i = 0; i < 3; i++) await press("Next");
};

describe("a press release in Create", () => {
  it("is offered last, only where the brand may write one", async () => {
    await atTopology({ ownPosts: true });
    const choices = [...container.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((t) => ["Newsletter", "Blog (SEO/GEO)", "LinkedIn post", "Press release"].includes(t ?? ""));
    expect(choices).toEqual(["Newsletter", "Blog (SEO/GEO)", "LinkedIn post", "Press release"]);
    expect(container.textContent).toContain(RELEASE_KIND_WORDS.hubHint(true));
    act(() => root.unmount());
    root = createRoot(container);
    await atTopology();
    expect(container.textContent).toContain(RELEASE_KIND_WORDS.hubHint(false));
  });

  it("is mentioned nowhere with its switch off", async () => {
    await act(async () => root.render(createElement(CreateWizard, { workspaceId: "ws_1", topics: [], initialSources: [], ownPosts: true, onCreated: () => undefined, onCancel: () => undefined })));
    await typeName("Repair van for villages");
    for (let i = 0; i < 4; i++) {
      expect(container.textContent?.toLowerCase(), `step ${i + 1}`).not.toContain("press release");
      if (i < 3) await press("Next");
    }
  });

  it("asks for nothing around it, and sends one release with no spokes", async () => {
    await atTopology();
    expect(container.textContent).toContain("Spoke channels");
    await press("Press release");
    expect(container.textContent).not.toContain("Spoke channels");
    expect(container.textContent).not.toContain("pre-hub teaser");
    expect(container.textContent).toContain(RELEASE_KIND_WORDS.note);
    await press("Build workflow");
    const made = sent.filter((s) => s.url.endsWith("/content-plans"));
    expect(made).toHaveLength(1);
    expect(made[0]!.body).toMatchObject({ name: "Repair van for villages", topology: { hubChannel: PRESS_RELEASE_CHANNEL, spokeChannels: [] } });
    expect(made[0]!.body).not.toHaveProperty("blog");
    expect(made[0]!.body).not.toHaveProperty("whatsNewFrom");
    // Changing back still offers the spokes a newsletter has.
    await press("Newsletter");
    expect(container.textContent).toContain("Spoke channels");
  });

  it("opens its own page, with nothing to lay out first", async () => {
    answer = { status: 200, body: { plan: { id: "plan_1", topology: { hubChannel: PRESS_RELEASE_CHANNEL, spokeChannels: [] } } } };
    await act(async () => root.render(createElement(CreatePanel, { workspaceId: "ws_1", initialPlans: [], topics: [], initialSources: [], releases: true })));
    await typeName("Repair van for villages");
    for (let i = 0; i < 3; i++) await press("Next");
    await press("Press release");
    await press("Build workflow");
    expect(sent.map((s) => s.url).filter((url) => url.includes("content-plans"))).toEqual(["/api/admin/workspace/ws_1/content-plans"]);
    expect(push.mock.calls).toEqual([["/admin/workspace/ws_1/create/plan_1/release"]]);
  });

  it("says so when its news is an angle that was suggested, until somebody has changed it", async () => {
    answer = { status: 200, body: { spark: "A van for 12 villages.", basis: "brand", draftId: "ad_an_1", plan: { id: "plan_1" } } };
    const made = async (hub: string, edit?: string) => {
      sent = [];
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(createElement(CreateWizard, { workspaceId: "ws_1", topics: [], initialSources: [], releases: true, suggestAngle: true, onCreated: () => undefined, onCancel: () => undefined })));
      await typeName("Repair van for villages");
      await press("Next");
      await press("Suggest an angle");
      if (edit)
        await act(async () => {
          const box = [...container.querySelectorAll("textarea")].find((b) => b.value === "A van for 12 villages.")!;
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, edit);
          box.dispatchEvent(new Event("input", { bubbles: true }));
        });
      for (const step of ["Next", "Next", hub, "Build workflow"]) await press(step);
      const { scope, newsSuggested } = sent.find((s) => s.url.endsWith("/content-plans"))!.body as { scope: { spark: string }; newsSuggested?: boolean };
      return [scope.spark, newsSuggested];
    };
    expect(await made("Press release")).toEqual(["A van for 12 villages.", true]);
    expect(await made("Press release", "A van for 14 villages.")).toEqual(["A van for 14 villages.", undefined]);
    expect(await made("Newsletter")).toEqual(["A van for 12 villages.", undefined]);
  });

  it("says why when the brand can't write one", async () => {
    await atTopology();
    await press("Press release");
    answer = { status: 403, body: { error: "not_included" } };
    await press("Build workflow");
    expect(container.textContent).toContain(RELEASE_KIND_WORDS.notIncluded);
  });
});

describe("its row in the list", () => {
  const plan = (nodes: Array<{ type: string; status: string }>, status = "ready") =>
    ({
      id: `plan_${nodes.length}_${nodes[0]?.status ?? "none"}_${status}`,
      name: "Repair van for villages",
      status,
      topology: { hubChannel: PRESS_RELEASE_CHANNEL, spokeChannels: [] },
      graph: { nodes: nodes.map((n, i) => ({ id: `n${i}`, channel: PRESS_RELEASE_CHANNEL, body: "", ...n })), edges: [] },
    }) as unknown as ContentPlan;
  const rowOf = async (p: ContentPlan, key = p.id) => {
    await act(async () => root.render(createElement(CreatePanel, { key, workspaceId: "ws_1", initialPlans: [p], topics: [], initialSources: [] })));
    return [...container.querySelectorAll("li .text-xs")].map((e) => e.textContent);
  };

  it("opens the page it is written on", async () => {
    await rowOf(plan([{ type: "hub", status: "empty" }]));
    expect(container.querySelector("li a")!.getAttribute("href")).toBe("/admin/workspace/ws_1/create/plan_1_empty_ready/release");
  });

  it("is the newest one when the page is asked for again, as it is once a release is approved", async () => {
    // The same list on the same page, given newer plans.
    expect(await rowOf(plan([{ type: "hub", status: "generated" }]), "list")).toEqual(["Press release", "not approved yet"]);
    expect(await rowOf(plan([{ type: "hub", status: "approved" }]), "list")).toEqual(["Press release", "approved"]);
  });

  it("says what it is and where it stands, not how many spokes it has, nor that it is ready", async () => {
    expect(await rowOf(plan([{ type: "hub", status: "generated" }]))).toEqual(["Press release", "not approved yet"]);
    expect(await rowOf(plan([{ type: "hub", status: "approved" }]))).toEqual(["Press release", "approved"]);
    expect(await rowOf(plan([{ type: "hub", status: "empty" }]))).toEqual(["Press release", "not written yet"]);
    expect(await rowOf(plan([]))).toEqual(["Press release", "not written yet"]);
    expect(await rowOf(plan([{ type: "hub", status: "approved" }], "archived"))).toEqual(["Press release", "archived"]);
  });
});
