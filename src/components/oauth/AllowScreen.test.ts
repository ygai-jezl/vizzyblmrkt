// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "@/lib/oauth/words";
import { ALLOW_REFUSALS, ALLOW_WORDS, BUILDER_OFF_NEXT, PAGE_REFUSAL_NEXT, PAGE_REFUSAL_TITLE, PAGE_REFUSALS, PRODUCTS_CAN, SIGN_IN_CAN, STALE_WORDS } from "@/lib/oauth/words";
import { KEY_CAN_RULES_WORDS } from "@/lib/work/keys/screenWords";

// Sign in with YouGrow's page in its four states (website builder 9). Made up brands, people and
// apps; every address is example data.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));
const { AllowScreen, RefusedScreen, SignInAgainScreen } = await import("./AllowScreen");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REQUEST = `ygq_${"a".repeat(43)}`;
const props = (over: Record<string, unknown> = {}) => ({
  app: { name: "Example Editor", host: "editor.example.test", path: "/oauth/client.json" },
  back: { host: "localhost", local: true },
  server: "sites" as const,
  address: "https://app.example.test/api/mcp/sites",
  brands: [
    { id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: [], access: null, products: null },
    { id: "ten_wholesale", name: "Fernhill Wholesale", readOnly: true, connected: [], access: null, products: null },
  ],
  request: REQUEST,
  signedInAs: "sam@example.com",
  here: "/oauth/authorize?client_id=x",
  ...over,
});
/** The markup with apostrophes as written, so the words can be checked as they are. */
const markup = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
const html = (over: Record<string, unknown> = {}) => markup(createElement(AllowScreen, props(over)));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Allow for an app YouGrow can check", () => {
  it("leads with its checked address in full, quotes its name as its own claim, and says where it sends you back, who is signed in and what it can do", () => {
    const h = html();
    expect(h).toContain(ALLOW_WORDS.titleChecked);
    expect(h).not.toContain(ALLOW_WORDS.title("Example Editor"));
    expect(h).toContain(ALLOW_WORDS.address);
    expect(h).toContain(`<span class="font-semibold">editor.example.test</span>/oauth/client.json`);
    expect(h).not.toContain("✓ editor");
    expect(h).not.toContain("emerald");
    expect(h).toContain(ALLOW_WORDS.callsItself("Example Editor"));
    expect(h).toContain(ALLOW_WORDS.addressWhy);
    expect(h).toContain(ALLOW_WORDS.local);
    expect(h).toContain("Signed in as sam@example.com");
    expect(h).toContain(ALLOW_WORDS.whichBrand);
    expect(h).toContain(ALLOW_WORDS.readOnlyBrand);
    for (const line of [...SIGN_IN_CAN.sites.read, ...SIGN_IN_CAN.sites.write]) expect(h).toContain(line);
    expect(h).toContain(SIGN_IN_CAN.sites.never);
    expect(h).not.toContain(ALLOW_WORDS.unverified);
  });

  it("names a return address that isn't this computer", () => {
    expect(html({ back: { host: "editor.example.test", local: false } })).toContain(ALLOW_WORDS.sendsBack("editor.example.test"));
  });

  it("names the brand alone when there is one, and says what the app already connects to there", () => {
    const h = html({ server: "work", brands: [{ id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: ["sites"], access: "read_write", products: null }] });
    expect(h).toContain(ALLOW_WORDS.brand("Fernhill Plants"));
    expect(h).not.toContain(ALLOW_WORDS.whichBrand);
    expect(h).toContain(ALLOW_WORDS.connected("Sites", "Work"));
  });

  it("says an app that writes to Work may suggest a rule for coding agents, only while brands keep them (WORK_RULES_ENABLED)", () => {
    const line = KEY_CAN_RULES_WORDS.write;
    expect(html({ server: "work", rules: true })).toContain(line);
    for (const over of [{ server: "work" }, { server: "sites", rules: true }, { server: "work", rules: true, brands: [{ id: "ten_fernhill", name: "Fernhill Plants", readOnly: true, connected: [], access: null, products: null }] }]) expect(html(over)).not.toContain(line);
  });

  it("starts access at what the app's connection has, since one access covers both servers", () => {
    const readOnly = html({ server: "work", brands: [{ id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: ["sites"], access: "read", products: null }] });
    for (const line of SIGN_IN_CAN.work.write) expect(readOnly).not.toContain(line);
    const writes = html({ server: "work", brands: [{ id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: ["sites"], access: "read_write", products: null }] });
    for (const line of SIGN_IN_CAN.work.write) expect(writes).toContain(line);
    const fresh = html({ server: "work", brands: [{ id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: [], access: null, products: null }] });
    for (const line of SIGN_IN_CAN.work.write) expect(fresh).toContain(line);
  });
});

