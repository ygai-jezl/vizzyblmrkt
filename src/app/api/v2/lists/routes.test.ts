import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { addListEntries, moveListEntry } from "@/lib/tenant";
import { deterministicContactId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { createList } from "@/lib/lists/definitions";
import type { ListDefinition } from "@/lib/types/list";

// Lists over API v2 for a person's Work key (LISTS_API_ENABLED): read only, in the key's own brand,
// entries by id with only the values Vizzy may read, never a name or an address. Made up people only.
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => null), sessionSignedInAt: vi.fn(async () => null) }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }), getUser: async (uid: string) => ({ uid, disabled: false, customClaims: {} }) }) }));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const lists = await import("./route");
const mcp = await import("../../mcp/work/route");
const entries = await import("./[listId]/entries/route");
const history = await import("./[listId]/entries/[entryId]/history/route");

const HOST = "app.lumen.test";
const ON = {
  WORK_ENABLED: "true",
  WORK_KEYS_ENABLED: "true",
  AUDIENCE_PERSON_LINKS_ENABLED: "true",
  AUDIENCE_ONE_VIEW_ENABLED: "true",
  ONTOLOGY_PERSON_IDS_ENABLED: "true",
  AUDIENCE_FIELDS_ENABLED: "true",
  LISTS_ENABLED: "true",
  LISTS_API_ENABLED: "true",
};
let w: World;
let header: string;
let list: ListDefinition;
const priya = deterministicContactId(LUMEN_US, "priya@example.com");
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (path: string, h = header) => new Request(`https://${HOST}/api/v2/lists${path}`, { headers: { host: HOST, authorization: h } });
const params = <T>(p: T) => ({ params: Promise.resolve(p) });

beforeEach(async () => {
  __resetWorkKeyCaches();
  __resetRateLimitState();
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
  vi.spyOn(console, "info").mockImplementation(() => {});
  w = makeWorld(new Date().toISOString());
  w.deps.regionDb = (r) => (r === "us" ? w.control : w.dbOf(r));
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  const admin = { ...PEOPLE.nina, source: "idtoken" as const };
  const made = await createList(admin, { template: "beta_testers", currency: "USD", nowIso: "2026-11-20T09:00:00.000Z" }, w.control);
  if (!made.ok) throw new Error(made.error);
  list = made.list;
  w.control.seed("contacts", priya, { tenantId: LUMEN_US, contactKey: "priya@example.com", email: "priya@example.com", firstName: "Priya", memberOf: ["all"] });
  const device = list.fields.find((f) => f.label === "Device")!;
  const feedback = list.fields.find((f) => f.label === "Feedback")!;
  await addListEntries(admin, { listId: list.key, recordIds: [priya], values: { [device.key]: device.options![0]!.id, [feedback.key]: "Priya wants a CSV export" }, by: { type: "member", id: NINA }, how: "hand", nowIso: "2026-11-20T09:00:00.000Z" }, { db: w.control });
  header = (await storedKey(w.control, NINA, LUMEN_US, { app: "script", access: "read" })).header;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("lists over API v2", () => {
  it("reads the key's brand's lists with stage counts", async () => {
    const r = await lists.GET(get(""));
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body.lists).toHaveLength(1);
    expect(body.lists[0]).toMatchObject({ listId: list.key, name: "Beta testers", holds: "people", entries: 1 });
    expect(body.lists[0].stages[0]).toMatchObject({ name: "Invited", role: "Not started", entries: 1 });
  });

  it("reads entries by id with only the values Vizzy may read, never a name or an address", async () => {
    const r = await entries.GET(get(`/${list.key}/entries`), params({ listId: list.key }));
    expect(r.status).toBe(200);
    const body = await json(r);
    const device = list.fields.find((f) => f.label === "Device")!;
    expect(body.entries).toEqual([
      { entryId: deterministicListEntryId(LUMEN_US, list.key, priya), record: { type: "person", id: priya }, stage: list.stage.options[0]!.id, stageAt: "2026-11-20T09:00:00.000Z", addedAt: "2026-11-20T09:00:00.000Z", values: { [device.key]: device.options![0]!.id } },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/Priya|priya@example\.com|CSV/);
  });

  it("reads an entry's stage moves", async () => {
    const entryId = deterministicListEntryId(LUMEN_US, list.key, priya);
    await moveListEntry({ ...PEOPLE.nina, source: "idtoken" }, { listId: list.key, entryId, to: list.stage.options[1]!.id, expect: list.stage.options[0]!.id, by: { type: "member", id: NINA } }, { db: w.control });
    const r = await history.GET(get(`/${list.key}/entries/${entryId}/history`), params({ listId: list.key, entryId }));
    const body = await json(r);
    expect(body.moves.map((m: { what: string }) => m.what)).toEqual(["moved", "added"]);
    expect(body.moves[0]).toMatchObject({ from: { name: "Invited" }, to: { name: "Accepted" }, by: "member" });
  });

  it("reads nothing of another brand's lists with a key from another brand", async () => {
    const theirs = (await storedKey(w.control, PEOPLE.priya.userId!, PEOPLE.priya.tenantId, { app: "script", access: "read" })).header;
    const r = await lists.GET(get("", theirs));
    expect(r.status).toBe(200);
    expect((await json(r)).lists).toEqual([]);
    expect((await entries.GET(get(`/${list.key}/entries`, theirs), params({ listId: list.key }))).status).toBe(404);
  });

  it("are the same three reads as MCP tools on the key's server, listed only while the switch is on", async () => {
    const post = (body: unknown) => new Request(`https://${HOST}/api/mcp/work`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
    const names = async () => ((await json(await mcp.POST(post({ jsonrpc: "2.0", id: 2, method: "tools/list" })))).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(await names()).toEqual(expect.arrayContaining(["list_lists", "list_entries", "entry_history"]));
    const called = await json(await mcp.POST(post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_lists", arguments: {} } })));
    expect(JSON.stringify(called.result)).toContain("Beta testers");
    vi.stubEnv("LISTS_API_ENABLED", "false");
    expect(await names()).not.toContain("list_lists");
  });

  it("answers 404 while LISTS_API_ENABLED is off, and 401 without a key", async () => {
    expect((await lists.GET(get("", "Bearer nope"))).status).toBe(401);
    vi.stubEnv("LISTS_API_ENABLED", "false");
    expect((await lists.GET(get(""))).status).toBe(404);
    expect((await entries.GET(get(`/${list.key}/entries`), params({ listId: list.key }))).status).toBe(404);
  });
});
