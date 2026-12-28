import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localLivePageStore, newLiveId, type LiveFile } from "@/lib/tenant/livePageStore";
import { readConfig } from "../../../../workers/pages-server/src/config.mjs";
import { makeLive } from "../../../../workers/pages-server/src/live.mjs";
import { makeServe } from "../../../../workers/pages-server/src/serve.mjs";
import { bucketStore, folderStore } from "../../../../workers/pages-server/src/store.mjs";

// The pages server (workers/pages-server), read from the very folder the app writes. What is live is
// served with the safety rules, everything else is the same Not found, and a page that was taken
// down is never shown because storage is slow.

const T0 = Date.parse("2026-06-01T10:00:00.000Z");
const ENV = { SITES_PAGES_HOST: "pages.example.com", PAGES_APP_ORIGIN: "https://app.example.com", SITES_LIVE_BUCKET: "acme-live", OLD_ANALYTICS_COOKIE_DOMAIN: "example.com" };
const file = (words: string, type = "text/html; charset=utf-8"): LiveFile => ({ data: new TextEncoder().encode(words), type });
type Headers = Record<string, string | string[] | undefined>;

let root: string;
let app: ReturnType<typeof localLivePageStore>;
let store: ReturnType<typeof folderStore>;
let now: number;
let log: ReturnType<typeof vi.fn>;
let serve: ReturnType<typeof makeServe>;
const ids: Record<string, string> = {};

async function put(brand: string, idea: string, files: Record<string, LiveFile>) {
  const id = newLiveId(brand);
  await app.putFiles(id, new Map(Object.entries(files)));
  ids[idea] = id;
  return id;
}
async function host(name: string, tenant: string, pages: Record<string, string>, more: object = {}) {
  const { generation } = await app.readHost(name);
  await app.writeHost(name, { v: 1, tenant, pages: Object.fromEntries(Object.entries(pages).map(([k, live]) => [k, { live }])), ...more }, generation);
}
async function get(url: string, headers: Headers = {}, method = "GET") {
  const u = new URL(url);
  const r = await serve({ method, url: url.slice(u.origin.length) || "/", headers: { host: u.host, ...headers } });
  const text = r.body === null ? null : typeof r.body === "string" ? r.body : r.headers["content-encoding"] === "gzip" ? gunzipSync(r.body).toString() : Buffer.from(r.body).toString();
  return { status: r.status, headers: r.headers as Record<string, string>, text };
}
const start = (env: Record<string, string> = ENV) => {
  serve = makeServe({ config: readConfig(env), live: makeLive({ store, now: () => now }), now: () => now, log });
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pages-server-"));
  app = localLivePageStore(root);
  store = folderStore(root);
  now = T0;
  log = vi.fn();
  await put("ten_fern", "spring", { "index.html": file("<h1>Spring</h1>"), "assets/app.js": file("let a = 1", "text/javascript; charset=utf-8"), "about/index.html": file("<h1>About</h1>"), "img/fée.webp": file("x", "image/webp") });
  await put("ten_lumen", "ride", { "index.html": file("<h1>Rides</h1>") });
  await host("fernhill", "ten_fern", { spring: ids.spring! });
  await host("lumen", "ten_lumen", { ride: ids.ride! });
  start();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const FERN = "https://fernhill.pages.example.com";

describe("a live page", () => {
  it("is served whole, with its files as their own types, and a line to report it", async () => {
    const page = await get(`${FERN}/spring/`);
    expect(page).toMatchObject({ status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    expect(page.text).toMatch(/^<h1>Spring<\/h1>\n<p /);
    expect(page.text).toContain('href="https://app.example.com/report?idea=spring&#38;t=ten_fern&#38;from=page"');
    expect(await get(`${FERN}/spring/assets/app.js?v=2`)).toMatchObject({ status: 200, text: "let a = 1", headers: { "content-type": "text/javascript; charset=utf-8" } });
    // A name with letters outside English, as a browser sends it, in either way they can be written.
    for (const name of ["f%C3%A9e", "fe%CC%81e"]) expect((await get(`${FERN}/spring/img/${name}.webp`)).status, name).toBe(200);
  });

  it("is found with or without a folder's last slash, and its question mark is kept", async () => {
    expect(await get(`${FERN}/spring?yg_verified=1`)).toMatchObject({ status: 308, headers: { location: "/spring/?yg_verified=1" }, text: null });
    expect(await get(`${FERN}/spring/about`)).toMatchObject({ status: 308, headers: { location: "/spring/about/" } });
    expect((await get(`${FERN}/spring/about/`)).text).toContain("<h1>About</h1>");
  });

  it("is sent zipped to a browser that takes it, and not at all to one that has it", async () => {
    const zipped = await get(`${FERN}/spring/`, { "accept-encoding": "gzip, deflate, br" });
    expect(zipped).toMatchObject({ headers: { "content-encoding": "gzip", vary: "accept-encoding" }, text: expect.stringContaining("Spring") });
    expect((await get(`${FERN}/spring/`, { "accept-encoding": "br, gzip;q=0" })).headers["content-encoding"]).toBeUndefined();
    expect((await get(`${FERN}/spring/img/f%C3%A9e.webp`, { "accept-encoding": "gzip" })).headers["content-encoding"]).toBeUndefined();
    const again = await get(`${FERN}/spring/`, { "accept-encoding": "gzip", "if-none-match": `W/${zipped.headers.etag}` });
    expect(again).toMatchObject({ status: 304, text: null });
    expect(again.headers["content-security-policy"]).toBe(zipped.headers["content-security-policy"]);
    const head = await get(`${FERN}/spring/`, {}, "HEAD");
    expect(head).toMatchObject({ status: 200, text: null });
    expect(Number(head.headers["content-length"])).toBeGreaterThan(15);
  });
});

describe("everything else is the same Not found", () => {
  it.each([
    ["another brand's idea at this brand's address", `${FERN}/ride/`],
    ["an idea with nothing live", `${FERN}/autumn/`],
    ["a file that isn't on the page's list", `${FERN}/spring/draft.html`],
    ["the top of an address", `${FERN}/`],
    ["a name nobody has", "https://nobody.pages.example.com/spring/"],
    ["the pages host itself", "https://pages.example.com/spring/"],
    ["a name in front of a name", "https://a.fernhill.pages.example.com/spring/"],
    ["the app's own host", "https://app.example.com/spring/"],
    ["a host that only ends the same", "https://fernhill.pages.example.com.evil.example/spring/"],
    ["what every object has", `${FERN}/__proto__/`],
    ["what every object has, as a file", `${FERN}/spring/constructor`],
  ])("%s", async (_what, url) => {
    const r = await get(url);
    const unknown = await get(`${FERN}/nothing-here/`);
    expect(r.status).toBe(404);
    expect(r).toEqual(unknown);
    expect(r.headers["x-robots-tag"]).toBe("noindex");
  });

  it("a path that tries to leave the page's folder, however it is written, and storage is never asked", async () => {
    const reads = (["readFile", "readList", "readHost"] as const).map((k) => vi.spyOn(store, k));
    start();
    for (const path of ["/spring/../ride/", "/spring/%2e%2e/%2e%2e/h/lumen.json", "/spring/..%2f..%2fm", "/spring/a%5cb", "/spring/%00", "/spring//index.html", "/%E0%A4%A", "//fernhill/spring/", "/spring/./index.html", `/${"a".repeat(3000)}`]) {
      const r = await serve({ method: "GET", url: path, headers: { host: "fernhill.pages.example.com" } });
      expect(r.status, path).toBe(404);
    }
    for (const read of reads) expect(read).not.toHaveBeenCalled();
  });

  it("anything but reading is refused", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "TRACE"]) expect(await get(`${FERN}/spring/`, {}, method)).toMatchObject({ status: 405, headers: { allow: "GET, HEAD" } });
  });
});

