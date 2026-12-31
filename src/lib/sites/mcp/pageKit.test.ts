import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { FERNHILL, makeWorld, T0, type World } from "@/lib/work/testing/world";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { tagHtml } from "../tagVerify";
import { PAGE_STATUS_WORDS, YOUR_PAGES_ERRORS } from "../words";
import { kitFiles, PAGE_STACKS } from "./pageKit";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { SITES_READ_WORDS, SITES_WRITE_WORDS } from "./words";

// The Sites write tools (slice 4): the waitlist kit for a page, and connecting the live page, on
// the made up Work world. Nina is an admin of Lumen Notes and Sam a member.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let deps: SitesMcpDeps;
let read: ReturnType<typeof vi.fn>;

const HOST = "app.lumen.test";
const SCRIPT = `https://${HOST}/sites.js`;
const KEY = "pk_test0000000000000000";

async function tool(header: string, name: string, args: Record<string, unknown> = {}): Promise<Body> {
  const r = (await (
    await handleSitesMcp(
      new Request(`https://${HOST}/api/mcp/sites`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, authorization: header },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
      deps,
    )
  ).json()) as Body;
  if (r.error) throw new Error(`rpc error: ${r.error.message}`);
  return r.result.isError ? { refused: r.result.content[0].text } : r.result.structuredContent;
}

const keyFor = async (userId: string, over: Parameters<typeof storedKey>[3] = {}) =>
  (await storedKey(w.control, userId, LUMEN_US, { app: "antigravity", permissions: ["sites"], sessions: false, ...over })).header;

const campaign = (id: string, name: string, tenantId = LUMEN_US) => ({
  tenantId,
  waitlistName: name,
  spotsToMoveUponReferral: 1,
  usesFirstnameLastname: false,
  usesLeaderboard: false,
  usesSignupVerification: false,
  hideCounts: false,
  removeWidgetHeaders: false,
  requiredContactDetail: "EMAIL",
  questions: [],
  sendEmailCongratulationsOnReferral: false,
  leaderboardLength: 10,
  configurationStyleJson: {},
  createdAt: T0,
  archivedAt: null,
});

beforeEach(() => {
  __resetWorkKeyCaches();
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED"]) vi.stubEnv(k, "true");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), allowedOrigins: ["https://notes.lumen.example"], look: { key: "bold" } });
  w.us.seed("campaigns", "spring", campaign("spring", "Offline notes"));
  w.us.seed("campaigns", "autumn", campaign("autumn", "Shared notebooks"));
  w.us.seed("launch_page_keys", "spring", { tenantId: LUMEN_US, campaignId: "spring", keyId: KEY, createdBy: NINA, createdAt: T0, updatedAt: T0, replacedAt: null, replacedBy: null });
  w.eu.seed("campaigns", "fern", campaign("fern", "Fern club", FERNHILL));
  read = vi.fn(async () => `<html><body><yg-waitlist key="${KEY}"></yg-waitlist></body></html>`);
  deps = { ...w.deps, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async () => false, log: () => {}, brandFonts: async () => [], readPage: read };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the kit's code", () => {
  it("uses key in HTML and Astro, page-key where React keeps key for itself, and the look only when picked", () => {
    const o = { script: SCRIPT, pageKey: KEY, lookCss: null };
    expect(kitFiles("html", o)).toEqual([{ where: "Where the waitlist goes, in the page's <body>", code: `<script src="${SCRIPT}" defer></script>\n<yg-waitlist key="${KEY}"></yg-waitlist>` }]);
    expect(kitFiles("astro", o).map((f) => f.code).join("\n")).toContain(`<script is:inline src="${SCRIPT}" defer></script>\n<yg-waitlist key="${KEY}">`);
    for (const stack of ["react", "next"] as const) {
      const all = kitFiles(stack, o).map((f) => f.code).join("\n");
      expect(all, stack).toContain(`<yg-waitlist page-key="${KEY}"></yg-waitlist>`);
      expect(all, stack).not.toContain(` key="${KEY}"`);
      expect(all, stack).toContain('"yg-waitlist": YgPart;');
    }
    expect(kitFiles("next", o).map((f) => f.code).join("\n")).toContain(`<Script src="${SCRIPT}" strategy="afterInteractive" />`);
    // A Base44 app: the script once in index.html's body, next to Base44's scripts, and the part with page-key.
    const base44 = kitFiles("base44", o);
    expect(base44).toEqual([
      { where: "In index.html's <body>, once, next to Base44's own scripts", code: `<script src="${SCRIPT}" defer></script>` },
      { where: "Where the waitlist goes, in a page or component", code: `<yg-waitlist page-key="${KEY}"></yg-waitlist>` },
    ]);
    expect(kitFiles("base44", { ...o, lookCss: "https://x.test/looks/a/look.css" })[0]).toEqual({ where: "In index.html's <head>, once", code: '<link rel="stylesheet" href="https://x.test/looks/a/look.css">' });
    for (const stack of PAGE_STACKS) {
      expect(JSON.stringify(kitFiles(stack, o)), stack).not.toContain("look.css");
      expect(JSON.stringify(kitFiles(stack, { ...o, lookCss: "https://x.test/looks/a/look.css" })), stack).toContain("look.css");
    }
    // A Lovable app has one head or the other, by its age, so each brings the look itself.
    for (const head of kitFiles("lovable", { ...o, lookCss: "https://x.test/looks/a/look.css" }).slice(0, 2)) expect(head.code, head.where).toContain("look.css");
  });
});