describe("Allow for an app that registered itself", () => {
  it("marks it Unverified, quotes its own name and says why", () => {
    const h = html({ app: { name: "Page helper", host: null, path: null }, back: { host: "tools.example.test", local: false } });
    expect(h).toContain(ALLOW_WORDS.title("“Page helper”"));
    expect(h).toContain(ALLOW_WORDS.unverified);
    expect(h).toContain(ALLOW_WORDS.unverifiedWhy);
    expect(h).toContain(ALLOW_WORDS.sendsBack("tools.example.test"));
  });

  it("names an app with no name by words, never blank", () => {
    expect(html({ app: { name: "", host: null, path: null } })).toContain(ALLOW_WORDS.title(ALLOW_WORDS.unnamed));
  });
});

describe("the other states", () => {
  it("asks for a fresh sign in", () => {
    const h = markup(createElement(SignInAgainScreen, { here: "/oauth/authorize?x=1" }));
    expect(h).toContain(STALE_WORDS.title);
    expect(h).toContain(STALE_WORDS.button);
    expect(h).toContain(STALE_WORDS.after);
  });

  it("refuses a link and says nothing was sent back", () => {
    const h = markup(createElement(RefusedScreen, { why: "bad_return" }));
    expect(h).toContain(PAGE_REFUSAL_TITLE);
    expect(h).toContain(PAGE_REFUSALS.bad_return);
  });

  it("doesn't tell someone to try again when that won't help", () => {
    const plain = (why: "builder_off" | "bad_return") => markup(createElement(RefusedScreen, { why })).replace(/&#x27;|&#39;/g, "'");
    expect(plain("builder_off")).toContain(PAGE_REFUSALS.builder_off);
    expect(plain("builder_off")).toContain(BUILDER_OFF_NEXT);
    expect(plain("builder_off")).not.toContain(PAGE_REFUSAL_NEXT);
    expect(plain("bad_return")).toContain(PAGE_REFUSAL_NEXT);
  });

  it("shows an app's error with the line for its maker", () => {
    const h = markup(createElement(RefusedScreen, { why: "bad_request", detail: "Ask for one server: the scope sites or work." }));
    expect(h).toContain(PAGE_REFUSALS.bad_request);
    expect(h).toMatch(/For the app(&#x27;|&#39;|')s maker: Ask for one server: the scope sites or work./);
    expect(markup(createElement(RefusedScreen, { why: "bad_return" }))).not.toContain("For the app");
  });

  it("offers only Cancel to someone with no brand to connect", () => {
    const h = html({ brands: [] });
    expect(h).toContain(ALLOW_WORDS.noBrand);
    expect(h).not.toContain(`>${ALLOW_WORDS.allow}<`);
  });
});

describe("Allow and Cancel", () => {
  async function mount(over: Record<string, unknown> = {}) {
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () => createRoot(host).render(createElement(AllowScreen, props(over))));
    const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
    return { host, button };
  }

  it("posts the request, brand and access, then goes to the address the answer names", async () => {
    const fetchMock = vi.fn(async () => Response.json({ redirect: "http://localhost:5000/cb?code=ygo_x" }));
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const { button } = await mount();
    await act(async () => button(ALLOW_WORDS.allow).click());
    expect(fetchMock).toHaveBeenCalledWith("/oauth/consent", expect.objectContaining({ method: "POST" }));
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent).toEqual({ request: REQUEST, brandId: "ten_fernhill", access: "read_write" });
    expect(assign).toHaveBeenCalledWith("http://localhost:5000/cb?code=ygo_x");
  });

  it("sends Read only for a brand whose plan can't write back", async () => {
    const fetchMock = vi.fn(async () => Response.json({ redirect: "http://localhost:5000/cb" }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    const { host, button } = await mount();
    const wholesale = host.querySelector<HTMLInputElement>('input[value="ten_wholesale"]')!;
    await act(async () => wholesale.click());
    await act(async () => button(ALLOW_WORDS.allow).click());
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent).toMatchObject({ brandId: "ten_wholesale", access: "read" });
  });

  it("sends Cancel, and says why when the request is gone", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "request_gone" }, { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const { host, button } = await mount();
    await act(async () => button(ALLOW_WORDS.cancel).click());
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ request: REQUEST, deny: true });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(ALLOW_REFUSALS.request_gone);
  });
});

