import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { deterministicContactId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import { FREE_NOTICE } from "@/lib/lists/words";
import { LIMITS } from "@/lib/lists/adminApi";

// Lists and boards (LISTS_ENABLED): the switch, same origin and a session for everything; admins
// for every change; rate limits; and a brand only ever sees its own lists and entries.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const index = await import("./route");
const one = await import("./[listId]/route");
const board = await import("./[listId]/board/route");
const entries = await import("./[listId]/entries/route");
const entry = await import("./[listId]/entries/[entryId]/route");
const history = await import("./[listId]/entries/[entryId]/history/route");
const find = await import("./[listId]/find/route");
const personLists = await import("../audience/everyone/[personId]/lists/route");
const newPerson = await import("../audience/everyone/route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u_admin", role: "admin" };
const member = { ...admin, userId: "u_member", role: "member" };
const theirAdmin = { ...admin, tenantId: "ten_B", userId: "u_theirs" };
const T0 = "2026-12-01T09:00:00.000Z";

const req = (path: string, method = "GET", body?: unknown, origin = "http://localhost") =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin, host: "localhost" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const p = (listId: string) => ({ params: Promise.resolve({ listId }) });
const pe = (listId: string, entryId: string) => ({ params: Promise.resolve({ listId, entryId }) });

let db: FakeFirestore;

function person(n: number, tenantId = "ten_A") {
  const id = deterministicContactId(tenantId, `p${n}@example.com`);
  const at = new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  db.seed("contacts", id, { tenantId, contactKey: `p${n}@example.com`, email: `p${n}@example.com`, firstName: `Tester${n}`, memberOf: ["all", "launch:camp1"], sortKey: `${at}|${id}`, searchTokens: [`tester${n}`] });
  return id;
}

async function makeList(template = "beta_testers") {
  const r = await index.POST(req("/api/admin/lists", "POST", { template }));
  const body = (await r.json()) as { list: { key: string; version: number; stage: { options: Array<{ id: string; label: string }> }; fields: Array<{ key: string; label: string; options?: Array<{ id: string }> }> } };
  return body.list;
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  store.db = db;
  for (const [k, v] of Object.entries({
    AUDIENCE_PERSON_LINKS_ENABLED: "true",
    AUDIENCE_ONE_VIEW_ENABLED: "true",
    ONTOLOGY_PERSON_IDS_ENABLED: "true",
    AUDIENCE_FIELDS_ENABLED: "true",
    LISTS_ENABLED: "true",
    PLANS_ENABLED: "false",
  }))
    vi.stubEnv(k, v);
  session.getAdminContext.mockResolvedValue(admin);
});

afterEach(() => vi.unstubAllEnvs());

