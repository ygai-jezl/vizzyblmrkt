// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILDERS, type BuilderFlags } from "@/lib/connect/builders";
import type { BuilderAis } from "@/lib/connect/builders/ai";
import type { BuilderOffer } from "@/lib/connect/builders/offers";
import { AI_KEY_WORDS, proposedWords } from "@/lib/connect/builders/words";
import { buildIntegrationGuide } from "@/lib/connect/integrationGuide";
import { ProductMapSchema } from "@/lib/connect/productMapSchema";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import type { PublicConnection } from "./api";
import { ConnectionSettings } from "./ConnectionSettings";
import { IntegrationGuide } from "./IntegrationGuide";
import { LearnFromRepo } from "./LearnFromRepo";
import { SetupWizard } from "./SetupWizard";

// Built with, clicked through (Work tasks 44 and 85): changing the choice while the product is being
// created, saving Settings after someone else changed it, the Integration guide once it has loaded, and
// what a builder's AI proposed on Learn from repo. Made up products and keys.

/** Where each press of a fresh sign in's button would come back to. */
const signedInAgain = vi.hoisted((): string[] => []);
vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: (next: string) => async () => void signedInAgain.push(next) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.example.test", "x-forwarded-proto": "https" }) }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_fernhill", region: "us", role: "admin" }) }));
// Here and not in its test: the whole page can take longer to load than a test may.
const { default: ConnectionPage } = await import("@/app/admin/products/[connectionId]/page");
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
  vi.unstubAllEnvs();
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
    // An app one of these builders' AI wrote erases people here before it deletes their account: with the key gone, no one could.
    expect(Boolean(first)).toBe(builtWith !== null);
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

describe("a key for Lovable's AI, on the Integration guide", () => {
  const W = BUILDERS.lovable.words;
  const AI = { urls: { mcp: "https://app.example.test/api/mcp/work", rest: "https://app.example.test/api/v2/work", plugin: "https://app.example.test/plugin" } };
  const KEY = "ygw_madeupkeyid_abcdefghijklmnopqrstuvwxyz0123456789";
  const ON = ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED"];

  const guideOf = (connection: PublicConnection) => buildIntegrationGuide({ connection: connection as never, origin: "https://app.example.test", productName: connection.name });
  /** The guide of a product built with one builder, or with none, once it has loaded. */
  async function open(builtWith: BuiltWithPlatform | null, ais?: BuilderAis, made: unknown = { key: KEY }) {
    for (const name of ON) vi.stubEnv(name, "true");
    const connection = conn(builtWith);
    const guide = guideOf(connection);
    answer = async (path) => (path.endsWith("/keys") ? made : { guide });
    // Each opened afresh, as the tab is.
    await act(async () => root.render(createElement(IntegrationGuide, { key: `${builtWith} ${JSON.stringify(ais)}`, connection, canEdit: true, ais })));
    expect(text()).toContain("Integration guide");
  }
  const steps = () => host.querySelector<HTMLElement>("#lovable-ai");
  afterEach(() => vi.unstubAllEnvs());

  it("is made in the steps Set it up opens, hidden at first, with what to fill in Lovable's form", async () => {
    await open("lovable", { lovable: AI });
    expect(steps()!.hidden).toBe(true);
    await click(button(W.panel.ai!.setUp));
    expect(steps()!.hidden).toBe(false);
    expect(text()).toContain(W.ai!.addWait);
    await click(button(W.ai!.makeKey));
    const asked = calls.find((c) => c.method === "POST")!;
    expect(asked.path).toMatch(/\/keys$/);
    expect(asked.body).toMatchObject({ app: "lovable", name: "Lovable, from Fernhill Plant Care", permissions: ["sites", "products"], expiresInDays: 90 });
    // Masked on screen, whole when copied.
    expect(host.innerHTML).not.toContain(KEY);
    expect(text()).toContain("ygw_…6789");
    expect(text()).toContain(W.ai!.shownOnce);
    const copied: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void copied.push(t) } });
    await click([...steps()!.querySelectorAll("button")].find((b) => b.textContent === AI_KEY_WORDS.copy));
    await click(steps()!.querySelector('[aria-label="Copy Server URL"]'));
    expect(copied).toEqual([KEY, "https://app.example.test/api/mcp/sites"]);
    for (const field of ["Server name", "Bearer token or API key", "Only me"]) expect(steps()!.textContent).toContain(field);
    await click(steps()!.querySelector('[aria-label="Show the key"]'));
    expect(steps()!.textContent).toContain(KEY);
  });

  /** Every key asked for from here is refused, with the server's reason and its words. */
  const refuse = (error: "sign_in_again" | "keys_full_person", status: number) =>
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error, message: WORK_KEY_MESSAGES[error] }), { status }));

  it("asks for a fresh sign in first, and comes back here with the steps open", async () => {
    await open("lovable", { lovable: AI });
    refuse("sign_in_again", 403);
    await click(button(W.panel.ai!.setUp));
    await click(button(W.ai!.makeKey));
    expect(text()).toContain(W.ai!.signInNote);
    expect(text()).not.toContain(W.ai!.shownOnce);
    signedInAgain.length = 0;
    await click(button(W.ai!.signIn));
    expect(signedInAgain).toEqual(["/admin/products/pcn_1?tab=guide#lovable-ai"]);
  });

  it("says why when no key could be made, and lets them try again", async () => {
    await open("lovable", { lovable: AI });
    refuse("keys_full_person", 409);
    await click(button(W.panel.ai!.setUp));
    await click(button(W.ai!.makeKey));
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(WORK_KEY_MESSAGES.keys_full_person);
    expect(button(W.ai!.makeKey)).toBeTruthy();
    expect(text()).not.toContain(W.ai!.shownOnce);
  });

  it("gets there from the product's own page only while the switch is on, and opens from What's next's link", async () => {
    for (const name of [...ON, "LIFECYCLE_ENABLED", "LOVABLE_MCP_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    window.history.replaceState(null, "", "?tab=guide#lovable-ai");
    const connection = conn("lovable");
    const shown = async () => {
      const guide = guideOf(connection);
      answer = async (path) => (path.endsWith("/guide") ? { guide } : { connection, diagnostics: null, features: { base44: true, lovable: true } });
      const page = await ConnectionPage({ params: Promise.resolve({ connectionId: connection.id }) });
      await act(async () => root.render(createElement("div", { key: String(process.env.LOVABLE_MCP_ENABLED) }, page)));
      expect(text()).toContain(W.panel.title);
      return steps();
    };
    expect((await shown())!.hidden).toBe(false);
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    expect(await shown()).toBeNull();
    expect(text()).not.toContain(W.panel.ai!.title);
    window.history.replaceState(null, "", "/");
  });

  it("is offered on no product built with something else, and Base44's is its own", async () => {
    for (const [builtWith, ais] of [["lovable", {}], ["lovable", undefined], ["base44", { lovable: AI }], [null, { lovable: AI }]] as const) {
      await open(builtWith, ais);
      expect(steps(), `${builtWith}`).toBeNull();
      expect(text(), `${builtWith}`).not.toContain(W.panel.ai!.title);
    }
    await open("base44", { base44: AI, lovable: AI });
    expect(text()).toContain(BUILDERS.base44.words.panel.ai!.title);
    expect(text()).not.toMatch(/Lovable/);
  });
});

