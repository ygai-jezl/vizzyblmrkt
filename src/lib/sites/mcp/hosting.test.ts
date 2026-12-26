import { strToU8, zipSync, type Zippable } from "fflate";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { FERNHILL, makeWorld, T0, type World } from "@/lib/work/testing/world";
import { handleDraftUpload } from "../built/upload";
import { CHECK_WORDS, CHECKS_OLD_WORDS, HOSTING_INSTRUCTIONS, HOSTING_TOOL_WORDS, LIMITS_LINE, SAVED_WORDS, UPLOAD_WORDS } from "../built/words";
import { HOSTING_TOOLS } from "./catalog";
import { DRAFT_PATH } from "./hosting";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { SITES_INSTRUCTIONS, SITES_READ_WORDS } from "./words";

// Saving a page from an editor (Work task 28), as an editor does it: ask for the pass, send the
// folder with it, and read the checks. Nina is an admin of Lumen Notes and Sam a member.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;
const PK = "pk_test0000000000000000";
const ON = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_LOOKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_HOSTING_ENABLED"];
const GOOD = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Offline notes</title><script src="${ORIGIN}/sites.js" defer></script></head><body><h1>Offline notes</h1><yg-waitlist key="${PK}"></yg-waitlist><a href="https://notes.lumen.example/privacy">Privacy</a></body></html>`;

let w: World;
let store: FakeBuiltPageStore;
let deps: SitesMcpDeps;

async function rpc(header: string, method: string, params: Record<string, unknown> = {}): Promise<Body> {
  const r = await handleSitesMcp(new Request(`${ORIGIN}/api/mcp/sites`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, "x-forwarded-proto": "https", authorization: header }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), deps);
  return (await r.json()) as Body;
}
async function tool(header: string, name: string, args: Record<string, unknown> = { idea: "spring" }): Promise<Body> {
  const r = await rpc(header, "tools/call", { name, arguments: args });
  if (r.error) return { unknown: r.error.message };
  return r.result.isError ? { refused: r.result.content[0].text } : r.result.structuredContent;
}
const names = async (header: string) => ((await rpc(header, "tools/list")).result.tools as Body[]).map((t) => t.name as string);
const keyFor = async (userId: string, over: Parameters<typeof storedKey>[3] = {}, brand = LUMEN_US) => (await storedKey(w.control, userId, brand, { app: "claude_code", permissions: ["sites"], sessions: false, ...over })).header;

/** Send files as the answer to save_page_draft says to. */
async function sendAs(told: Body, files: Zippable): Promise<Body> {
  const r = await handleDraftUpload(new Request(told.send.address, { method: told.send.method, headers: { host: HOST, "x-forwarded-proto": "https", ...told.send.headers }, body: zipSync(files) as BodyInit }), deps);
  return { status: r.status, ...((await r.json()) as Body) };
}

beforeEach(() => {
  __resetWorkKeyCaches();
  for (const k of ON) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key");
  for (const k of ["GRANTED_ONLY_FEATURES", "EMAIL_DEFAULT_PRIVACY_URL", "NEXT_PUBLIC_PLATFORM_ORIGIN"]) vi.stubEnv(k, "");
  // A set date: the test keys run out on one, so the real clock would end these tests with them.
  w = makeWorld(T0);
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), emailSenderConfig: { privacyPolicyUrl: "https://notes.lumen.example/privacy" } });
  w.us.seed("campaigns", "spring", { tenantId: LUMEN_US, waitlistName: "Offline notes", questions: [], createdAt: T0, archivedAt: null });
  w.eu.seed("campaigns", "fern", { tenantId: FERNHILL, waitlistName: "Fern club", questions: [], createdAt: T0, archivedAt: null });
  w.us.seed("launch_page_keys", "spring", { tenantId: LUMEN_US, campaignId: "spring", keyId: PK, createdBy: NINA, createdAt: T0, updatedAt: T0, replacedAt: null, replacedBy: null });
  store = new FakeBuiltPageStore();
  deps = { ...w.deps, now: () => new Date(T0), builtPages: store, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async () => false, log: () => {} };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who gets the hosting tools", () => {
  const HOSTING = HOSTING_TOOLS.map((t) => t.name);

  it("a key of a brand that may host sees both, and is told about them", async () => {
    const key = await keyFor(NINA);
    expect(await names(key)).toEqual(expect.arrayContaining(HOSTING));
    expect((await rpc(key, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions).toBe(`${SITES_INSTRUCTIONS} ${HOSTING_INSTRUCTIONS}`);
  });

  it("nobody does while the switch is off, and the instructions are as they were", async () => {
    vi.stubEnv("SITES_HOSTING_ENABLED", "");
    const key = await keyFor(NINA);
    for (const n of HOSTING) {
      expect(await names(key)).not.toContain(n);
      expect((await tool(key, n)).unknown).toBeTruthy();
    }
    expect((await rpc(key, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions).toBe(SITES_INSTRUCTIONS);
  });

  it("a brand this copy hasn't let host doesn't, until it is granted", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "site_hosting");
    const key = await keyFor(NINA);
    expect(await names(key)).not.toContain("save_page_draft");
    expect(await tool(key, "save_page_draft")).toEqual({ refused: UPLOAD_WORDS.notAllowed });
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), grantedFeatures: ["site_hosting"] });
    expect(await names(key)).toContain("save_page_draft");
  });

  it("a Read only key reads the checks and can't save, and a Base44 key gets neither", async () => {
    const reads = await names(await keyFor(NINA, { access: "read" }));
    expect(reads).toContain("check_page");
    expect(reads).not.toContain("save_page_draft");
    vi.stubEnv("BASE44_MCP_ENABLED", "true");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    const base44 = await names(await keyFor(NINA, { app: "base44" }));
    for (const n of HOSTING) expect(base44).not.toContain(n);
  });
});

describe("saving a page from an editor", () => {
  it("gives a pass and the line to send with, takes the folder, and reads the checks back", async () => {
    const key = await keyFor(SAM);
    expect(await tool(key, "check_page")).toMatchObject({ saved: false, says: HOSTING_TOOL_WORDS.noDraft });
    const told = await tool(key, "save_page_draft");
    expect(told).toMatchObject({ idea: "spring", name: "Offline notes", send: { method: "PUT", address: `${ORIGIN}${DRAFT_PATH}` }, limits: LIMITS_LINE });
    expect(told).not.toHaveProperty("replaces");
    const auth = told.send.headers.Authorization as string;
    expect(told.command).toContain(`-H "Authorization: ${auth}"`);
    expect(told.command).toContain(`"${ORIGIN}${DRAFT_PATH}"`);

    const first = await sendAs(told, { dist: { "index.html": strToU8("<h1>Hi</h1><form><input type=email></form>") } });
    expect(first.status).toBe(200);
    expect(first.stops).toEqual([CHECK_WORDS.noTitle, CHECK_WORDS.noWaitlist, CHECK_WORDS.noPrivacyLink.replace("{url}", "https://notes.lumen.example/privacy"), CHECK_WORDS.ownForm.replace("{names}", "an email field in index.html")]);
    expect(first.next).toBe(SAVED_WORDS.fixStops);

    const again = await tool(key, "save_page_draft");
    expect(again.replaces).toBe(SAVED_WORDS.replaces);
    const second = await sendAs(again, { "index.html": strToU8(GOOD) });
    expect([second.stops, second.next]).toEqual([[], SAVED_WORDS.lookItOver]);
    const read = await tool(key, "check_page");
    expect(read).toMatchObject({ saved: true, savedWith: "Claude Code", title: "Offline notes", files: 1, stops: [] });
    expect(read).not.toHaveProperty("old");
  });

  it("reads the checks again once the brand's privacy link has moved, or says they may be old", async () => {
    const key = await keyFor(NINA);
    await sendAs(await tool(key, "save_page_draft"), { "index.html": strToU8(GOOD) });
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), emailSenderConfig: { privacyPolicyUrl: "https://notes.lumen.example/legal" } });
    store.failIn.add("us");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await tool(key, "check_page")).toMatchObject({ stops: [], old: CHECKS_OLD_WORDS.not_now });
    store.failIn.clear();
    expect((await tool(key, "check_page")).stops).toEqual([CHECK_WORDS.noPrivacyLink.replace("{url}", "https://notes.lumen.example/legal")]);
  });

  it("knows only the key's own brand's ideas, and no link only list", async () => {
    const key = await keyFor(NINA);
    w.us.seed("campaigns", "links", { tenantId: LUMEN_US, waitlistName: "Links", linkOnly: true, createdAt: T0, archivedAt: null });
    for (const idea of ["fern", "nothing", "links"]) for (const t of ["save_page_draft", "check_page"]) expect(await tool(key, t, { idea }), `${t} ${idea}`).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    expect(w.us.collectionCalls("built_pages")).toBe(0);
  });

  it("says so when this copy can't keep pages or give out passes yet", async () => {
    const key = await keyFor(NINA);
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "");
    vi.stubEnv("CANVAS_ALLOW_INSECURE_LOCAL", "");
    expect(await tool(key, "save_page_draft")).toEqual({ refused: UPLOAD_WORDS.noPass });
    store.readyIn.delete("us");
    expect(await tool(key, "save_page_draft")).toEqual({ refused: UPLOAD_WORDS.noStorage });
  });
});

describe("the hosting tools' words", () => {
  it("keep the house style, and name the door that is there", () => {
    for (const line of HOSTING_TOOLS.flatMap((t) => [t.title, t.description])) {
      expect(dashesIn(line)).toEqual([]);
      expect(aiTellsIn(line)).toEqual([]);
    }
    expect(existsSync(join(process.cwd(), "src/app", DRAFT_PATH, "route.ts"))).toBe(true);
  });
});
