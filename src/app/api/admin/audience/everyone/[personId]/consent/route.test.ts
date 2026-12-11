import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The consent record's routes on a person (CONSENT_RECORD_ENABLED): an admin records that anyone
// agreed, or withdraws all of the brand's marketing email; members read. Vizzy can do neither.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
// Team names come from Firebase Auth: nobody is known here, so names read as Former team member.
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }) }) }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const route = await import("./route");
const withdrawRoute = await import("./withdraw/route");
const personRoute = await import("../route");
const timelineRoute = await import("../timeline/route");
const { deterministicContactId } = await import("@/lib/crm/identifiers");
const { readRecord } = await import("@/lib/ontology/consent");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u_admin", role: "admin" } as const;
const member = { ...admin, userId: "u_member", role: "member" };
const ADA = deterministicContactId("ten_A", "ada@example.com");
const SAM = deterministicContactId("ten_A", "sam@example.com");
const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];

const agree = (personId: string, body: unknown, headers: Record<string, string> = {}) =>
  route.PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ personId }),
  });
const withdraw = (personId: string, body: unknown, headers: Record<string, string> = {}) =>
  withdrawRoute.POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ personId }),
  });

const proof = (personId: string, key: string, headers: Record<string, string> = {}) =>
  route.GET(new Request(`http://localhost/x?key=${encodeURIComponent(key)}`, { headers }), { params: Promise.resolve({ personId }) });
const whole = (personId: string) => personRoute.GET(new Request("http://localhost/x"), { params: Promise.resolve({ personId }) });
const timeline = (personId: string) => timelineRoute.GET(new Request("http://localhost/x"), { params: Promise.resolve({ personId }) });

const HAND = { addedBy: { kind: "member", id: "u_admin", at: "2026-09-03T10:00:00.000Z", via: "form" } };

let db: FakeFirestore;
const consentRows = () => db.dump("ontology_events").filter((e) => e.kind === "consent.recorded");
const recordOf = (id: string) => readRecord((db.raw("contacts", id) as { consents?: unknown } | undefined)?.consents);

