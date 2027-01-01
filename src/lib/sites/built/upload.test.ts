import { strToU8, zipSync, type Zippable } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import { place } from "@/lib/nav/places";
import { endSignInTokens, getWorkKey } from "@/lib/tenant/workKeys";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import type { WorkKey } from "@/lib/work/keys/types";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedConnection, storedKey } from "@/lib/work/testing/keys";
import { makeWorld, PRIYA, T0, type World } from "@/lib/work/testing/world";
import { getBuiltPage, passForDraft } from "./drafts";
import { unpackPage } from "./unpack";
import { PAGES_A_BRAND } from "./room";
import { handleDraftUpload, UPLOAD_LIMIT, type UploadDeps } from "./upload";
import { CHECK_WORDS, SAVED_WORDS, UPLOAD_WORDS } from "./words";

// The door an editor sends a built page through, on the made up Work world: Nina's key for Lumen
// Notes asks for the pass, and the door takes one page with it.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const HOST = "app.lumen.test";
const ON = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_LOOKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_HOSTING_ENABLED"];
const PAGE: Zippable = { "index.html": strToU8("<!doctype html><title>Offline notes</title>"), assets: { "app.js": strToU8("1") } };

let w: World;
let store: FakeBuiltPageStore;
let deps: UploadDeps;
let key: WorkKey;
let lines: Array<Record<string, unknown>>;
let over: Set<string>;
let clock: number;
const ctx: TenantContext = { tenantId: LUMEN_US, region: "us", userId: NINA, role: "admin", source: "work_key" };

const pass = async (campaign = "spring", by = key) => {
  const made = await passForDraft(ctx, { id: campaign }, by, { ...deps, db: w.us });
  if (typeof made === "string") throw new Error(made);
  return made.pass;
};
const send = (p: string | null, zip: Uint8Array = zipSync(PAGE), headers: Record<string, string> = {}) =>
  handleDraftUpload(new Request(`https://${HOST}/api/sites/draft`, { method: "PUT", headers: { host: HOST, "content-type": "application/zip", ...(p ? { authorization: `Bearer ${p}` } : {}), ...headers }, body: zip as BodyInit }), deps);
const json = async (r: Response) => (await r.json()) as Body;
const page = () => getBuiltPage(ctx, "spring", { db: w.us });
const said = async (r: Response) => [r.status, (await json(r)).error];

beforeEach(async () => {
  __resetWorkKeyCaches();
  for (const k of ON) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  // A set date: the test keys run out on one, so the real clock would end these tests with them.
  clock = Date.parse(T0);
  w = makeWorld(new Date(clock).toISOString());
  w.us.seed("campaigns", "spring", { tenantId: LUMEN_US, waitlistName: "Offline notes", createdAt: T0, archivedAt: null });
  store = new FakeBuiltPageStore();
  lines = [];
  over = new Set();
  deps = { ...w.deps, now: () => new Date(clock), builtPages: store, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async (_s: string, c: RateLimitConfig) => over.has(c.prefix), log: (l) => lines.push(l) };
  key = (await storedKey(w.control, NINA, LUMEN_US, { app: "claude_code", permissions: ["sites"], sessions: false })).key;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sending a built page", () => {
  it("saves it as the idea's draft, says so, and keeps only the page's own files", async () => {
    const r = await send(await pass(), zipSync({ ...PAGE, ".DS_Store": strToU8("x"), "app.js.map": strToU8("{}") }));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const body = await json(r);
    expect(body).toMatchObject({ saved: true, idea: "spring", name: "Offline notes", title: "Offline notes", files: 2, size: "1 KB", leftOut: [".DS_Store", "app.js.map"] });
    const kept = (await page())!;
    expect(kept).toMatchObject({ tenantId: LUMEN_US, campaignId: "spring", upload: null });
    // A key's name is the person's own words, so it isn't kept as the editor's.
    expect(kept.draft).not.toHaveProperty("savedByApp");
    expect(kept.draft).toMatchObject({ savedBy: NINA, savedWith: "claude_code", files: [{ path: "assets/app.js", bytes: 1 }, { path: "index.html", bytes: 43 }], bytes: 44 });
    expect([...store.zips.keys()]).toEqual([`us/p/${LUMEN_US}/spring/${kept.draft!.id}.zip`]);
    const zip = await unpackPage([...store.zips.values()][0]!);
    expect(zip.ok && [...zip.page.files.keys()]).toEqual(["assets/app.js", "index.html"]);
  });

  it("answers with what the checks found, stops first, and what to do next", async () => {
    const body = await json(await send(await pass()));
    expect(body.stops).toEqual([CHECK_WORDS.noPageKey, CHECK_WORDS.noPolicy.replace("{place}", place("sending").label)]);
    expect(body.cantCheck).toContain(CHECK_WORDS.contrast);
    expect(body.next).toBe(SAVED_WORDS.fixStops);
    expect((await page())!.draft!.checks.filter((c) => c.result === "stops").map((c) => c.message)).toEqual(body.stops);
  });

  it("writes one log line with ids and sizes, never the pass or a file's name", async () => {
    const p = await pass();
    await send(p);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: "site_draft_upload", tenantId: LUMEN_US, campaignId: "spring", app: "claude_code", files: 2, status: 200, outcome: "saved" });
    expect(JSON.stringify(lines)).not.toMatch(/ygup_|app\.js/);
  });

  it("replaces the draft before it, and takes that one's files away", async () => {
    await send(await pass());
    const first = (await page())!.draft!.id;
    await send(await pass(), zipSync({ "index.html": strToU8("<title>Two</title>") }));
    const second = (await page())!.draft!;
    expect(second.id).not.toBe(first);
    expect(second.files).toHaveLength(1);
    expect([...store.zips.keys()]).toEqual([`us/p/${LUMEN_US}/spring/${second.id}.zip`]);
  });
});