describe("Products, for the app builder the sign in goes back to (Work task 85)", () => {
  // As Lovable signs in: its app id is a page about itself. And an app that registered itself, going back there too.
  const LOVABLE = { app: { name: "Lovable", host: "api.lovable.dev", path: "/.well-known/oauth-client" }, back: { host: "api.lovable.dev", local: false }, products: "Lovable" };
  const REGISTERED = { ...LOVABLE, app: { name: "Lovable", host: null, path: null } };
  const READ = PRODUCTS_CAN.read("Lovable");

  async function mount(over: Record<string, unknown> = {}) {
    const fetchMock = vi.fn(async () => Response.json({ redirect: "https://api.lovable.dev/" }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () => createRoot(host).render(createElement(AllowScreen, props({ ...LOVABLE, ...over }))));
    const tick = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const click = (el: HTMLElement) => act(async () => el.click());
    const allow = async () => {
      await click([...host.querySelectorAll("button")].find((b) => b.textContent === ALLOW_WORDS.allow)!);
      return JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    };
    return { host, tick, click, allow, text: () => host.textContent ?? "" };
  }

  it("shows on that sign in alone: no tick, and none of its lines, for any other app", () => {
    for (const over of [LOVABLE, REGISTERED]) {
      for (const line of [ALLOW_WORDS.products, ALLOW_WORDS.productsTick("Lovable"), READ, PRODUCTS_CAN.write]) expect(html(over)).toContain(line);
    }
    for (const over of [{}, { products: null }, { app: LOVABLE.app, back: LOVABLE.back }]) {
      const other = html(over);
      expect(other).not.toContain('type="checkbox"');
      for (const line of [`>${ALLOW_WORDS.products}<`, READ, PRODUCTS_CAN.write]) expect(other).not.toContain(line);
    }
  });

  it("says to allow it only if you added it yourself just now, for an app checked by its address too", () => {
    expect(html(LOVABLE)).toContain(`${ALLOW_WORDS.addressWhy} ${ALLOW_WORDS.addedYourself}`);
    const other = html({ ...LOVABLE, products: null });
    expect(other).toContain(ALLOW_WORDS.addressWhy);
    expect(other).not.toContain(ALLOW_WORDS.addedYourself);
    // One that named itself always says it.
    expect(html(REGISTERED)).toContain(ALLOW_WORDS.unverifiedWhy);
  });

  // A stranger's server can send people here from Lovable too, and nothing in the request tells it apart.
  it("names the address they should have added in Lovable, however Lovable names itself, and no other app's page does", () => {
    const line = ALLOW_WORDS.addedAddress("Lovable", "https://app.example.test/api/mcp/sites");
    expect(line).toContain("must be https://app.example.test/api/mcp/sites.");
    expect(line).toContain(ALLOW_WORDS.cancel);
    for (const over of [LOVABLE, REGISTERED]) expect(html(over)).toContain(line);
    for (const over of [{}, { ...LOVABLE, products: null }, { ...REGISTERED, products: null }]) expect(html(over)).not.toContain("must be");
  });

  it("says why making changes can't be picked, on a plan that only reads", () => {
    const brands = [{ id: "ten_wholesale", name: "Fernhill Wholesale", readOnly: true, connected: [], access: null, products: null }];
    expect(html({ ...LOVABLE, brands })).toContain(ALLOW_WORDS.readOnlyBrand);
    // With one brand, any other app's page is as it was.
    expect(html({ brands })).not.toContain(ALLOW_WORDS.readOnlyBrand);
    expect(html({ ...LOVABLE, brands: [{ ...brands[0], readOnly: false }] })).not.toContain(ALLOW_WORDS.readOnlyBrand);
  });

  it("starts ticked, and says and sends so", async () => {
    const s = await mount();
    expect(s.tick().checked).toBe(true);
    for (const line of [READ, PRODUCTS_CAN.write]) expect(s.text()).toContain(line);
    expect(await s.allow()).toEqual({ request: REQUEST, brandId: "ten_fernhill", access: "read_write", products: true });
  });

  it("unticked, says and sends no", async () => {
    const s = await mount();
    await s.click(s.tick());
    expect(s.tick().checked).toBe(false);
    expect(s.text()).not.toContain(READ);
    expect(s.text()).not.toContain(PRODUCTS_CAN.write);
    expect(await s.allow()).toEqual({ request: REQUEST, brandId: "ten_fernhill", access: "read_write", products: false });
  });

  it("reads and checks with Read only, and doesn't say it proposes", async () => {
    const s = await mount();
    await s.click([...s.host.querySelectorAll("label")].find((l) => l.textContent === ALLOW_WORDS.readOnly)!);
    expect(s.text()).toContain(READ);
    expect(s.text()).not.toContain(PRODUCTS_CAN.write);
    expect(await s.allow()).toMatchObject({ access: "read", products: true });
  });

  it("starts from what the person chose last time in that brand, and goes back to it when they switch", async () => {
    const s = await mount({
      brands: [
        { id: "ten_fernhill", name: "Fernhill Plants", readOnly: false, connected: ["sites"], access: "read_write", products: false },
        { id: "ten_wholesale", name: "Fernhill Wholesale", readOnly: false, connected: [], access: null, products: null },
      ],
    });
    expect(s.tick().checked).toBe(false);
    await s.click(s.host.querySelector<HTMLInputElement>('input[value="ten_wholesale"]')!);
    expect(s.tick().checked).toBe(true);
    await s.click(s.tick());
    await s.click(s.host.querySelector<HTMLInputElement>('input[value="ten_fernhill"]')!);
    await s.click(s.host.querySelector<HTMLInputElement>('input[value="ten_wholesale"]')!);
    expect(s.tick().checked).toBe(true);
  });
});

describe("the words", () => {
  it("keep to house style: no dashes as punctuation and none of the AI tells", () => {
    const made = [
      ALLOW_WORDS.productsTick("Lovable"),
      ALLOW_WORDS.addedAddress("Lovable", "https://app.example.test/api/mcp/sites"),
      PRODUCTS_CAN.read("Lovable"),
      ALLOW_WORDS.title("Example Editor"),
      ALLOW_WORDS.callsItself("Example Editor"),
      ALLOW_WORDS.connected("Sites", "Work"),
      ALLOW_WORDS.sendsBack("tools.example.test"),
      ALLOW_WORDS.signedInAs("sam@example.com"),
    ];
    const all = JSON.stringify([...Object.values(words).filter((v) => typeof v !== "function"), ...made]);
    expect(dashesIn(all)).toEqual([]);
    expect(aiTellsIn(all)).toEqual([]);
  });
});