function seedPerson(id: string, extra: Record<string, unknown> = {}) {
  db.seed("contacts", id, {
    tenantId: "ten_A",
    contactKey: id === ADA ? "ada@example.com" : "sam@example.com",
    email: id === ADA ? "ada@example.com" : "sam@example.com",
    status: "active",
    consentStatus: "verified_active",
    campaigns: [{ campaignId: "camp1", signupId: "sig_1", status: "verified_active", joinedAt: "2026-09-03T10:00:00.000Z", joinedVia: "form" }],
    reach: "yes",
    memberOf: ["all"],
    firstSeenAt: "2026-09-03T10:00:00.000Z",
    updatedAt: "2026-09-03T10:00:00.000Z",
    createdAt: "2026-09-03T10:00:00.000Z",
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET the Proof with what people agree to (CONSENT_WORDING_ENABLED, F3)", () => {
  const proofOf = async (key: string) => ((await (await proof(ADA, key)).json()) as { proof: Record<string, unknown> }).proof;

  it("shows the exact words of the version they saw, the box's for all of the brand, and what their own form sent", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
    seedPerson(ADA);
    db.seed("tenants", "ten_A", { tenantName: "Loaf Lane", rootDomain: "brand.example", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "u_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
    // The headline is a call to action; the forms name the product, as the Proof must.
    db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Join the list", productName: "Friday bake list", createdAt: "2026-09-01T00:00:00.000Z" });
    db.seed("signups", "sig_1", { tenantId: "ten_A", campaignId: "camp1", email: "ada@example.com", status: "verified_active", createdAt: "2026-11-02T10:00:00.000Z" });
    const { saveWording } = await import("@/lib/consent/wordingStore");
    const { consentOnSignup } = await import("@/lib/consent/record");
    await saveWording(admin, { key: "signup", baseRev: 0, text: "The {idea} from {brand}, every Friday. Unsubscribe any time." }, { type: "member", id: "u_admin" }, { db: db as never, nowIso: "2026-10-28T09:00:00.000Z" });
    await saveWording(admin, { key: "offers", baseRev: 1, on: true }, { type: "member", id: "u_admin" }, { db: db as never, nowIso: "2026-10-28T09:05:00.000Z" });
    await saveWording(admin, { key: "offers", baseRev: 2, text: "Also send me offers on {idea} and more from {brand}" }, { type: "member", id: "u_admin" }, { db: db as never, nowIso: "2026-10-28T09:10:00.000Z" });
    const signup = { id: "sig_1", campaignId: "camp1", email: "ada@example.com", phone: null, consentFormVersion: null };
    await consentOnSignup(admin, signup, "site_confirm", { db: db as never, nowIso: "2026-11-02T10:14:00.000Z", words: { textVersion: "1", offersVersion: "3" } });
    // The words changed since: their proof keeps version 1's.
    await saveWording(admin, { key: "signup", baseRev: 3, text: "Something else now." }, { type: "member", id: "u_admin" }, { db: db as never, nowIso: "2026-11-20T09:00:00.000Z" });
    expect(await proofOf("marketing_email|idea:camp1")).toMatchObject({
      words: { version: "1", text: "The Friday bake list from Loaf Lane, every Friday. Unsubscribe any time.", since: "2026-10-28T09:00:00.000Z" },
      ownForm: { version: null, text: null },
    });
    // The box's grant: filled with the sign-up's idea, and its Where names the form that had the box.
    expect(await proofOf("marketing_email|brand")).toMatchObject({
      words: { version: "3", text: "Also send me offers on Friday bake list and more from Loaf Lane" },
      where: "The Confirm page for Friday bake list (the offers box)",
    });
    // The event keeps the version only, never the words.
    expect(JSON.stringify(consentRows())).not.toContain("every Friday");
  });

  it("is the Proof as before with the switch off", async () => {
    seedPerson(ADA);
    const { consentOnSignup } = await import("@/lib/consent/record");
    await consentOnSignup(admin, { id: "sig_1", campaignId: "camp1", email: "ada@example.com", phone: null, consentTextVersion: "1" }, "sign_up_form", { db: db as never });
    const p = await proofOf("marketing_email|idea:camp1");
    expect(p.words).toBeNull();
    expect(p).not.toHaveProperty("ownForm");
    expect(p).not.toHaveProperty("wordsMissing");
  });
});

describe("PATCH Record that they agreed, for anyone", () => {
  it("needs the same origin, the switch, a session and an admin, in that order, then good input", async () => {
    seedPerson(ADA);
    expect((await agree(ADA, { how: "in_person" }, { origin: "https://evil.example.com" })).status).toBe(403);
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    vi.stubEnv("AUDIENCE_ADD_PERSON_ENABLED", "false");
    // Off, the route is today's New person route: off too, so it doesn't exist.
    expect((await agree(ADA, { how: "in_person" })).status).toBe(404);
    vi.stubEnv("CONSENT_RECORD_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await agree(ADA, { how: "in_person" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await agree(ADA, { how: "in_person" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await agree(ADA, { how: "nodded" })).status).toBe(400);
    expect((await agree(ADA, { how: "other" })).status).toBe(400);
    expect((await agree("ct_..%2F", { how: "in_person" })).status).toBe(404);
    expect(consentRows()).toEqual([]);
  });

  it("records it for someone who wasn't added by hand, at the brand level, with how", async () => {
    seedPerson(ADA);
    const res = await agree(ADA, { how: "signed_form", note: "At the stand" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ recorded: true, consent: { purpose: "marketing_email", scope: "brand", how: "signed_form", source: "hand", recordedBy: "u_admin" } });
    expect(consentRows()).toEqual([expect.objectContaining({ actor: { type: "member", id: "u_admin" }, properties: expect.objectContaining({ scope: "brand", source: "hand", note: "At the stand" }) })]);
    // Recorded already: nothing written.
    const again = await agree(ADA, { how: "in_person" });
    expect(await again.json()).toMatchObject({ recorded: false });
    expect(consentRows()).toHaveLength(1);
    // B's own entry is only for people added by hand.
    expect((db.raw("contacts", ADA) as { consent?: unknown }).consent).toBeUndefined();
  });

  it("keeps B's entry and reach in step for someone added by hand", async () => {
    seedPerson(SAM, { campaigns: [], reach: "no", addedBy: { kind: "member", id: "u_admin", at: "2026-09-03T10:00:00.000Z", via: "form" } });
    await agree(SAM, { how: "email_reply" });
    expect(db.raw("contacts", SAM)).toMatchObject({ reach: "yes", consent: { marketing_email: { state: "granted", how: "email_reply" } } });
  });

  it("answers 404 for nobody here and for another brand's person, writing nothing", async () => {
    seedPerson(ADA);
    expect((await agree(SAM, { how: "in_person" })).status).toBe(404);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_B" });
    expect((await agree(ADA, { how: "in_person" })).status).toBe(404);
    expect(consentRows()).toEqual([]);
  });
});

describe("PATCH Record that they agreed, over a stop the person made (F2)", () => {
  it("asks the admin to confirm over their own unsubscribe from everything, and records once confirmed", async () => {
    seedPerson(ADA);
    const { recordConsent } = await import("@/lib/tenant");
    const at = new Date(Date.now() - 60_000).toISOString();
    await recordConsent({ tenantId: "ten_A", region: "us", source: "system" }, { personId: ADA, stop: "brand", how: "unsubscribed", source: "one_click", at });
    const refused = await agree(ADA, { how: "email_reply" });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "person_stopped", stop: { kind: "unsubscribed", at } });
    expect(consentRows()).toHaveLength(1);
    // The card shows it before anyone presses anything.
    const page = (await (await whole(ADA)).json()) as { person: { consent?: { personStop?: unknown } } };
    expect(page.person.consent?.personStop).toEqual({ kind: "unsubscribed", at });
    const ok = await agree(ADA, { how: "email_reply", overrideStop: true });
    expect(ok.status).toBe(200);
    expect(consentRows()).toHaveLength(2);
    // Their stop is lifted for all of the brand's marketing now: no more asking.
    expect(((await (await whole(ADA)).json()) as { person: { consent?: { personStop?: unknown } } }).person.consent?.personStop).toBeNull();
  });

  it("asks over an unsubscribe row the record never had, and over a spam report", async () => {
    seedPerson(ADA);
    const { suppressionDocId } = await import("@/lib/email/suppression");
    db.seed("email_suppressions", suppressionDocId("ten_A", "ada@example.com"), { tenantId: "ten_A", email: "ada@example.com", reason: "spam", createdAt: "2026-10-01T00:00:00.000Z" });
    const refused = await agree(ADA, { how: "in_person" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { stop: { kind: string } }).stop.kind).toBe("spam");
    // Someone with no stop of their own is recorded at once, as before.
    seedPerson(SAM);
    expect((await agree(SAM, { how: "in_person" })).status).toBe(200);
  });
});

describe("POST Withdraw, where piece B offered it (people added by hand)", () => {

  it("refuses anyone not added by hand, and anyone with nothing recorded, as B did: no send reads the record yet", async () => {
    seedPerson(ADA);
    const elsewhere = await withdraw(ADA, {});
    expect(elsewhere.status).toBe(409);
    expect(await elsewhere.json()).toEqual({ error: "consent_elsewhere" });
    seedPerson(SAM, { ...HAND, campaigns: [] });
    const none = await withdraw(SAM, {});
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "nothing_to_withdraw" });
    expect(consentRows()).toEqual([]);
  });

  it("withdraws what the team recorded, as B did, and keeps the stop on the record as history", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-21T09:00:00.000Z"));
    seedPerson(SAM, { ...HAND, reach: "no" });
    await agree(SAM, { how: "in_person" });
    expect(db.raw("contacts", SAM)).toMatchObject({ reach: "yes", consent: { marketing_email: { state: "granted" } } });
    vi.setSystemTime(Date.parse("2026-11-21T10:00:00.000Z"));
    const res = await withdraw(SAM, { note: "Asked us to stop" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ withdrawn: true, consent: { stop: "marketing", note: "Asked us to stop", recordedBy: "u_admin" } });
    // B's entry and reach, exactly as B's Withdraw leaves them: a launch they joined still stands.
    expect(db.raw("contacts", SAM)).toMatchObject({ reach: "yes", consent: { marketing_email: { state: "withdrawn", note: "Asked us to stop" } } });
    expect(recordOf(SAM).stops).toEqual([expect.objectContaining({ stop: "marketing", source: "hand" })]);
    // Withdrawn already: nothing written.
    expect(await (await withdraw(SAM, {})).json()).toMatchObject({ withdrawn: false });
    expect(consentRows()).toHaveLength(2);
  });

  it("needs an admin, and never touches another brand's person", async () => {
    seedPerson(SAM, HAND);
    session.getAdminContext.mockResolvedValue(member);
    expect((await withdraw(SAM, {})).status).toBe(403);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_B" });
    expect((await withdraw(SAM, {})).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await withdraw(SAM, { note: 42 })).status).toBe(400);
    expect(consentRows()).toEqual([]);
  });
});