describe("a pass", () => {
  it("works once", async () => {
    const p = await pass();
    expect((await send(p)).status).toBe(200);
    const kept = await page();
    expect(await said(await send(p))).toEqual([401, "pass_over"]);
    expect(await page()).toEqual(kept);
    expect(store.zips.size).toBe(1);
  });

  it("saves once even when it is sent twice at the same moment, and leaves no files behind", async () => {
    const p = await pass();
    const all = await Promise.all([send(p), send(p)]);
    expect(all.map((r) => r.status).sort()).toEqual([200, 401]);
    expect([...store.zips.keys()]).toEqual([`us/p/${LUMEN_US}/spring/${(await page())!.draft!.id}.zip`]);
  });

  it("stops when a newer one is asked for, and after 15 minutes", async () => {
    const old = await pass();
    const p = await pass();
    expect(await said(await send(old))).toEqual([401, "pass_over"]);
    clock += BUILT_PAGE_LIMITS.passMs;
    expect(await said(await send(p))).toEqual([401, "pass_over"]);
    expect(store.zips.size).toBe(0);
  });

  it("still works after a page that was refused", async () => {
    const p = await pass();
    const refused = await send(p, zipSync({ "package.json": strToU8("{}"), "index.html": strToU8("x") }));
    expect(refused.status).toBe(422);
    const body = await json(refused);
    expect(body.error).toBe("project_folder");
    expect(body.message).toContain("package.json");
    expect((await send(p)).status).toBe(200);
  });

  it.each([
    ["none sent", async () => null, "pass_missing"],
    ["made up", async () => "ygup_abc.def", "pass_invalid"],
    ["a Work key in its place", async () => (await storedKey(w.control, NINA, LUMEN_US)).token, "pass_invalid"],
  ])("is refused with no read when it is %s", async (_n, make, error) => {
    const p = await make();
    const calls = w.control.collectionCalls("tenants");
    expect(await said(await send(p))).toEqual([401, error]);
    expect(w.control.collectionCalls("tenants")).toBe(calls);
    expect(w.us.collectionCalls("built_pages")).toBe(0);
  });

  it.each([
    ["was revoked", () => w.control.seed("work_keys", key.id, { ...w.control.raw("work_keys", key.id)!, revokedAt: T0 })],
    ["has run out", () => w.control.seed("work_keys", key.id, { ...w.control.raw("work_keys", key.id)!, expiresAt: T0 })],
    ["no longer opens Sites", () => w.control.seed("work_keys", key.id, { ...w.control.raw("work_keys", key.id)!, permissions: ["work"] })],
    ["is for a person whose account was turned off", () => void (deps.account = async () => ({ disabled: true, tenantId: null, role: null }))],
  ])("stops when its key %s", async (_n, change) => {
    const p = await pass();
    change();
    __resetWorkKeyCaches();
    expect(await said(await send(p))).toEqual([401, "key_stopped"]);
    expect(store.zips.size).toBe(0);
  });

  it("stops when its person isn't on the brand's team", async () => {
    const theirs = (await storedKey(w.control, PRIYA, LUMEN_US, { permissions: ["sites"] })).key;
    expect(await said(await send(await pass("spring", theirs)))).toEqual([401, "key_stopped"]);
  });

  it("stops when the builder its key was made for is turned off, as its key does", async () => {
    for (const k of ["LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED", "API_V2_ENABLED"]) vi.stubEnv(k, "true");
    const lovable = (await storedKey(w.control, NINA, LUMEN_US, { app: "lovable", permissions: ["sites", "products"], sessions: false })).key;
    const p = await pass("spring", lovable);
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    expect(await said(await send(p))).toEqual([401, "key_stopped"]);
    vi.stubEnv("LOVABLE_MCP_ENABLED", "true");
    expect((await send(p)).status).toBe(200);
    expect((await page())!.draft).toMatchObject({ savedWith: "lovable" });
  });

  it("stops with a sign in, too: while apps may sign in it works, and turning that off ends it", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    const signedIn = (await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { app: "antigravity" } })).key;
    expect((await send(await pass("spring", signedIn))).status).toBe(200);
    expect((await page())!.draft).toMatchObject({ savedWith: "antigravity", savedByApp: "Example Editor" });
    const p = await pass("spring", signedIn);
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "");
    expect(await said(await send(p))).toEqual([401, "key_stopped"]);
  });

  it("stops when its person signs the editor out, though the connection stays, and a new sign in gets a new one", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    const signedIn = (await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { app: "antigravity" } })).key;
    const p = await pass("spring", signedIn);
    await endSignInTokens(signedIn.id, "sites", w.control);
    __resetWorkKeyCaches();
    expect(await said(await send(p))).toEqual([401, "key_stopped"]);
    expect(store.zips.size).toBe(0);
    const again = (await getWorkKey(signedIn.id, w.control))!;
    expect((await send(await pass("spring", again))).status).toBe(200);
  });

  it("stops when its key can only read now", async () => {
    const p = await pass();
    w.control.seed("work_keys", key.id, { ...w.control.raw("work_keys", key.id)!, access: "read" });
    __resetWorkKeyCaches();
    expect(await said(await send(p))).toEqual([403, "read_only"]);
  });
});