describe("the lists routes", () => {
  it("don't exist while LISTS_ENABLED is off", async () => {
    vi.stubEnv("LISTS_ENABLED", "false");
    expect((await index.GET(req("/api/admin/lists"))).status).toBe(404);
    expect((await index.POST(req("/api/admin/lists", "POST", { template: "blank" }))).status).toBe(404);
    expect((await board.GET(req("/api/admin/lists/lst_000000000001/board"), p("lst_000000000001"))).status).toBe(404);
    expect((await personLists.GET(req("/api/admin/audience/everyone/x/lists"), { params: Promise.resolve({ personId: "x" }) })).status).toBe(404);
  });

  it("need a session from this app's own origin", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await index.GET(req("/api/admin/lists"))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await index.POST(req("/api/admin/lists", "POST", { template: "blank" }, "https://elsewhere.example"))).status).toBe(403);
  });

  it("make a list from a starting point and list it with its stage counts", async () => {
    const list = await makeList();
    const ids = [person(1), person(2)];
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: ids }), p(list.key))).status).toBe(200);
    const r = await index.GET(req("/api/admin/lists"));
    const body = (await r.json()) as { lists: Array<{ id: string; name: string; total: number; stages: Array<{ label: string; count: number }> }>; canChange: boolean };
    expect(body.canChange).toBe(true);
    expect(body.lists).toHaveLength(1);
    expect(body.lists[0]).toMatchObject({ id: list.key, name: "Beta testers", total: 2 });
    expect(body.lists[0]!.stages[0]).toMatchObject({ label: "Invited", count: 2 });
  });

  it("let members read tables and boards, and refuse their changes with 403", async () => {
    const list = await makeList();
    const sam = person(1);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key));
    session.getAdminContext.mockResolvedValue(member);
    expect((await board.GET(req(`/api/admin/lists/${list.key}/board`), p(list.key))).status).toBe(200);
    expect((await entries.GET(req(`/api/admin/lists/${list.key}/entries`), p(list.key))).status).toBe(200);
    expect((await index.POST(req("/api/admin/lists", "POST", { template: "blank" }))).status).toBe(403);
    expect((await one.PATCH(req(`/api/admin/lists/${list.key}`, "PATCH", { version: 1, name: "Mine" }), p(list.key))).status).toBe(403);
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key))).status).toBe(403);
    const e = deterministicListEntryId("ten_A", list.key, sam);
    const move = await entry.PATCH(req(`/api/admin/lists/${list.key}/entries/${e}`, "PATCH", { stage: list.stage.options[1]!.id, expect: list.stage.options[0]!.id }), pe(list.key, e));
    expect(move.status).toBe(403);
    expect((await entry.DELETE(req(`/api/admin/lists/${list.key}/entries/${e}`, "DELETE"), pe(list.key, e))).status).toBe(403);
  });

  it("answer 400 to a bad body and 409 to a stale move, writing nothing", async () => {
    const list = await makeList();
    const sam = person(1);
    expect((await index.POST(req("/api/admin/lists", "POST", { template: "nonsense" }))).status).toBe(400);
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [] }), p(list.key))).status).toBe(400);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key));
    const e = deterministicListEntryId("ten_A", list.key, sam);
    const [invited, accepted, active] = list.stage.options;
    expect((await entry.PATCH(req(`/api/admin/lists/${list.key}/entries/${e}`, "PATCH", { stage: "nope" }), pe(list.key, e))).status).toBe(400);
    expect((await entry.PATCH(req(`/api/admin/lists/${list.key}/entries/${e}`, "PATCH", { stage: accepted!.id, expect: invited!.id }), pe(list.key, e))).status).toBe(200);
    const stale = await entry.PATCH(req(`/api/admin/lists/${list.key}/entries/${e}`, "PATCH", { stage: active!.id, expect: invited!.id }), pe(list.key, e));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "stale" });
    expect(await forTenant(admin as never, db).listEntries.getById(e)).toMatchObject({ stage: accepted!.id });
  });

  it("remove, then Undo by the removal's id, and read the entry's history", async () => {
    const list = await makeList();
    const sam = person(1);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key));
    const e = deterministicListEntryId("ten_A", list.key, sam);
    const removed = (await (await entry.DELETE(req(`/api/admin/lists/${list.key}/entries/${e}`, "DELETE"), pe(list.key, e))).json()) as { undo: string };
    expect(removed.undo).toMatch(/^ev_/);
    expect((await entry.POST(req(`/api/admin/lists/${list.key}/entries/${e}`, "POST", { undo: removed.undo }), pe(list.key, e))).status).toBe(200);
    const h = (await (await history.GET(req(`/api/admin/lists/${list.key}/entries/${e}/history`), pe(list.key, e))).json()) as { events: Array<{ kind: string }> };
    expect(h.events.map((x) => x.kind).sort()).toEqual(["record.list_added", "record.list_added", "record.list_removed"]);
  });

  it("add a group of up to 2,000, resolved on the server, and say when it was capped", async () => {
    const list = await makeList();
    for (let i = 0; i < 2003; i++) person(i);
    const r = await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { source: { kind: "idea", campaignId: "camp1" } }), p(list.key));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ added: 2000, capped: true });
    expect(await forTenant(admin as never, db).listEntries.count([["listId", "==", list.key]])).toBe(2000);
  }, 60_000);

  it("show the Free notice with 409 lists_limit at the plan's limit, and never on adds", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    db.seed("tenants", "ten_A", { tenantName: "Loaf Lane", rootDomain: "loaflane.example.com", region: "us", status: "active", organisationId: "org_ten_A", orgPlan: "free", allowedOrigins: [], ownerId: "u_admin", createdAt: T0, updatedAt: T0 });
    db.seed("organisations", "org_ten_A", { name: "Loaf Lane", plan: "free", planSince: T0, brandIds: ["ten_A"], ownerIds: ["u_admin"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
    const first = await makeList("blank");
    await makeList("blank");
    await makeList("blank");
    const fourth = await index.POST(req("/api/admin/lists", "POST", { template: "blank" }));
    expect(fourth.status).toBe(409);
    expect(await fourth.json()).toEqual({ error: "lists_limit", message: FREE_NOTICE, used: 3, limit: 3 });
    // Adding to a list never stops at the limit.
    expect((await entries.POST(req(`/api/admin/lists/${first.key}/entries`, "POST", { recordIds: [person(1)] }), p(first.key))).status).toBe(200);
    // Archive one, and a new one can be made; bringing it back checks the room again.
    expect((await one.PATCH(req(`/api/admin/lists/${first.key}`, "PATCH", { version: 1, archived: true }), p(first.key))).status).toBe(200);
    expect((await index.POST(req("/api/admin/lists", "POST", { template: "blank" }))).status).toBe(200);
    expect((await one.PATCH(req(`/api/admin/lists/${first.key}`, "PATCH", { version: 2, archived: false }), p(first.key))).status).toBe(409);
  });

  it("let only one of two lists made at the same moment past Free's 3", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    db.seed("tenants", "ten_A", { tenantName: "Loaf Lane", rootDomain: "loaflane.example.com", region: "us", status: "active", organisationId: "org_ten_A", orgPlan: "free", allowedOrigins: [], ownerId: "u_admin", createdAt: T0, updatedAt: T0 });
    db.seed("organisations", "org_ten_A", { name: "Loaf Lane", plan: "free", planSince: T0, brandIds: ["ten_A"], ownerIds: ["u_admin"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
    await makeList("blank");
    await makeList("blank");
    // Both read two in use before either saves.
    const [a, b] = await Promise.all([index.POST(req("/api/admin/lists", "POST", { template: "blank" })), index.POST(req("/api/admin/lists", "POST", { template: "blank" }))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const refused = (a.status === 409 ? a : b).clone();
    expect(await refused.json()).toMatchObject({ error: "lists_limit", message: FREE_NOTICE });
    const { readListsSetting } = await import("@/lib/lists/definitions");
    expect((await readListsSetting(admin as never, db)).items.filter((l) => !l.archivedAt)).toHaveLength(3);
  });

  it("find people to add by a part of their address, and in the list the same way", async () => {
    const list = await makeList();
    const id = deterministicContactId("ten_A", "founder-test@example.com");
    db.seed("contacts", id, { tenantId: "ten_A", contactKey: "founder-test@example.com", email: "founder-test@example.com", memberOf: ["all"], sortKey: `${T0}|${id}`, searchTokens: ["founder-test@example.com", "founder", "test", "example", "com"] });
    const found = async (q: string) => ((await (await find.GET(req(`/api/admin/lists/${list.key}/find?q=${encodeURIComponent(q)}`), p(list.key))).json()) as { candidates: Array<{ recordId: string }> }).candidates.map((c) => c.recordId);
    expect(await found("founder-test")).toEqual([id]);
    expect(await found("founder-test@exa")).toEqual([id]);
    expect(await found("founder-best")).toEqual([]);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [id] }), p(list.key));
    const table = (await (await entries.GET(req(`/api/admin/lists/${list.key}/entries?q=founder-test`), p(list.key))).json()) as { rows: Array<{ recordId: string }> };
    expect(table.rows.map((r) => r.recordId)).toEqual([id]);
  });

  it("show a person's place in an archived list on their page, marked archived", async () => {
    const list = await makeList();
    const sam = person(1);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key));
    expect((await one.PATCH(req(`/api/admin/lists/${list.key}`, "PATCH", { version: 1, archived: true }), p(list.key))).status).toBe(200);
    const body = (await (await personLists.GET(req(`/api/admin/audience/everyone/${sam}/lists`), { params: Promise.resolve({ personId: sam }) })).json()) as { entries: Array<{ list: { id: string }; archived: boolean }>; lists: Array<{ id: string }> };
    expect(body.entries).toEqual([expect.objectContaining({ list: expect.objectContaining({ id: list.key }), archived: true })]);
    // An archived list isn't one to join.
    expect(body.lists.map((l) => l.id)).not.toContain(list.key);
  });

  it("answer 429 past the rate limits", async () => {
    const list = await makeList();
    for (let i = 0; i < LIMITS.reads.burstLimit; i++) await board.GET(req(`/api/admin/lists/${list.key}/board`), p(list.key));
    expect((await board.GET(req(`/api/admin/lists/${list.key}/board`), p(list.key))).status).toBe(429);
    for (let i = 0; i < LIMITS.adds.burstLimit; i++) await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [person(i)] }), p(list.key));
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [person(99)] }), p(list.key))).status).toBe(429);
  });

  it("spend the brand's 2,000 entries an hour only on entries really added", async () => {
    const list = await makeList();
    const sam = person(1);
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key))).status).toBe(200);
    // More adds than the brand's units, from many admins (each under their own limit): someone already
    // in the list, or ids that aren't records of this brand, add nobody and spend nothing.
    for (let i = 0; i < LIMITS.addedBrand.hourlyLimit + 5; i++) {
      session.getAdminContext.mockResolvedValue({ ...admin, userId: `u_admin${i}` });
      const again = await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam, deterministicContactId("ten_A", `nobody${i}@example.com`)] }), p(list.key));
      expect(again.status, `add ${i}`).toBe(200);
      expect(await again.json()).toMatchObject({ added: 0, already: 1, missing: 1 });
    }
    // Room is still there for a real add.
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [person(2)] }), p(list.key))).status).toBe(200);
  });

  it("never show or change another brand's list or entries", async () => {
    const list = await makeList();
    const sam = person(1);
    await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key));
    session.getAdminContext.mockResolvedValue(theirAdmin);
    expect((await one.GET(req(`/api/admin/lists/${list.key}`), p(list.key))).status).toBe(404);
    expect((await board.GET(req(`/api/admin/lists/${list.key}/board`), p(list.key))).status).toBe(404);
    expect((await entries.GET(req(`/api/admin/lists/${list.key}/entries`), p(list.key))).status).toBe(404);
    expect((await entries.POST(req(`/api/admin/lists/${list.key}/entries`, "POST", { recordIds: [sam] }), p(list.key))).status).toBe(404);
    const e = deterministicListEntryId("ten_A", list.key, sam);
    expect((await entry.DELETE(req(`/api/admin/lists/${list.key}/entries/${e}`, "DELETE"), pe(list.key, e))).status).toBe(404);
    expect(((await (await index.GET(req("/api/admin/lists"))).json()) as { lists: unknown[] }).lists).toEqual([]);
    expect(((await (await personLists.GET(req(`/api/admin/audience/everyone/${sam}/lists`), { params: Promise.resolve({ personId: sam }) })).json()) as { entries: unknown[] }).entries).toEqual([]);
  });

  it("let New person put someone in a list at a stage, and refuse a list while lists are off", async () => {
    vi.stubEnv("AUDIENCE_ADD_PERSON_ENABLED", "true");
    const list = await makeList();
    const stage = list.stage.options[2]!.id;
    const r = await newPerson.POST(req("/api/admin/audience/everyone", "POST", { email: "dana@example.com", list: { listId: list.key, stage } }));
    expect(r.status).toBe(201);
    const body = (await r.json()) as { personId: string; list: string };
    expect(body.list).toBe("added");
    expect(await forTenant(admin as never, db).listEntries.getById(deterministicListEntryId("ten_A", list.key, body.personId))).toMatchObject({ stage, how: "new_person" });
    vi.stubEnv("LISTS_ENABLED", "false");
    expect((await newPerson.POST(req("/api/admin/audience/everyone", "POST", { email: "eli@example.com", list: { listId: list.key, stage } }))).status).toBe(400);
    expect((await newPerson.POST(req("/api/admin/audience/everyone", "POST", { email: "eli@example.com" }))).status).toBe(201);
  });

  it("check the plan's allowance only before making a list or bringing one back, here or in History", () => {
    const callers = sourceFiles("src")
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .filter((f) => /\broomForAList\s*\(|checkAllowance\([^)]*["']lists["']/.test(stripComments(readFileSync(join(process.cwd(), f), "utf8"))));
    expect(callers.sort()).toEqual(["src/lib/lists/adminApi.ts", "src/lib/lists/allowance.ts", "src/lib/settings/restore.ts", "src/lib/settings/restorePlan.ts"]);
    const api = stripComments(readFileSync(join(process.cwd(), "src/lib/lists/adminApi.ts"), "utf8"));
    const fns = api.split(/\nexport async function /).slice(1);
    const using = fns.filter((f) => /roomForAList\(/.test(f)).map((f) => f.slice(0, f.indexOf("(")));
    expect(using.sort()).toEqual(["changeListRequest", "createListRequest", "listIndexRequest"]);
  });
});
