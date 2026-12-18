// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";
import { canNameProduct, LaunchWhatsNew, NewsletterWhatsNewPick } from "./NewsletterWhatsNew";

// The same What's new toggle on the newsletter screens (Work task 39, piece 2): it loads the
// products itself, shows nothing while What's new is off, and names a launch's product only where
// the launch may have one.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SETTING = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };
const app = { id: "pcn_app", name: "Acme app", kind: "custom", status: "active", whatsNew: SETTING };
const web = { id: "pcn_web", name: "Acme web", kind: "custom", status: "active" };
const sandbox = { id: "pcn_sb", name: "Sandbox", kind: "sandbox", status: "active" };
const gone = { id: "pcn_gone", name: "Old app", kind: "custom", status: "revoked" };

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; method: string; body: unknown }>;

function serve(list: { connections: unknown[]; features: { whatsNew: boolean }; canEdit: boolean }) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url === "/api/admin/connections") return new Response(JSON.stringify(list), { status: 200 });
      if (url.endsWith("/idea")) return new Response(JSON.stringify({ ok: true, idea: { justAList: true, productConnectionId: body.productConnectionId } }), { status: 200 });
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }),
  );
}

async function show(el: ReturnType<typeof createElement>) {
  await act(async () => {
    root.render(el);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("LaunchWhatsNew", () => {
  it("shows nothing while What's new is off, or with no product to take it from", async () => {
    serve({ connections: [app], features: { whatsNew: false }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "launched", productConnectionId: "pcn_app" } }));
    expect(container.innerHTML).toBe("");
    serve({ connections: [sandbox, gone], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { key: "none", campaignId: "team-spaces", idea: { status: "launched" } }));
    expect(calls).toHaveLength(1);
    expect(container.innerHTML).toBe("");
  });

  it("in Settings it draws its box only round something to show", async () => {
    serve({ connections: [sandbox], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "launched" }, framed: true }));
    expect(container.innerHTML).toBe("");
    serve({ connections: [app], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { key: "app", campaignId: "team-spaces", idea: { status: "launched", productConnectionId: "pcn_app" }, framed: true }));
    expect(container.querySelector("div.rounded-md.border")).not.toBeNull();
    expect(container.textContent).toContain("Acme app");
  });

  it("shows the product's own toggle for the product the launch was handed off to, saying it's shared", async () => {
    serve({ connections: [app], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "launched", productConnectionId: "pcn_app" } }));
    const toggle = container.querySelector('[role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain(W.shared("Acme app"));
    // One product, already named: nothing to pick.
    expect(container.querySelector("select")).toBeNull();
  });

  it("asks for a hand-off first for an idea still being tested", async () => {
    serve({ connections: [app, web], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "testing" } }));
    expect(container.textContent).toContain(W.handOffFirst);
    expect(container.querySelector("select")).toBeNull();
  });

  it("lets a Just a list launch pick its product, saved on the launch, then shows that product's toggle", async () => {
    serve({ connections: [app, web], features: { whatsNew: true }, canEdit: true });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { justAList: true } }));
    const select = container.querySelector("select")!;
    expect([...select.options].map((o) => o.textContent)).toEqual([W.pickProduct, "Acme app", "Acme web"]);
    await act(async () => {
      select.value = "pcn_web";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(calls.find((c) => c.method === "PATCH")).toEqual({ url: "/api/admin/campaigns/team-spaces/idea", method: "PATCH", body: { productConnectionId: "pcn_web" } });
    expect(container.textContent).toContain(W.shared("Acme web"));
    expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
  });

  it("lets a member see the setting but change nothing", async () => {
    serve({ connections: [app, web], features: { whatsNew: true }, canEdit: false });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "launched", productConnectionId: "pcn_app" } }));
    expect((container.querySelector('[role="switch"]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector("select")).toBeNull();
  });

  it("says when the launch's product isn't connected any more", async () => {
    serve({ connections: [app, gone], features: { whatsNew: true }, canEdit: false });
    await show(createElement(LaunchWhatsNew, { campaignId: "team-spaces", idea: { status: "launched", productConnectionId: "pcn_gone" } }));
    expect(container.textContent).toContain(W.productGone);
  });
});

describe("NewsletterWhatsNewPick", () => {
  it("picks the only product for you, and None stays there to choose", async () => {
    serve({ connections: [app], features: { whatsNew: true }, canEdit: true });
    const onChange = vi.fn();
    await show(createElement(NewsletterWhatsNewPick, { value: undefined, onChange }));
    expect(onChange).toHaveBeenCalledWith("pcn_app");
    await show(createElement(NewsletterWhatsNewPick, { value: "pcn_app", onChange }));
    expect([...container.querySelector("select")!.options].map((o) => o.textContent)).toEqual([W.noProduct, "Acme app"]);
    expect(container.textContent).toContain(W.intoNewsletter);
  });

  it("picks nothing for you among several, and shows no toggle until one is picked", async () => {
    serve({ connections: [app, web], features: { whatsNew: true }, canEdit: true });
    const onChange = vi.fn();
    await show(createElement(NewsletterWhatsNewPick, { value: undefined, onChange }));
    expect(onChange).not.toHaveBeenCalled();
    expect(container.querySelector('[role="switch"]')).toBeNull();
  });
});

describe("canNameProduct", () => {
  it("is a launched idea or a Just a list launch", () => {
    expect(canNameProduct({ status: "launched" })).toBe(true);
    expect(canNameProduct({ justAList: true })).toBe(true);
    expect(canNameProduct({ status: "validated" })).toBe(false);
    expect(canNameProduct({})).toBe(false);
    expect(canNameProduct(null)).toBe(false);
  });
});