describe("the safety rules", () => {
  it("are on every answer, whatever it is", async () => {
    await host("old", "ten_fern", {}, { movedTo: "fernhill" });
    now += 31_000;
    const answers = [await get(`${FERN}/spring/`), await get(`${FERN}/spring/assets/app.js`), await get(`${FERN}/spring`), await get(`${FERN}/none/`), await get(`${FERN}/spring/`, {}, "POST"), await get("https://old.pages.example.com/spring/")];
    vi.spyOn(store, "listHosts").mockRejectedValue(new Error("down"));
    now += 61_000;
    answers.push(await get(`${FERN}/spring/`));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 308, 404, 405, 302, 503]);
    for (const { status, headers } of answers) {
      expect(headers, String(status)).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "DENY", "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin", "origin-agent-cluster": "?1", "strict-transport-security": "max-age=31536000" });
      expect(headers["permissions-policy"]).toContain("camera=()");
    }
  });

  it("let a page run its own code, the waitlist and reCAPTCHA, and send nowhere but the waitlist", async () => {
    const policy = new Map(((await get(`${FERN}/spring/`)).headers["content-security-policy"] ?? "").split("; ").map((d) => [d.split(" ")[0]!, d.split(" ").slice(1)]));
    expect(policy.get("default-src")).toEqual(["'none'"]);
    expect(policy.get("connect-src")).toEqual(["'self'", "https://app.example.com/api/sites/", "https://app.example.com/api/waitlist/", "https://www.google.com/recaptcha/"]);
    expect(policy.get("script-src")).toEqual(["'self'", "'unsafe-inline'", "https://app.example.com/sites.js", "https://www.google.com/recaptcha/", "https://www.gstatic.com/recaptcha/"]);
    for (const none of ["form-action", "frame-ancestors", "object-src", "worker-src"]) expect(policy.get(none), none).toEqual(["'none'"]);
    for (const [, sources] of policy) expect(sources.some((s) => s === "*" || s === "https:" || s === "https://app.example.com" || s === "'unsafe-eval'")).toBe(false);
  });

  it("clear the old analytics cookies the shared domain was given, and only those", async () => {
    const cookies = async (cookie: string) => (await get(`${FERN}/spring/`, { cookie })).headers["set-cookie"];
    expect(await cookies("_ga=GA1.1.2.3; _ga_AB12=x; session=1; _gat=1; __Host-a=2")).toEqual(["_ga=; Domain=example.com; Path=/; Max-Age=0; Secure; SameSite=Lax", "_ga_AB12=; Domain=example.com; Path=/; Max-Age=0; Secure; SameSite=Lax"]);
    expect(await cookies("session=1")).toBeUndefined();
    // With any file: a picture opened by itself can run a script too.
    expect((await get(`${FERN}/spring/assets/app.js`, { cookie: "_ga=1" })).headers["set-cookie"]).toHaveLength(1);
    start({ ...ENV, OLD_ANALYTICS_COOKIE_DOMAIN: "" });
    expect(await cookies("_ga=1")).toBeUndefined();
  });
});