describe("what a builder's AI proposed, on Learn from repo", () => {
  const map = ProductMapSchema.parse({
    onboardingSteps: [
      { id: "first_plant", label: "Add your first plant", completion: "", path: "/plants/new", detection: "reconcile", confidence: "medium", evidence: [] },
      { id: "first_reminder", label: "Set a watering reminder", completion: "", path: null, detection: "reconcile", confidence: "medium", evidence: [] },
    ],
  });

  it.each(["lovable", "base44"] as const)("is marked as %s's, with what's new ticked and what the catalog has left alone", async (source) => {
    const connection = { ...conn(source), catalog: { onboardingSteps: [{ id: "first_plant", label: "Add a plant" }], events: [], traits: [], facts: [] } } as unknown as PublicConnection;
    answer = async (path) => (path.endsWith("/learn") ? { analyses: [{ id: "ran_1", connectionId: connection.id, productName: connection.name, repos: [], source, status: "done", map, stats: null, error: null, createdAt: "2026-12-28T10:00:00Z", createdBy: null }] } : { repos: [], installations: [] });
    await act(async () => root.render(createElement(LearnFromRepo, { connection, canEdit: true, onAccepted: () => {} })));
    const W = proposedWords(BUILDERS[source].label);
    for (const line of [W.from, W.badge, W.note]) expect(text()).toContain(line);
    expect(W.note).toContain(BUILDERS[source].label);
    const ticked = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="Keep ${label}"]`)!.checked;
    expect(W.note).toContain("New ones come ticked");
    expect([ticked("Set a watering reminder (first_reminder)"), ticked("Add your first plant (first_plant)")]).toEqual([true, false]);
    expect(button("Add selected to the catalog")).toBeTruthy();
  });

  it("tells a member, who can't tick or add, that an admin does", async () => {
    const connection = conn("lovable");
    answer = async (path) => (path.endsWith("/learn") ? { analyses: [{ id: "ran_1", connectionId: connection.id, productName: connection.name, repos: [], source: "lovable", status: "done", map, stats: null, error: null, createdAt: "2026-12-28T10:00:00Z", createdBy: null }] } : { repos: [], installations: [] });
    await act(async () => root.render(createElement(LearnFromRepo, { connection, canEdit: false, onAccepted: () => {} })));
    const W = proposedWords("Lovable");
    expect(text()).toContain(W.memberNote);
    expect(text()).not.toContain(W.note);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Keep Add your first plant (first_plant)"]')!.disabled).toBe(true);
    expect(button("Add selected to the catalog")).toBeFalsy();
  });
});
