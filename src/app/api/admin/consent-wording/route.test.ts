import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Settings › Sending › What people agree to (CONSENT_WORDING_ENABLED): the switch, then a session;
// members read, admins change one statement at a time; each change is a version in the settings log.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { GET, PUT } = await import("./route");
const { forTenant } = await import("@/lib/tenant");
const { listSettingsVersions } = await import("@/lib/settings/history");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const member = { ...admin, userId: "usr_member", role: "member" } as const;
const other = { ...admin, tenantId: "ten_B" } as const;
const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_WORDING_ENABLED"];

const get = (query = "", headers: Record<string, string> = {}) => GET(new Request(`http://localhost/api/admin/consent-wording${query}`, { headers }));
const put = (body: unknown, headers: Record<string, string> = {}) =>
  PUT(new Request("http://localhost/api/admin/consent-wording", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  const brand = (name: string) => ({ tenantName: name, rootDomain: "brand.example", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
  db.seed("tenants", "ten_A", { ...brand("Loaf Lane"), emailSenderConfig: { privacyPolicyUrl: "https://loaflane.example/privacy", domains: [] } });
  db.seed("tenants", "ten_B", brand("Other Brand"));
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/consent-wording", () => {
  it("answers 503 with the switch off (and with the record off), before reading the session", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "false");
    expect((await get()).status).toBe(503);
    expect((await put({ key: "signup", baseRev: 0, text: "Hi" })).status).toBe(503);
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    expect((await get()).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(db.dump("settings_versions")).toEqual([]);
  });

  it("answers 401 signed out, 403 to a member who changes, and lets a member read", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await put({ key: "signup", baseRev: 0, text: "Hi" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const read = await get();
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ canEdit: false, rev: 0 });
    expect((await put({ key: "signup", baseRev: 0, text: "Hi" })).status).toBe(403);
    expect(db.dump("settings_versions")).toEqual([]);
  });

  it("refuses another site, and a bad body with 400", async () => {
    expect((await put({ key: "signup", baseRev: 0, text: "Hi" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    for (const bad of [null, { key: "signup", baseRev: 0 }, { key: "signup", baseRev: 0, text: "" }, { key: "nope", baseRev: 0, text: "Hi" }, { key: "signup", baseRev: 0, on: true }]) {
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(db.dump("settings_versions")).toEqual([]);
  });

  it("reads YouGrow's words with their versions, the box off, the hand list and the privacy policy", async () => {
    const body = await (await get()).json();
    expect(body).toMatchObject({
      rev: 0,
      canEdit: true,
      privacyUrl: "https://loaflane.example/privacy",
      privacyOwn: true,
      hand: ["Told me in person", "Signed a form", "Replied by email", "Other"],
    });
    expect(body.rows).toEqual([
      expect.objectContaining({ key: "signup", label: "Idea sign-up", version: "d1.signup", by: "default", since: null }),
      expect.objectContaining({ key: "newsletter", label: "Newsletter sign-up", version: "d1.newsletter", by: "default" }),
      expect.objectContaining({ key: "offers", label: "Offers tick box", version: "d1.offers", by: "default", on: false }),
    ]);
  });

  it("says when forms link to the deployment's default privacy policy because the brand has none of its own", async () => {
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "https://yougrow.example/privacy");
    session.getAdminContext.mockResolvedValue(other);
    expect(await (await get()).json()).toMatchObject({ privacyUrl: "https://yougrow.example/privacy", privacyOwn: false });
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
    expect(await (await get()).json()).toMatchObject({ privacyUrl: null, privacyOwn: false });
  });

  it("makes a version on each change, refuses a stale one with 409, and makes none for no change", async () => {
    const first = await put({ key: "newsletter", baseRev: 0, text: "The Friday bake list, every week. Unsubscribe any time." });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ rev: 1, saved: true, rows: [expect.anything(), expect.objectContaining({ key: "newsletter", version: "1", by: "brand" }), expect.anything()] });
    expect((await put({ key: "offers", baseRev: 1, on: true })).status).toBe(200);
    expect((await put({ key: "newsletter", baseRev: 1, text: "Stale." })).status).toBe(409);
    const same = await put({ key: "offers", baseRev: 2, on: true });
    expect(same.status).toBe(200);
    expect(await same.json()).toMatchObject({ rev: 2, saved: false });
    const { versions } = await listSettingsVersions(admin, "consent:wording", {}, db as never);
    expect(versions.map((v) => [v.rev, v.by])).toEqual([
      [2, { type: "member", id: "usr_admin" }],
      [1, { type: "member", id: "usr_admin" }],
    ]);
    // Back to YouGrow's words: a new version, and the old words stay in the one before it.
    expect(await (await put({ key: "newsletter", baseRev: 2, reset: true })).json()).toMatchObject({ rev: 3, rows: [expect.anything(), expect.objectContaining({ version: "d1.newsletter" }), expect.anything()] });
  });

  it("reads and sets an idea's own words, and never another brand's idea", async () => {
    await forTenant(admin, db as never).campaigns.create("agency-audits", { waitlistName: "Join", productName: "Agency audits", createdAt: "2026-12-01T00:00:00.000Z" } as never);
    await forTenant(other, db as never).campaigns.create("their-idea", { waitlistName: "Theirs", createdAt: "2026-12-01T00:00:00.000Z" } as never);
    expect(await (await get("?idea=agency-audits")).json()).toMatchObject({
      idea: { key: "idea:agency-audits", name: "Agency audits", kind: "signup", by: "default", words: "Get early access and updates about Agency audits from Loaf Lane by email. Unsubscribe any time." },
    });
    expect((await get("?idea=their-idea")).status).toBe(404);
    expect((await get("?idea=bad%20id")).status).toBe(404);
    expect((await put({ key: "idea:their-idea", baseRev: 0, text: "Mine now." })).status).toBe(404);
    const own = await put({ key: "idea:agency-audits", baseRev: 0, text: "Audits for {idea}, from {brand}." });
    expect(await own.json()).toMatchObject({ idea: { by: "idea", version: "1", words: "Audits for Agency audits, from Loaf Lane." } });
    // The other brand's setting is untouched.
    session.getAdminContext.mockResolvedValue(other);
    expect(await (await get()).json()).toMatchObject({ rev: 0 });
  });

  it("has no route of Vizzy's that changes the words", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p);
      }
    };
    walk(join(process.cwd(), "src", "app", "api", "agent"));
    for (const f of files) expect(/saveWording|wordingAdmin/.test(readFileSync(f, "utf8")), f).toBe(false);
  });
});