describe("POST Withdraw with F2's check on (decision 5): for anyone, stopping all marketing email", () => {
  beforeEach(() => vi.stubEnv("CONSENT_CHECK_ENABLED", "true"));

  it("withdraws for someone who wasn't added by hand: a stop on marketing, kept once, with what it stops on the Proof", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-21T09:00:00.000Z"));
    seedPerson(ADA);
    await agree(ADA, { how: "in_person" });
    const before = ((await (await proof(ADA, "marketing_email|brand")).json()) as { proof: Record<string, unknown> }).proof;
    expect(before).toMatchObject({ withdraw: true, withdrawStops: true });
    vi.setSystemTime(Date.parse("2026-11-21T10:00:00.000Z"));
    const res = await withdraw(ADA, { note: "Asked us to stop" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ withdrawn: true, consent: { stop: "marketing", recordedBy: "u_admin" } });
    expect(recordOf(ADA).stops).toEqual([expect.objectContaining({ stop: "marketing", source: "hand" })]);
    // B's entry is only for people added by hand.
    expect((db.raw("contacts", ADA) as { consent?: unknown }).consent).toBeUndefined();
    // Withdrawn already: nothing written, and the Proof no longer offers it.
    expect(await (await withdraw(ADA, {})).json()).toMatchObject({ withdrawn: false });
    expect(consentRows()).toHaveLength(2);
    expect(((await (await proof(ADA, "marketing_email|brand")).json()) as { proof: Record<string, unknown> }).proof).toMatchObject({ withdraw: false });
    // The page's header says why they can't be emailed, from the record.
    const page = (await (await whole(ADA)).json()) as { person: { canEmail?: unknown; consent?: { live?: boolean } } };
    expect(page.person.canEmail).toEqual({ ok: false, why: "withdrew", some: false });
    expect(page.person.consent?.live).toBe(true);
  });

  it("still needs an admin, and Vizzy's canvas token is no session", async () => {
    seedPerson(ADA);
    session.getAdminContext.mockResolvedValue(member);
    expect((await withdraw(ADA, {})).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    const token = { "x-canvas-context": "a-real-looking.token" };
    expect((await withdraw(ADA, {}, token)).status).toBe(401);
    expect((await agree(ADA, { how: "in_person" }, token)).status).toBe(401);
    expect(consentRows()).toEqual([]);
  });
});