describe("get_page_kit", () => {
  it("gives the kit with the idea's page key, this copy's script and the brand's verified site", async () => {
    const k = await tool(await keyFor(NINA), "get_page_kit", { idea: "spring", stack: "react" });
    expect(k).toMatchObject({ idea: "spring", stack: "react", pageKey: KEY, script: SCRIPT, reactKey: SITES_WRITE_WORDS.reactKey, sites: ["https://notes.lumen.example"], look: null, rules: [...SITES_WRITE_WORDS.rules] });
    expect(k).not.toHaveProperty("made");
    expect(k.where).toBe("Sign ups work only on https://notes.lumen.example, the brand's verified site.");
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    const looked = await tool(await keyFor(NINA), "get_page_kit", { idea: "spring" });
    expect(looked.look).toEqual({ css: `https://${HOST}/looks/${LUMEN_US}/look.css`, tokens: `https://${HOST}/looks/${LUMEN_US}/look.tokens.json` });
    expect(looked.files[0].code).toContain("look.css");
  });

  it("makes the idea's page key once, with an admin's key, and never for a member", async () => {
    const member = await tool(await keyFor(SAM), "get_page_kit", { idea: "autumn" });
    expect(member).toEqual({ refused: SITES_WRITE_WORDS.adminKey });
    const first = await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn" });
    expect(first.made).toBe(SITES_WRITE_WORDS.madeKey);
    expect(first.pageKey).toMatch(/^ygp_/);
    const again = await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn" });
    expect(again.pageKey).toBe(first.pageKey);
    expect(again).not.toHaveProperty("made");
    // Once it has a key, a member's key may read the kit.
    expect((await tool(await keyFor(SAM), "get_page_kit", { idea: "autumn" })).pageKey).toBe(first.pageKey);
  });

  it("is a write: refused for a Read only key, and for another brand's idea", async () => {
    expect(await tool(await keyFor(NINA, { access: "read" }), "get_page_kit", { idea: "spring" })).toEqual({ refused: KEY_CALL_MESSAGES.read_only });
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "fern" })).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    expect(w.eu.dump("launch_page_keys")).toHaveLength(0);
  });

  it("says plainly when the parts or page keys are off", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn" })).toEqual({ refused: SITES_WRITE_WORDS.pageKeysOff });
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "");
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn" })).toEqual({ refused: SITES_WRITE_WORDS.componentsOff });
    expect(w.us.dump("launch_page_keys").map((d) => d.campaignId)).toEqual(["spring"]);
  });
});