describe("what the door refuses", () => {
  it("answers 404 while the switch is off", async () => {
    const p = await pass();
    vi.stubEnv("SITES_HOSTING_ENABLED", "");
    const r = await send(p);
    expect(r.status).toBe(404);
    expect(await json(r)).toEqual({ error: "sites_hosting_off", message: UPLOAD_WORDS.off });
    expect(lines).toEqual([]);
  });

  it("refuses a page from another site", async () => {
    expect((await send(await pass(), undefined, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await send(await pass(), undefined, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });

  it("refuses a brand the copy hasn't let host, and takes one it has", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "site_hosting");
    const p = await pass();
    expect(await said(await send(p))).toEqual([403, "not_allowed"]);
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US)!, grantedFeatures: ["site_hosting"] });
    expect((await send(p)).status).toBe(200);
  });

  it("refuses an idea that has gone, or is a link only list", async () => {
    const p = await pass();
    const idea = w.us.raw("campaigns", "spring")!;
    w.us.seed("campaigns", "spring", { ...idea, linkOnly: true });
    expect(await said(await send(p))).toEqual([404, "idea_missing"]);
    await forTenant(ctx, w.us).campaigns.delete("spring");
    expect(await said(await send(p))).toEqual([404, "idea_missing"]);
  });

  it("refuses a region with nowhere to keep pages, in plain words", async () => {
    store.readyIn.delete("us");
    const r = await send(await pass());
    expect(r.status).toBe(503);
    expect((await json(r)).message).toBe(UPLOAD_WORDS.noStorage);
  });

  it("refuses a zip over the limit by its size, before it is read", async () => {
    const r = await send(await pass(), undefined, { "content-length": String(BUILT_PAGE_LIMITS.zipBytes + 1) });
    expect([r.status, (await json(r)).error]).toEqual([413, "too_big"]);
  });

  it("asks a brand that sends too many to wait, and leaves the pass working", async () => {
    const p = await pass();
    over.add(UPLOAD_LIMIT.prefix);
    const r = await send(p);
    expect([r.status, r.headers.get("retry-after")]).toEqual([429, "60"]);
    over.clear();
    expect((await send(p)).status).toBe(200);
  });

  it("holds only a few in memory at once, and gives the place back however one ends", async () => {
    let release = () => {};
    const waits = new Promise<void>((r) => (release = r));
    deps.check = async () => {
      await waits;
      throw new Error("checks broke");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await pass();
    const held = Array.from({ length: PAGES_A_BRAND }, () => send(p));
    await vi.waitFor(async () => expect((await send(p)).status).toBe(503));
    const busy = await send(p);
    expect([(await json(busy)).error, busy.headers.get("retry-after")]).toEqual(["busy", "5"]);
    release();
    for (const r of await Promise.all(held)) expect(await said(r)).toEqual([503, "unavailable"]);
    delete deps.check;
    expect((await send(p)).status).toBe(200);
  });
});

describe("when something is down", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

  it("saves nothing and leaves the pass working when storage is down", async () => {
    const p = await pass();
    store.failIn.add("us");
    const r = await send(p);
    expect([r.status, (await json(r)).message]).toEqual([503, UPLOAD_WORDS.unavailable]);
    expect((await page())!.draft).toBeNull();
    store.failIn.clear();
    expect((await send(p)).status).toBe(200);
  });

  it("keeps the old draft, whole, when the record can't be written", async () => {
    await send(await pass());
    const before = (await page())!.draft!;
    const p = await pass();
    vi.spyOn(w.us, "runTransaction").mockRejectedValueOnce(new Error("down"));
    expect((await send(p)).status).toBe(503);
    expect((await page())!.draft).toEqual(before);
    expect([...store.zips.keys()]).toEqual([`us/p/${LUMEN_US}/spring/${before.id}.zip`]);
  });
});
