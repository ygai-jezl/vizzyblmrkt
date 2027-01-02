import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { driveTransport, seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Pick a Google Sheet (isPickSheetEnabled): the switches, the same origin, a session, an admin, their
// own Google account; the brand is the session's, never the body's. Google is never called: a stub
// transport answers Drive. Every firm, file and account is made up.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const limiter = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant/rateLimit", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/rateLimit")>()), ...limiter }));
const drive = vi.hoisted(() => ({ transport: vi.fn() }));
vi.mock("@/lib/connectors/safeFetch", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/safeFetch")>();
  return { ...real, connectorFetch: (call: Parameters<typeof real.connectorFetch>[0], deps: Parameters<typeof real.connectorFetch>[1] = {}) => real.connectorFetch(call, { ...deps, transport: drive.transport as never, limit: async () => false, log: () => {} }) };
});

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u_admin", role: "admin" } as const;
const SWITCHES = [
  "AUDIENCE_PERSON_LINKS_ENABLED",
  "AUDIENCE_ONE_VIEW_ENABLED",
  "ONTOLOGY_PERSON_IDS_ENABLED",
  "AUDIENCE_ADD_PERSON_ENABLED",
  "AUDIENCE_FIELDS_ENABLED",
  "NEXT_PUBLIC_NAV_V2_ENABLED",
  "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED",
  "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED",
  "RAISE_PASTE_ENABLED",
  "PASTE_KEEP_ALL_ENABLED",
  "RAISE_PIPELINE_ENABLED",
  "RAISE_BRIEF_ENABLED",
];
const FILE = "1MadeUpInvestorSheet00";
const MINE = "dcn_aaaaaaaaaaaaaaaaaaaa";
const SHEET = ["Firm,Website,Sector", ...Array.from({ length: 52 }, (_, i) => `Firm ${i + 1},firm${i + 1}.example,Home`)].join("\n");
const asked = { connectionId: MINE, fileId: FILE, after: 0, source: "Investors to ask", investors: true };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost/api/admin/audience/paste/sheet", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const answered = async (body: unknown, headers?: Record<string, string>) => {
  const res = await post(body, headers);
  return [res.status, ((await res.json()) as { error?: string }).error];
};

let db: FakeFirestore;
beforeEach(async () => {
  vi.clearAllMocks();
  stubDriveEnv();
  db = new FakeFirestore();
  store.db = db;
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  session.getAdminContext.mockResolvedValue(admin);
  limiter.isRateLimited.mockResolvedValue(false);
  drive.transport.mockImplementation(driveTransport({}, { [FILE]: SHEET }));
  await seedDriveConnection(admin, db, { id: MINE, ownerUid: "u_admin", now: new Date() });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("a test reached the network"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Nothing asked of Drive, and nothing saved. */
const untouched = () => {
  expect(drive.transport).not.toHaveBeenCalled();
  expect(db.dump("agent_actions")).toHaveLength(0);
};

describe("POST /api/admin/audience/paste/sheet", () => {
  it.each(["RAISE_BRIEF_ENABLED", "CONNECTOR_GOOGLE_DRIVE_ENABLED", "CONNECTORS_ENABLED", "RAISE_PASTE_ENABLED"])("isn't there with %s off", async (s) => {
    vi.stubEnv(s, "false");
    expect(await answered(asked)).toEqual([404, "not_found"]);
    untouched();
  });

  it("blocks another origin, a signed out visitor and a member", async () => {
    expect((await post(asked, { origin: "https://evil.example.com" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect(await answered(asked)).toEqual([401, "unauthorized"]);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect(await answered(asked)).toEqual([403, "forbidden"]);
    untouched();
  });

  it("takes a connection, a file and a row to read on from, and nothing else", async () => {
    const wrong: unknown[] = [
      "{not json",
      null,
      { ...asked, tenantId: "ten_B" },
      { ...asked, text: "Email" },
      { ...asked, connectionId: "dcn_1" },
      { ...asked, fileId: "../about" },
      { ...asked, fileId: undefined },
      { ...asked, after: -1 },
      { ...asked, after: 1.5 },
      { ...asked, after: "50" },
      { ...asked, source: undefined },
    ];
    for (const body of wrong) expect(await answered(body)).toEqual([400, "invalid_input"]);
    expect(await answered({ ...asked, source: " " })).toEqual([400, "source_needed"]);
    untouched();
  });

  it("counts against the same limit as a pasted list", async () => {
    limiter.isRateLimited.mockResolvedValue(true);
    expect(await answered(asked)).toEqual([429, "rate_limited"]);
    expect(limiter.isRateLimited).toHaveBeenCalledWith("user:ten_A:u_admin", { prefix: "paste_read", burstLimit: 10, hourlyLimit: 60 });
    untouched();
  });

  it("reads 50 rows into one card for the session's brand, and says how many are left", async () => {
    const res = await post(asked);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ batch: { source: "Investors to ask", counts: { read: 50, companies: 50 } }, skipped: [], warning: null, part: { first: 2, last: 51, left: 2 } });
    expect(db.dump("agent_actions")).toMatchObject([{ tenantId: "ten_A", agent: "paste", proposal: { investors: [] } }]);
    expect(db.dump("companies")).toHaveLength(0);
    const rest = await (await post({ ...asked, after: 51 })).json();
    expect(rest).toMatchObject({ batch: { counts: { read: 2 } }, part: { first: 52, last: 53, left: 0 } });
    expect(await answered({ ...asked, after: 53 })).toEqual([409, "sheet_end"]);
  });

  it("says which rows it read when none of them can be added, so the next ones still can", async () => {
    drive.transport.mockImplementation(driveTransport({}, { [FILE]: ["Firm,Website", ...Array.from({ length: 50 }, (_, i) => `Firm ${i},`), "Oak Lane,oaklane.example"].join("\n") }));
    const res = await post(asked);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ batch: null, error: "nothing_to_add", part: { first: 2, last: 51, left: 1 } });
    expect(db.dump("agent_actions")).toHaveLength(0);
  });

  it("reads only through the asking admin's own Google account", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, userId: "u_second" });
    expect(await answered(asked)).toEqual([403, "not_signer"]);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_B" });
    expect(await answered(asked)).toEqual([403, "not_signer"]);
    untouched();
  });

  it("logs a code when it fails, and never the sheet, its rows or who asked", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    drive.transport.mockImplementation(driveTransport({}, { [FILE]: "Firm,Website\nHarbour Row,harbourrow.example" }));
    store.db = { collection: () => { throw new TypeError("Harbour Row harbourrow.example"); } };
    expect(await answered(asked)).toEqual([500, "failed"]);
    expect(log.mock.calls).toEqual([["[paste] sheet read failed tenant=ten_A code=TypeError"]]);
    log.mockRestore();
  });
});
