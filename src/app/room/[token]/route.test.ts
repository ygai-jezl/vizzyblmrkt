import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { countDocReads } from "@/lib/tenant/testing/countReads";

// An investor's room page (RAISE_ROOM_LINKS_ENABLED) through the route: GET and HEAD, the same
// headers on 200, 404 and 429, and one routing read for a token that isn't a live link. Made-up
// brands and people only.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");
const { roomLinkRequest } = await import("@/lib/raise/room/sendApi");
const { boardWorld } = await import("@/lib/raise/pipeline/testing/world");
const { reasonsOn } = await import("@/lib/raise/said/testing/env");

const ACME = { tenantId: "ten_acme", region: "us" as const, source: "idtoken" as const, userId: "usr_admin", role: "admin" as const };
const HEADERS = ["content-type", "cache-control", "referrer-policy", "x-robots-tag", "content-security-policy"];
const visit = (method: "GET" | "HEAD", token: string) =>
  (method === "GET" ? route.GET : route.HEAD)(new Request(`http://localhost/room/${token}`, { method, headers: { "x-forwarded-for": "203.0.113.9" } }), { params: Promise.resolve({ token }) });
const headersOf = (res: Response) => Object.fromEntries(HEADERS.map((h) => [h, res.headers.get(h)]));

let db: FakeFirestore;
let counter: ReturnType<typeof countDocReads>;
let token: string;
let jo: string;

beforeEach(async () => {
  vi.clearAllMocks();
  reasonsOn(["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]);
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  db = new FakeFirestore();
  store.db = db;
  db.seed("tenants", "ten_acme", { tenantName: "Acme", rootDomain: "acme.example.test", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
  const w = await boardWorld(db, { ctx: ACME });
  jo = await w.add({ email: "jo@meadow.example.test", first: "Jo", last: "Example", stage: "contacted" });
  const r = await roomLinkRequest(ACME, { op: "make", personId: jo }, { db, granted: async () => true, origin: "https://app.example.test" });
  token = (r.body as { link: string }).link.split("/room/")[1]!;
  // Count every single document read from here on, by collection.
  counter = countDocReads(db);
});
afterEach(() => vi.unstubAllEnvs());

describe("/room/[token]", () => {
  it("answers 200, 404 and 429 with the same headers, by GET and by HEAD", async () => {
    const ok = await visit("GET", token);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("Acme data room");
    const gone = await visit("GET", "r-BBBBBBBBBBBBBBBBBBBBBBBB");
    expect(gone.status).toBe(404);
    limits.isRateLimited.mockResolvedValueOnce(true);
    const busy = await visit("GET", token);
    expect(busy.status).toBe(429);
    const head = await visit("HEAD", token);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const expected = {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex, nofollow",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    };
    for (const res of [ok, gone, busy, head]) expect(headersOf(res)).toEqual(expected);
    expect(headersOf(await visit("HEAD", "not-a-token"))).toEqual(expected);
  });

  it("reads one document, the routing row, for an unknown, a malformed and a switched off token", async () => {
    const tokens = ["r-BBBBBBBBBBBBBBBBBBBBBBBB", "not-a-token", "r-%2e%2e"];
    for (const t of tokens) {
      counter.reset();
      expect((await visit("GET", t)).status).toBe(404);
      expect(counter.reads).toEqual(["room_links"]);
    }
    await roomLinkRequest(ACME, { op: "off", personId: jo }, { db, granted: async () => true });
    counter.reset();
    expect((await visit("GET", token)).status).toBe(404);
    expect(counter.reads).toEqual(["room_links"]);
  });

  it("answers a question post with 303 back to the box, and a post to a dead link as a visit (ROOM_CHAT_ENABLED)", async () => {
    vi.stubEnv("ROOM_CHAT_ENABLED", "true");
    db.seed("tenants", "ten_acme", { tenantName: "Acme", rootDomain: "acme.example.test", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", emailSenderConfig: { privacyPolicyUrl: "https://acme.example.test/privacy", domains: [] } });
    const { changeChatSettings } = await import("@/lib/raise/room/chat/store");
    await changeChatSettings(ACME, () => ({ on: true, lines: [], at: "2026-12-09T10:00:00.000Z" }), { db });
    const postTo = (t: string, headers: Record<string, string>) =>
      route.POST(new Request(`http://localhost/room/${t}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.9", host: "localhost", ...headers }, body: "q=Who+else+is+investing%3F" }), { params: Promise.resolve({ token: t }) });
    const res = await postTo(token, { "sec-fetch-site": "same-origin", origin: "null" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/room/${token}#ask`);
    expect(res.headers.get("content-security-policy")).toContain("form-action 'self'");
    const page = await (await visit("GET", token)).text();
    expect(page).toContain("Who else is investing?");
    const cross = await postTo(token, { "sec-fetch-site": "cross-site" });
    expect(cross.headers.get("location")).toBe(`/room/${token}?asked=failed#ask`);
    const dead = await postTo("r-BBBBBBBBBBBBBBBBBBBBBBBB", { "sec-fetch-site": "same-origin" });
    expect(dead.status).toBe(404);
  });
});