describe("GET a row's Proof, and the page's card and timeline", () => {
  it("lets anyone on the team read who, when, how, where and the history", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    seedPerson(SAM, HAND);
    seedPerson(ADA);
    vi.setSystemTime(Date.parse("2026-11-21T10:00:00.000Z"));
    await agree(SAM, { how: "email_reply" });
    await agree(ADA, { how: "email_reply" });
    const proofOf = async (id: string) => ((await (await proof(id, "marketing_email|brand")).json()) as { proof: Record<string, unknown> & { history: Array<{ text: string }> } }).proof;
    // Withdraw is offered where B offered it: someone added by hand whose agreement stands.
    expect(await proofOf(SAM)).toMatchObject({ withdraw: true, elsewhere: true });
    expect(await proofOf(ADA)).toMatchObject({ withdraw: false });
    vi.setSystemTime(Date.parse("2026-11-22T10:00:00.000Z"));
    await withdraw(SAM, { note: "Asked us to stop" });
    session.getAdminContext.mockResolvedValue(member);
    const res = await proof(SAM, "marketing_email|brand");
    expect(res.status).toBe(200);
    const { proof: p } = (await res.json()) as { proof: Record<string, unknown> & { history: Array<{ text: string }> } };
    expect(p).toMatchObject({ title: "Marketing email · All of your brand", state: "Withdrawn", who: "sam@example.com", how: "Withdrawn by your team", note: "Asked us to stop", withdraw: false });
    expect(p.history.map((h) => h.text)).toEqual(["Withdrawn from all marketing email, recorded by your team", "Agreed, recorded by your team"]);
  });

  it("puts the record's card on the person, and every change on their timeline", async () => {
    vi.stubEnv("AUDIENCE_TIMELINE_ENABLED", "true");
    seedPerson(ADA);
    await agree(ADA, { how: "in_person" });
    // Each row says what was recorded for that place: nothing yet for the launch they joined.
    const body = (await (await whole(ADA)).json()) as { person: { consent?: { rows: Array<{ place: string; state: string }> } } };
    expect(body.person.consent?.rows.map((r) => `${r.place}: ${r.state}`)).toEqual(["A launch: Not yet", "All of your brand: Agreed", "Everywhere: Always"]);
    const { recordConsent } = await import("@/lib/tenant");
    await recordConsent({ tenantId: "ten_A", region: "us", source: "system" }, { personId: ADA, stop: "brand", how: "unsubscribed", source: "one_click", at: new Date(Date.now() + 60_000).toISOString() });
    const t = (await (await timeline(ADA)).json()) as { entries: Array<{ kind: string; text: string; detail: string | null }> };
    expect(t.entries.filter((e) => e.kind === "consent").map((e) => [e.text, e.detail])).toEqual([
      ["Unsubscribed from everything", "One click in their inbox"],
      ["Agreed to all your marketing email", "Told me in person. Recorded by Former team member"],
    ]);
    // Off: the page is as before, with no card from the record.
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    expect(((await (await whole(ADA)).json()) as { person: Record<string, unknown> }).person).not.toHaveProperty("consent");
  });

  it("answers 405 while the switch is off, as before, and 404 for another brand's person or a key that isn't a place", async () => {
    seedPerson(ADA);
    await agree(ADA, { how: "in_person" });
    expect((await proof(ADA, "marketing_email|brand", { origin: "https://evil.example.com" })).status).toBe(403);
    // Off, the route has no GET, as before: 405, whatever the origin.
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    expect((await proof(ADA, "marketing_email|brand")).status).toBe(405);
    expect((await proof(ADA, "marketing_email|brand", { origin: "https://evil.example.com" })).status).toBe(405);
    vi.stubEnv("CONSENT_RECORD_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await proof(ADA, "marketing_email|brand")).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_B" });
    expect((await proof(ADA, "marketing_email|brand")).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await proof(ADA, "transactional|brand")).status).toBe(404);
    expect((await proof(ADA, "nonsense")).status).toBe(404);
  });
});

describe("Vizzy and the consent record", () => {
  it("can't record or withdraw: its canvas token is no session", async () => {
    seedPerson(ADA);
    session.getAdminContext.mockResolvedValue(null);
    const token = { "x-canvas-context": "a-real-looking.token" };
    expect((await agree(ADA, { how: "in_person" }, token)).status).toBe(401);
    expect((await withdraw(ADA, {}, token)).status).toBe(401);
    expect(consentRows()).toEqual([]);
  });

  it("has no route of its own that writes consent", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p);
      }
    };
    walk(join(process.cwd(), "src", "app", "api", "agent"));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(/recordConsent|consentActions|consent\/record|recordHandConsent|withdrawHandConsent|consentChangeEvent/.test(text), f).toBe(false);
    }
  });
});
