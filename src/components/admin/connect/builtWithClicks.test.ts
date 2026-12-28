// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILDERS, type BuilderFlags } from "@/lib/connect/builders";
import type { BuilderOffer } from "@/lib/connect/builders/offers";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { PublicConnection } from "./api";
import { ConnectionSettings } from "./ConnectionSettings";
import { SetupWizard } from "./SetupWizard";

// Built with, clicked through (Work tasks 44 and 85): changing the choice while the product is being
// created, and saving Settings after someone else changed it. Made up products and keys.

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conn = (builtWith: BuiltWithPlatform | null): PublicConnection =>
  ({
    id: "pcn_1",
    name: "Fernhill Plant Care",
    kind: "custom",
    status: "active",
    keyId: "ygk_fernhill",
    secretPrefix: "ygs_ab",
    rotating: false,
    linkDomains: [],
    catalog: { onboardingSteps: [], events: [], traits: [], facts: [] },
    builtWith: builtWith ? { platform: builtWith, appId: null, by: "chosen", at: "2026-12-28T09:00:00Z" } : null,
    catalogRev: 0,
    consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true },
    defaults: { timezone: "Europe/London", locale: "en" },
    health: {},
    createdAt: "2026-12-28T09:00:00Z",
    updatedAt: "2026-12-28T09:00:00Z",
  }) as unknown as PublicConnection;

/** Every call the screens made, and how the next one is answered. */
let calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
let answer: (path: string, method: string) => Promise<unknown>;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  calls = [];
  answer = async () => ({});
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(await answer(path, method)), { status: 200 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
/** Type in a box or pick in a list, as React hears it. */
const fill = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });

describe("changing how the app is built while Create is running", () => {
  const offers: BuilderOffer[] = [
    { id: "base44", guideUrl: null, ai: null },
    { id: "lovable", guideUrl: null, ai: null },
  ];

  /** Pick one, press Create, pick another before the answer comes, then let it come. */
  async function create(first: BuiltWithPlatform | "other", then: BuiltWithPlatform | "other", builders = offers) {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    answer = async (_path, method) => {
      if (method !== "POST") return { connection: conn(null) };
      await gate;
      const chosen = (calls.find((c) => c.method === "POST")!.body!.builtWith as BuiltWithPlatform | undefined) ?? null;
      return { connection: conn(chosen), secret: "ygs_made_up_secret" };
    };
    await act(async () => root.render(createElement(SetupWizard, { open: true, kind: "custom", builders, onClose: () => {}, onCreated: () => {} })));
    await fill(host.querySelector<HTMLInputElement>("input:not([type=radio])")!, "Fernhill Plant Care");
    await click(host.querySelector(`input[name="built"][value="${first}"]`));
    await click(button("Create"));
    await click(host.querySelector(`input[name="built"][value="${then}"]`));
    await act(async () => release());
  }

  it.each([
    ["lovable", "base44"],
    ["lovable", "other"],
    ["base44", "lovable"],
    ["base44", "other"],
  ] as const)("made as %s, then %s clicked: the steps are the ones for what was made", async (first, then) => {
    await create(first, then);
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ builtWith: first });
    expect(text()).toContain(BUILDERS[first].words.stepsTitle);
    if (then !== "other") expect(text()).not.toContain(BUILDERS[then].words.stepsTitle);
    expect(button("Copy prompt")).toBeTruthy();
  });

  it("made as something else, then a builder clicked: the keys, with the secret shown this once", async () => {
    await create("other", "lovable");
    expect(calls.find((c) => c.method === "POST")!.body).not.toHaveProperty("builtWith");
    expect(text()).not.toContain(BUILDERS.lovable.words.stepsTitle);
    expect(host.innerHTML).toContain("ygs_made_up_secret");
  });

  it("is the same with only Base44 on", async () => {
    await create("base44", "other", offers.slice(0, 1));
    expect(text()).toContain(BUILDERS.base44.words.stepsTitle);
  });
});

/** A product's Settings tab, with both builders on, or as given. */
const showSettings = (builtWith: BuiltWithPlatform | null, on: BuilderFlags = { base44: true, lovable: true }) =>
  act(async () => root.render(createElement(ConnectionSettings, { connection: conn(builtWith), canEdit: true, ...on, onOpenGuide: () => {}, onSaved: () => {} })));

describe("Revoke connection", () => {
  it.each(["lovable", "base44", null] as const)("asks first, with what an app built with %s needs done before, and leaves the key alone on Cancel", async (builtWith) => {
    const confirm = vi.fn((_question: string) => false);
    vi.stubGlobal("confirm", confirm);
    await showSettings(builtWith);
    await click(button("Revoke connection"));
    const first = builtWith ? BUILDERS[builtWith].words.panel.revoke : undefined;
    // A Lovable app erases people here before it deletes their account: with the key gone, no one could.
    expect(Boolean(first)).toBe(builtWith === "lovable");
    expect(confirm.mock.calls).toEqual([[`Revoke “Fernhill Plant Care”? Its key stops working immediately. This can't be undone.${first ? ` ${first}` : ""}`]]);
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("asks the same of a Lovable product once Lovable's switch is off: its app is still live", async () => {
    const confirm = vi.fn((_question: string) => false);
    vi.stubGlobal("confirm", confirm);
    await showSettings("lovable", { base44: true });
    await click(button("Revoke connection"));
    expect(confirm.mock.calls[0]![0]).toContain(BUILDERS.lovable.words.panel.revoke);
  });
});

describe("Built with in Settings, when it changed somewhere else since", () => {
  const show = showSettings;
  const list = () => [...host.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "lovable"))!;
  const saved = () => calls.filter((c) => c.method === "PATCH").map((c) => c.body!);

  it("isn't sent by someone who never touched it", async () => {
    await show(null);
    // A colleague marks the product, and this page reads it again with the form still open.
    await show("lovable");
    await click(button("Save settings"));
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).not.toHaveProperty("builtWith");
  });

  it("shows what the colleague chose, which can then be changed back", async () => {
    await show(null);
    await show("lovable");
    expect(list().value).toBe("lovable");
    await fill(list(), "");
    await click(button("Save settings"));
    expect(saved()).toMatchObject([{ builtWith: null }]);
  });

  it("keeps a choice made here that waits for Save", async () => {
    await show(null);
    await fill(list(), "base44");
    await show("lovable");
    expect(list().value).toBe("base44");
    await click(button("Save settings"));
    expect(saved()).toMatchObject([{ builtWith: "base44" }]);
  });

  it("is sent once by the person who changed it, and again when they change it back", async () => {
    await show(null);
    await fill(list(), "lovable");
    await click(button("Save settings"));
    expect(saved()[0]).toMatchObject({ builtWith: "lovable" });
    await click(button("Save settings"));
    expect(saved()[1]).not.toHaveProperty("builtWith");
    await fill(list(), "");
    await click(button("Save settings"));
    expect(saved()[2]).toMatchObject({ builtWith: null });
  });
});
