// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentNode } from "@/lib/types/contentPlan";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const { BroadcastsView } = await import("./BroadcastsView");
const { NodeInspector } = await import("../journey/NodeInspector");
const { EmailLayoutEditor } = await import("../workspace/create/email-layout/EmailLayoutEditor");

// Every image says which email, or which picture of an email, it is for (Work task 54): what is kept
// of a person's style pick is one choice for each, so two that share a name would read as one.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let sent: Array<Record<string, unknown>>;

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const mount = async (el: ReactElement) => {
  await act(async () => root.render(el));
  await flush();
};
const buttons = (text: string) => [...container.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | undefined) => {
  await act(async () => el!.click());
  await flush();
};
/** Describe an image in the nth box for it, and press its Generate. */
async function generate(nth = 0) {
  const box = [...container.querySelectorAll<HTMLTextAreaElement>("textarea")].filter((t) => /launch date|Describe the image/.test(t.placeholder))[nth]!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "A loaf on a table");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press([...buttons("🖼 Generate image"), ...buttons("✨ Generate image")][nth]);
  return sent.at(-1)!;
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") return new Response(JSON.stringify({}), { status: 200 });
      if (url.endsWith("/image")) sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ imageUrl: "https://x/i.png" }), { status: 200 });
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

describe("which email an image is for", () => {
  it("a broadcast by its id, and a new one by a name of its own until it is saved", async () => {
    const saved = { id: "bc_1", tenantId: "ten_a", campaignId: "camp_1", name: "Opening day", subject: "Hello", body: "", status: "draft", createdAt: "2026-12-24T10:00:00.000Z" } as const;
    await mount(createElement(BroadcastsView, { campaignId: "camp_1", initial: [saved] }));
    await press(buttons("+ New Broadcast")[0]);
    const first = await generate();
    expect(first).toEqual({ campaignId: "camp_1", emailId: expect.stringMatching(/^new_/), brief: "A loaf on a table", styleId: "brand" });
    expect((await generate()).emailId).toBe(first.emailId);
    await press(buttons("Cancel")[0]);
    await press(buttons("+ New Broadcast")[0]);
    expect((await generate()).emailId).not.toBe(first.emailId);
    await press(buttons("Cancel")[0]);
    await press(buttons("Edit")[0]);
    expect((await generate()).emailId).toBe("bc_1");
  });

  it("a journey's email by its step, and each A/B variant by its own", async () => {
    const node = {
      id: "node_welcome",
      type: "email",
      position: { x: 0, y: 0 },
      data: { subject: "Welcome", body: "", abTest: { enabled: true, status: "running", splitPercent: 50, variants: [{ variantId: "var_a", subject: "Hi", body: "" }] } },
    };
    await mount(createElement(NodeInspector, { node, campaignId: "camp_1", onUpdate: () => undefined, onDelete: () => undefined, onClose: () => undefined, onCreateSequence: () => undefined, onCreateWorkspace: () => undefined }));
    expect((await generate(0)).emailId).toBe("node_welcome");
    expect((await generate(1)).emailId).toBe("var_a");
  });

  it("a picture in an email's layout by its block", async () => {
    const picture = (id: string) => ({ id, kind: "image", src: "", alt: "", width: 560, align: "center" }) as const;
    const node = { id: "n1", type: "hub", channel: "newsletter", subject: "Hello", body: "", layout: { blocks: [picture("image_1"), picture("image_2"), { id: "text_1", kind: "text", role: "copy", html: "<p>Bread news.</p>" }] } } as unknown as ContentNode;
    await mount(createElement(EmailLayoutEditor, { node, workspaceId: "ws_1", planId: "p1", onSave: () => undefined, onClose: () => undefined }));
    expect(await generate()).toMatchObject({ blockId: "image_1", styleId: "brand" });
    await press([...container.querySelectorAll("span")].filter((s) => s.textContent === "Image")[1]);
    expect(await generate()).toMatchObject({ blockId: "image_2" });
  });
});
