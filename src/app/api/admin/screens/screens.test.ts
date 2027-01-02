import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// A picture of a public page, from its link to being kept or binned, over the real routes, with a
// pretend bucket and database. What the knowledge worker opens is in workers/knowledge-scraper.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);
const worker = vi.hoisted(() => ({ runJob: vi.fn() }));
vi.mock("@google-cloud/run", () => ({ JobsClient: class { runJob = worker.runJob; } }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant/rateLimit", () => limits);

const all = await import("./route");
const read = await import("./[readId]/route");
const one = await import("./[readId]/[size]/route");
const { sweepWaitingScreens } = await import("@/lib/tenant/waitingScreens");
const { GET: openPublic } = await import("@/app/api/email-asset/[...path]/route");

const member = (tenantId = "ten_A"): TenantContext => ({ tenantId, region: "us", source: "idtoken", userId: "usr_member", role: "member" });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) => new Request("http://localhost/api/admin/screens", { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ask = async (url: unknown) => {
  const res = await all.POST(req("POST", { url }));
  return [res.status, (await res.json()) as { id?: string; error?: string }] as const;
};
const list = async () => ((await (await all.GET(req("GET"))).json()) as { screens: { id: string }[] }).screens;
const at = (readId: string, size: string) => ({ params: Promise.resolve({ readId, size }) });
const put = (id: string, name: string, file: Buffer | string, tenantId = "ten_A") => bucket.files.set(`waiting-screens/${tenantId}/${id}/${name}`, Buffer.from(file));
/** The worker's answer, as src/screens.ts there puts it away. */
const answer = (id: string, result: object, pictures = ["computer", "phone"]) => {
  for (const size of pictures) put(id, size, PNG);
  put(id, "result", JSON.stringify(result));
};
const asked = async (url = "https://stillpoint.example/prices") => (await ask(url))[1].id!;

beforeEach(() => {
  for (const [name, value] of Object.entries({ PRODUCT_SCREENS_ENABLED: "true", CAROUSELS_ENABLED: "true", EMAIL_ASSET_BUCKET: "example-assets", GOOGLE_CLOUD_PROJECT: "example-project", KNOWLEDGE_JOB_NAME: "knowledge-scraper" })) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
  bucket.empty();
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A");
  seedBrand(db, "ten_B");
  session.getAdminContext.mockResolvedValue(member());
  worker.runJob.mockReset().mockResolvedValue([{}]);
  limits.isRateLimited.mockResolvedValue(false);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("who may", () => {
  it("is anyone in a brand that may show its product, from YouGrow's own pages", async () => {
    const every = (method: string, headers = {}) => [
      method === "POST" ? all.POST(req("POST", { url: "https://stillpoint.example" }, headers)) : all.GET(req("GET", undefined, headers)),
      read.DELETE(req("DELETE", undefined, headers), at("x", "")),
      one.GET(req("GET", undefined, headers), at("x", "phone")),
      one.DELETE(req("DELETE", undefined, headers), at("x", "phone")),
    ];
    const answers = async (method = "POST", headers = {}) => Promise.all(every(method, headers).map(async (res) => [(await res).status, ((await (await res).json()) as { error?: string }).error]));
    expect(await answers("POST", { "sec-fetch-site": "cross-site" })).toEqual(Array(4).fill([403, "cross_site_forbidden"]));
    session.getAdminContext.mockResolvedValue(null);
    for (const method of ["GET", "POST"]) expect(await answers(method)).toEqual(Array(4).fill([401, "unauthorized"]));
    session.getAdminContext.mockResolvedValue(member());
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect(await answers()).toEqual(Array(4).fill([403, "not_included"]));
    vi.stubEnv("PRODUCT_SCREENS_ENABLED", "");
    expect(await answers()).toEqual(Array(4).fill([503, "product_screens_disabled"]));
    expect([worker.runJob.mock.calls.length, bucket.files.size]).toEqual([0, 0]);
  });
});

it("does nothing for a page left open on another brand", async () => {
  const id = await asked();
  const left = { "x-for-brand": "ten_B" };
  const answers = [all.GET(req("GET", undefined, left)), all.POST(req("POST", { url: "https://stillpoint.example" }, left)), read.DELETE(req("DELETE", undefined, left), at(id, ""))];
  for (const answer of answers) expect([(await answer).status, await (await answer).json()]).toEqual([409, { error: "other_brand" }]);
  expect([(await list()).map((one) => one.id), worker.runJob.mock.calls.length]).toEqual([[id], 1]);
  expect((await all.GET(req("GET", undefined, { "x-for-brand": "ten_A" }))).status).toBe(200);
});

describe("a link to a public page", () => {
  it("is taken as people write it, and comes back as it was opened", async () => {
    for (const [as, opened] of [["stillpoint.example", "https://stillpoint.example/"], ["stillpoint.example:8443/prices", "https://stillpoint.example:8443/prices"], ["HTTPS://Stillpoint.example/prices", "https://stillpoint.example/prices"]] as const) expect(await ask(as), as).toEqual([200, { id: expect.any(String), url: opened }]);
  });

  it("goes to the knowledge worker with one-time addresses, and nothing about whose it is", async () => {
    const id = await asked("stillpoint.example/prices#monthly");
    const [{ name, overrides }] = worker.runJob.mock.calls[0]!;
    expect(name).toBe("projects/example-project/locations/us-central1/jobs/knowledge-scraper");
    const env = Object.fromEntries(overrides.containerOverrides[0].env.map((v: { name: string; value: string }) => [v.name, v.value]));
    const where = (file: string) => `https://storage.googleapis.com/put/waiting-screens/ten_A/${id}/${file}`;
    expect({ ...env, PUT_AT: JSON.parse(env.PUT_AT) }).toEqual({ JOB_KIND: "screens", PAGE_URL: "https://stillpoint.example/prices#monthly", PUT_AT: { computer: where("computer"), phone: where("phone"), result: where("result") } });
    expect(await list()).toMatchObject([{ id, url: "https://stillpoint.example/prices#monthly", state: "taking", sizes: [] }]);
  });

  it("is refused when it isn't one", async () => {
    for (const url of ["", "   ", undefined, 7, "http://stillpoint.example", "ftp://stillpoint.example", "https://localhost/", "https://10.0.0.1/", "https://metadata.google.internal/", "not a link", "javascript:alert(1)", "https://anna:secret@stillpoint.example/", "https://anna@stillpoint.example/", "mailto:anna@stillpoint.example"]) expect(await ask(url), String(url)).toEqual([400, { error: "bad_link" }]);
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "");
    expect(await ask("https://stillpoint.example")).toEqual([503, { error: "links_not_set_up" }]);
    expect([await list(), worker.runJob.mock.calls.length, bucket.files.size]).toEqual([[], 0, 0]);
  });

  it("is refused when there are too many, and leaves nothing behind when the worker won't start", async () => {
    worker.runJob.mockRejectedValueOnce(new Error("denied"));
    expect(await ask("https://stillpoint.example")).toEqual([502, { error: "not_started" }]);
    expect(bucket.files.size).toBe(0);
    bucket.onSave = () => Promise.reject(new Error("no room"));
    expect(await ask("https://stillpoint.example")).toEqual([502, { error: "not_started" }]);
    bucket.onSave = null;
    expect([bucket.files.size, worker.runJob.mock.calls.length]).toEqual([0, 1]);
    limits.isRateLimited.mockResolvedValueOnce(true);
    expect((await ask("https://stillpoint.example"))[0]).toBe(429);
    for (let i = 0; i < 10; i++) await asked();
    expect(await ask("https://stillpoint.example")).toEqual([409, { error: "too_many_waiting" }]);
  });
});

describe("what comes back", () => {
  it("waits for its brand's own people, and has no other address", async () => {
    const id = await asked();
    put(id, "computer", PNG);
    // Not before the answer is in, as another picture may be on its way.
    expect(await list()).toMatchObject([{ state: "taking", sizes: [] }]);
    answer(id, { title: "  Prices\n at Stillpoint " });
    expect(await list()).toEqual([{ id, url: "https://stillpoint.example/prices", at: expect.any(String), title: "Prices at Stillpoint", sizes: ["computer", "phone"], state: "taken" }]);

    const picture = await one.GET(req("GET"), at(id, "phone"));
    expect([picture.status, picture.headers.get("content-type"), picture.headers.get("cache-control"), picture.headers.get("x-content-type-options")]).toEqual([200, "image/png", "private, no-store", "nosniff"]);
    expect(Buffer.from(await picture.arrayBuffer())).toEqual(PNG);
    for (const size of ["result", "asked", "computer/../result", ""]) expect((await one.GET(req("GET"), at(id, size))).status, size).toBe(404);
    for (const path of [["waiting-screens", "ten_A", id, "phone"], ["waiting-screens", "ten_A", `${id}/phone`]]) expect((await openPublic(req("GET"), { params: Promise.resolve({ path }) })).status).toBe(404);

    session.getAdminContext.mockResolvedValue(member("ten_B"));
    expect([await list(), (await one.GET(req("GET"), at(id, "phone"))).status]).toEqual([[], 404]);
    await one.DELETE(req("DELETE"), at(id, "phone"));
    await read.DELETE(req("DELETE"), at(`../ten_A/${id}`, ""));
    session.getAdminContext.mockResolvedValue(member());
    expect(await list()).toMatchObject([{ sizes: ["computer", "phone"] }]);
  });

  it("is only ever a picture, whatever was put there", async () => {
    const id = await asked();
    answer(id, { title: 7, problem: "<script>" }, []);
    put(id, "phone", "<html>");
    expect(await list()).toMatchObject([{ title: "", state: "taken", sizes: ["phone"] }]);
    expect((await one.GET(req("GET"), at(id, "phone"))).status).toBe(404);
    put(id, "result", "x".repeat(20_000));
    expect(await list()).toMatchObject([{ title: "", sizes: ["phone"] }]);
    put(id, "phone", Buffer.concat([PNG, Buffer.alloc(40_000_000)]));
    expect((await one.GET(req("GET"), at(id, "phone"))).status).toBe(404);
  });

  it("isn't called failed while its last picture is being kept or binned", async () => {
    const id = await asked();
    answer(id, { title: "Prices" }, []);
    expect(await list()).toEqual([]);
  });

  it.each(["asked", "result"])("leaves out one that is binned while the list is read, and doesn't say it failed: %s", async (file) => {
    const [binned, other] = [await asked(), await asked()];
    for (const id of [binned, other]) answer(id, { title: "Prices" });
    bucket.onRead = async () => void bucket.files.delete(`waiting-screens/ten_A/${binned}/${file}`);
    expect(await list()).toMatchObject([{ id: other, state: "taken" }]);
  });

  it("says why there is none, and gives up on a worker that never answers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const [refused, silent] = [await asked(), await asked()];
    answer(refused, { title: "", problem: "refused" }, []);
    const states = async () => Object.fromEntries((await list() as { id: string; state: string; problem?: string }[]).map(({ id, state, problem }) => [id, [state, problem]]));
    expect(await states()).toEqual({ [refused]: ["failed", "refused"], [silent]: ["taking", undefined] });
    vi.advanceTimersByTime(6 * 60_000);
    expect(await states()).toEqual({ [refused]: ["failed", "refused"], [silent]: ["failed", "no_answer"] });
  });

  it("goes one picture at a time, and its folder with the last", async () => {
    const [id, other] = [await asked(), await asked()];
    answer(id, { title: "Prices" });
    answer(other, { title: "Home" });
    await one.DELETE(req("DELETE"), at(id, "computer"));
    expect(bucket.names(`waiting-screens/ten_A/${id}/`).sort()).toEqual(["asked", "phone", "result"]);
    await one.DELETE(req("DELETE"), at(id, "phone"));
    expect(bucket.names(`waiting-screens/ten_A/${id}/`)).toEqual([]);
    expect(await list()).toMatchObject([{ id: other }]);
    await read.DELETE(req("DELETE"), at(other, ""));
    expect(bucket.files.size).toBe(0);
  });
});

describe("a picture nobody kept", () => {
  it("is deleted after a day, whatever brand's it is, and nothing else in the bucket is", async () => {
    const now = new Date("2027-01-03T12:00:00Z");
    const old = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
    const keys = ["waiting-screens/ten_A/a/computer", "waiting-screens/ten_B/b/asked", "waiting-screens/ten_B/b/result", "brand/ten_A/private-screenshots/x.png", "ten_A/camp_1/y.png"];
    for (const key of keys) {
      bucket.files.set(key, PNG);
      bucket.made.set(key, old);
    }
    bucket.files.set("waiting-screens/ten_A/c/phone", PNG);
    bucket.made.set("waiting-screens/ten_A/c/phone", new Date(now.getTime() - 23 * 60 * 60_000).toISOString());
    bucket.files.set("waiting-screens/ten_A/d/phone", PNG);
    bucket.made.set("waiting-screens/ten_A/d/phone", "who knows");
    expect(await sweepWaitingScreens({ now, deadlineMs: 0 })).toBe(0);
    expect(await sweepWaitingScreens({ now })).toBe(3);
    expect([...bucket.files.keys()].sort()).toEqual(["brand/ten_A/private-screenshots/x.png", "ten_A/camp_1/y.png", "waiting-screens/ten_A/c/phone", "waiting-screens/ten_A/d/phone"]);
  });

  it("isn't offered any more once it's a day old, before it is deleted too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    answer(await asked(), { title: "Prices" });
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(await list()).toEqual([]);
  });
});