describe("what changes shows within a minute", () => {
  it("a page published, changed and taken offline, each once the list is 30 seconds old", async () => {
    expect((await get(`${FERN}/autumn/`)).status).toBe(404);
    await host("fernhill", "ten_fern", { spring: await put("ten_fern", "spring", { "index.html": file("<h1>Spring two</h1>") }), autumn: await put("ten_fern", "autumn", { "index.html": file("<h1>Autumn</h1>") }) });
    now += 30_000;
    expect((await get(`${FERN}/autumn/`)).text).toContain("Autumn");
    expect((await get(`${FERN}/spring/`)).text).toContain("Spring two");
    await host("fernhill", "ten_fern", {});
    now += 30_000;
    expect((await get(`${FERN}/spring/`)).status).toBe(404);
  });

  it("serves the version live now when the one it knew of has just been cleared away", async () => {
    await get(`${FERN}/spring/`);
    const old = ids.spring!;
    await host("fernhill", "ten_fern", { spring: await put("ten_fern", "spring", { "index.html": file("<h1>Spring two</h1>"), "about/index.html": file("<h1>About two</h1>") }) });
    await app.removeFiles(old);
    now += 2_000;
    expect((await get(`${FERN}/spring/about/`)).text).toContain("About two");
  });

  it("keeps serving while the list can't be read, but never on one a minute old", async () => {
    await get(`${FERN}/spring/`);
    const list = vi.spyOn(store, "listHosts").mockRejectedValue(new Error("down"));
    now += 59_000;
    expect((await get(`${FERN}/spring/`)).status).toBe(200);
    now += 1_000;
    const down = await get(`${FERN}/spring/`);
    expect(down).toMatchObject({ status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } });
    expect(down.text).not.toContain("Spring");
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ severity: "ERROR" }));
    list.mockRestore();
    expect((await get(`${FERN}/spring/`)).status).toBe(200);
  });

  it("reads each thing once, however many ask at the same moment", async () => {
    const spies = [vi.spyOn(store, "listHosts"), vi.spyOn(store, "readHost"), vi.spyOn(store, "readList"), vi.spyOn(store, "readFile")];
    await Promise.all(Array.from({ length: 20 }, () => get(`${FERN}/spring/`)));
    await get(`${FERN}/spring/`);
    expect(spies.map((s) => s.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it("says it can't show the page when its files are missing or its host file is damaged, never Not found", async () => {
    await app.removeFiles(ids.spring!);
    expect((await get(`${FERN}/spring/`)).status).toBe(503);
    vi.spyOn(store, "readHost").mockResolvedValue("{half");
    start();
    expect((await get(`${FERN}/spring/`)).status).toBe(503);
  });
});

describe("a name the brand no longer uses, and a preview", () => {
  it("sends visitors on to the new name, for now and not for good", async () => {
    await host("old", "ten_fern", {}, { movedTo: "fernhill" });
    expect(await get("https://old.pages.example.com/spring/about/?ref=a")).toMatchObject({ status: 302, headers: { location: `${FERN}/spring/about/?ref=a`, "cache-control": "no-store" } });
  });

  it("shows a preview until its time, out of search, and never tells another site its address", async () => {
    await host("preview-abc", "ten_fern", { spring: ids.spring! }, { expiresAt: new Date(T0 + 10_000).toISOString() });
    const url = "https://preview-abc.pages.example.com/spring/";
    expect(await get(url)).toMatchObject({ status: 200, headers: { "x-robots-tag": "noindex, nofollow", "referrer-policy": "same-origin" } });
    expect((await get(`${FERN}/spring/`)).headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    now += 10_000;
    expect((await get(url)).status).toBe(404);
    await host("preview-bad", "ten_fern", { spring: ids.spring! }, { expiresAt: "soon" });
    now += 30_000;
    expect((await get("https://preview-bad.pages.example.com/spring/")).status).not.toBe(200);
  });
});

describe("its settings", () => {
  it("are refused when one is missing or isn't what it should be", () => {
    for (const bad of [{ SITES_PAGES_HOST: "" }, { SITES_PAGES_HOST: "https://pages.example.com" }, { PAGES_APP_ORIGIN: "" }, { PAGES_APP_ORIGIN: "http://app.example.com" }, { PAGES_APP_ORIGIN: "https://app.example.com/admin" }, { SITES_LIVE_BUCKET: "" }, { OLD_ANALYTICS_COOKIE_DOMAIN: "other.example" }]) expect(() => readConfig({ ...ENV, ...bad }), JSON.stringify(bad)).toThrow();
    // A folder is only for a run on a person's own computer.
    expect(() => readConfig({ ...ENV, SITES_LIVE_BUCKET: "", PAGES_LOCAL_FOLDER: "/x" })).toThrow();
    expect(readConfig({ SITES_PAGES_HOST: "pages.localhost:3012", PAGES_APP_ORIGIN: "http://localhost:3002", PAGES_LOCAL_FOLDER: "/x", PORT: "3012" })).toMatchObject({ local: true, folder: "/x", port: 3012 });
  });
});

describe("reading Cloud Storage", () => {
  const answer = (status: number, body: unknown = "") => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  it("asks for the one token it was given, only for the three kinds of name, and lists every page of hosts", async () => {
    const asked: string[] = [];
    let page = 0;
    const s = bucketStore("acme-live", {
      now: () => now,
      fetch: (async (url: string, init: RequestInit) => {
        if (url.startsWith("http://metadata.google.internal/")) {
          expect((init.headers as Record<string, string>)["metadata-flavor"]).toBe("Google");
          asked.push("token");
          return answer(200, { access_token: "t", expires_in: 3600 });
        }
        expect((init.headers as Record<string, string>).authorization).toBe("Bearer t");
        asked.push(decodeURIComponent(url.replace("https://storage.googleapis.com/storage/v1/b/acme-live/o", "")));
        if (url.includes("prefix=")) return page++ ? answer(200, { items: [{ name: "h/lumen.json", generation: "2" }] }) : answer(200, { items: [{ name: "h/fernhill.json", generation: "1" }, { name: "h/a/b.json", generation: "3" }], nextPageToken: "n" });
        return url.includes("missing") ? answer(404) : answer(200, "words");
      }) as typeof fetch,
    });
    expect([...(await s.listHosts())]).toEqual([["fernhill", "1"], ["lumen", "2"]]);
    expect(await s.readHost("fernhill")).toBe("words");
    expect(await s.readFile(ids.spring!, "a b/ü.css")).toEqual(new TextEncoder().encode("words"));
    expect(await s.readFile(ids.spring!, "missing.css")).toBeNull();
    expect(asked).toEqual(["token", "?prefix=h/&maxResults=1000&fields=items(name,generation),nextPageToken", "?prefix=h/&maxResults=1000&fields=items(name,generation),nextPageToken&pageToken=n", "/h/fernhill.json?alt=media", `/f/${ids.spring}/a b/ü.css?alt=media`, `/f/${ids.spring}/missing.css?alt=media`]);
    for (const bad of ["../x", "", "a//b", "/a"]) await expect(s.readFile(ids.spring!, bad)).rejects.toThrow("bad path");
    await expect(s.readList("bp_abc")).rejects.toThrow("bad live id");
    await expect(s.readHost("../p/ten_a")).rejects.toThrow("bad name");
  });

  it("says it failed when storage refuses or the bucket isn't there, never that nothing is live", async () => {
    for (const status of [403, 404, 500]) {
      const s = bucketStore("acme-live", { fetch: (async (url: string) => (url.includes("metadata") ? answer(200, { access_token: "t", expires_in: 3600 }) : answer(status))) as unknown as typeof fetch });
      await expect(s.listHosts(), String(status)).rejects.toThrow();
    }
  });
});