describe("get_page_kit for a Base44 app (Work task 34)", () => {
  const TOKEN = "0123456789abcdef0123456789abcdef";
  const base44On = () => {
    for (const k of ["BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED", "API_V2_ENABLED"]) vi.stubEnv(k, "true");
  };

  it("is refused while YouGrow inside Base44's AI is off, and makes no page key", async () => {
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn", stack: "base44" })).toEqual({ refused: SITES_WRITE_WORDS.base44Off });
    vi.stubEnv("BASE44_MCP_ENABLED", "true");
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "autumn", stack: "base44" })).toEqual({ refused: SITES_WRITE_WORDS.base44Off });
    expect(w.us.dump("launch_page_keys").map((d) => d.campaignId)).toEqual(["spring"]);
  });

  it("gives the Base44 kit, with page-key, and says to use a domain of the app's own while tags are off", async () => {
    base44On();
    const k = await tool(await keyFor(NINA), "get_page_kit", { idea: "spring", stack: "base44" });
    expect(k).toMatchObject({ stack: "base44", pageKey: KEY, reactKey: SITES_WRITE_WORDS.reactKey, base44: SITES_WRITE_WORDS.base44Kit, addresses: SITES_WRITE_WORDS.base44Domain });
    expect(k).not.toHaveProperty("pageAddresses");
    expect(k.files.map((f: Body) => f.code).join("\n")).toContain(`<yg-waitlist page-key="${KEY}">`);
  });

  it("lists the brand's page addresses with their tags when tags prove addresses, and never another brand's", async () => {
    base44On();
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    const claim = { origin: "https://lumen-notes.base44.app", token: TOKEN, state: "pending", addedAt: T0 };
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), pageTagClaims: [claim] });
    w.control.seed("tenants", FERNHILL, { ...w.control.raw("tenants", FERNHILL), pageTagClaims: [{ ...claim, origin: "https://fern.base44.app", token: "f".repeat(32) }] });
    const k = await tool(await keyFor(NINA), "get_page_kit", { idea: "spring", stack: "base44" });
    expect(k.pageAddresses).toEqual([{ origin: "https://lumen-notes.base44.app", state: "pending", tag: tagHtml(TOKEN) }]);
    expect(k.addresses).toBe(SITES_WRITE_WORDS.base44Tag);
    expect(JSON.stringify(k)).not.toContain("fern");
    // Other stacks don't carry them.
    expect(await tool(await keyFor(NINA), "get_page_kit", { idea: "spring", stack: "react" })).not.toHaveProperty("pageAddresses");
  });
});

describe("connect_page", () => {
  it("connects a page on a verified site and says the waitlist is on it", async () => {
    const c = await tool(await keyFor(NINA), "connect_page", { idea: "spring", url: "notes.lumen.example/offline" });
    expect(c).toMatchObject({ idea: "spring", url: "https://notes.lumen.example/offline", connected: true, status: "live", says: PAGE_STATUS_WORDS.live.text });
    expect(read).toHaveBeenCalledWith("https://notes.lumen.example/offline", ["https://notes.lumen.example"]);
  });

  it("never reads a page off the brand's verified sites", async () => {
    const c = await tool(await keyFor(NINA), "connect_page", { idea: "spring", url: "https://elsewhere.example/page" });
    expect(c).toMatchObject({ status: "not_verified", says: PAGE_STATUS_WORDS.not_verified.text });
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a member, a bad address, http, another brand's idea, and while pages are off", async () => {
    expect(await tool(await keyFor(SAM), "connect_page", { idea: "spring", url: "https://notes.lumen.example/a" })).toEqual({ refused: SITES_WRITE_WORDS.adminConnect });
    const nina = await keyFor(NINA);
    expect(await tool(nina, "connect_page", { idea: "spring", url: "not a page" })).toEqual({ refused: YOUR_PAGES_ERRORS.invalid_address });
    expect(await tool(nina, "connect_page", { idea: "spring", url: "http://notes.lumen.example/a" })).toEqual({ refused: YOUR_PAGES_ERRORS.https_only });
    expect(await tool(nina, "connect_page", { idea: "fern", url: "https://notes.lumen.example/a" })).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    vi.stubEnv("SITES_PAGES_ENABLED", "");
    expect(await tool(nina, "connect_page", { idea: "spring", url: "https://notes.lumen.example/a" })).toEqual({ refused: SITES_WRITE_WORDS.pagesOff });
    expect(read).not.toHaveBeenCalled();
  });
});
