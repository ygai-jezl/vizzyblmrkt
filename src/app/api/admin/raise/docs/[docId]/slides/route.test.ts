import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Save to Google Slides through its route and handler. Google is a stub; the connection's lookup and
// token are stubs too (the connector service's own tests cover them). The deck lives in a fake
// Firestore. Every brand, person and file is made up.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

const route = await import("./route");
const { saveSlidesFromRequest } = await import("@/lib/raise/docs/slides/save");
const { SLIDES_API } = await import("@/lib/raise/docs/slides/send");
const { openChartToken } = await import("@/lib/raise/docs/slides/chartToken");
const { createRaiseDoc, readRaiseDoc, saveRaiseVersion } = await import("@/lib/raise/docs/store");
const { deckView } = await import("@/lib/raise/docs/adminApi");
const { RAISE_MESSAGES, SLIDES_WORDS } = await import("@/lib/raise/docs/words");
const { ACME, ACME_MEMBER, FERNHILL, NOW } = await import("@/lib/raise/docs/testing/fixtures");
const { acmeSlides } = await import("@/lib/raise/docs/testing/view");
const { createDataConnection } = await import("@/lib/tenant");
const { healthyAt } = await import("@/lib/connectors/health");
type ConnectorResponse = import("@/lib/connectors/safeFetch").ConnectorResponse;
type SlidesDeps = import("@/lib/raise/docs/slides/save").SlidesDeps;

const FILE = "made-up-presentation-0001";
/** The admin's own Drive connection, as the deck page names it and the save route finds it. */
const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
const ORIGIN = "https://app.yougrow.test";
const ok = (body: unknown): ConnectorResponse => ({ ok: true, status: 200, body });
// As connectorFetch names each status.
const refused = (status: number, body: unknown = null): ConnectorResponse => ({
  ok: false,
  code: status === 401 || status === 403 ? "token_refused" : status === 429 ? "rate_limited" : status >= 500 ? "provider_error" : "query_refused",
  status,
  body,
  retryAfterSec: null,
});

let db: FakeFirestore;
let docId: string;
let calls: Array<{ url: string; method: string; json?: unknown }>;
let google: (c: { url: string; method: string; json?: unknown }, i: number) => ConnectorResponse | undefined;
/** The connections whose sign in a save recorded as ended. */
let ended: string[];

beforeEach(async () => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  calls = [];
  ended = [];
  google = () => undefined;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "slides-route-test-root-0123456789abcdef");
  session.getAdminContext.mockResolvedValue(ACME);
  const made = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides: acmeSlides(), sources: [], outline: "investor_pre_seed", by: "usr_admin", note: "First draft." }, { db, now: () => NOW });
  if (!made.ok) throw new Error(made.error);
  docId = made.value.id;
});
afterEach(() => vi.unstubAllEnvs());

const access = { ok: true as const, status: 200 as const, value: { token: "made-up-access", manifest: {} as never, connection: {} as never } };
function deps(over: Partial<SlidesDeps> = {}): SlidesDeps {
  return {
    db,
    granted: async () => true,
    limited: async () => false,
    saveTarget: async () => ({ state: "ready", connectionId: CONN, label: "alex@example.com" }),
    saveAccess: async () => access,
    signInEnded: async (_c, id) => void ended.push(id),
    isGoogleFont: async () => false,
    origin: ORIGIN,
    now: () => NOW,
    theme: { loadTenant: async () => ({ tenantName: "Acme", brandKit: { fonts: ["Gilroy"] } }) as never, logos: async () => [], fonts: async () => [] },
    slidesCall: () => async (c) => {
      calls.push(c);
      const a = google(c, calls.length - 1);
      if (a) return a;
      if (c.method === "POST" && c.url.startsWith(`${SLIDES_API}?`)) return ok({ presentationId: FILE, pageSize: { width: { magnitude: 720, unit: "PT" }, height: { magnitude: 405, unit: "PT" } }, slides: [{ objectId: "p" }] });
      if (c.method === "GET") return ok({ slides: Array.from({ length: 8 }, (_, i) => ({ objectId: `ygs0${i + 1}`, slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: `n${i + 1}` } } } })) });
      return ok({ presentationId: FILE });
    },
    ...over,
  };
}
const req = (headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/admin/raise/docs/x/slides`, { method: "POST", headers: { "content-type": "application/json", host: "app.yougrow.test", ...headers }, body: JSON.stringify({ version: 1, connectionId: CONN }) });
const save = (body: unknown = { version: 1, connectionId: CONN }, d: SlidesDeps = deps(), ctx = ACME) => saveSlidesFromRequest(ctx, req(), docId, body, d);
const post = (headers: Record<string, string> = {}) => route.POST(req(headers), { params: Promise.resolve({ docId }) });

describe("the Save to Google Slides route", () => {
  it("checks the origin, then the switch, then sign in, then the role, before anything else", async () => {
    expect((await post({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    for (const off of ["RAISE_SLIDES_EXPORT_ENABLED", "CONNECTOR_GOOGLE_DRIVE_ENABLED", "RAISE_KIT_ENABLED"]) {
      vi.stubEnv(off, "false");
      const res = await post();
      expect(res.status, off).toBe(503);
      expect(await res.json()).toEqual({ error: "slides_export_disabled" });
      vi.stubEnv(off, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce(ACME_MEMBER);
    const member = await post();
    expect(member.status).toBe(403);
    expect(member.headers.get("cache-control")).toBe("no-store");
  });
});

describe("saving a deck to Google Slides", () => {
  it("saves the current version as a new file named for it, keeps its link on the deck, and says what it changed", async () => {
    const res = await save();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { saved: { version: number; url: string; message: string }; notes: string[]; copies: unknown[] };
    expect(body.saved).toEqual({ version: 1, url: `https://docs.google.com/presentation/d/${FILE}/edit`, message: "Saved version 1 to Google Slides." });
    expect(body.notes).toEqual([SLIDES_WORDS.fontSwap("Gilroy", "Plus Jakarta Sans")]);
    expect(body.copies).toEqual([{ version: 1, at: NOW.toISOString(), by: "You", url: `https://docs.google.com/presentation/d/${FILE}/edit` }]);
    expect(calls[0]!.json).toEqual({ title: "Acme pre-seed, version 1" });
    const doc = (await readRaiseDoc(ACME, docId, { db }))!;
    expect(doc.exports).toEqual([{ kind: "google_slides", fileId: FILE, url: `https://docs.google.com/presentation/d/${FILE}/edit`, version: 1, at: NOW.toISOString(), by: "usr_admin" }]);
    // The chart's picture comes from this copy, through a sealed link naming that one chart.
    const images = calls.flatMap((c) => ((c.json as { requests?: Array<{ createImage?: { url: string } }> })?.requests ?? []).flatMap((q) => (q.createImage ? [q.createImage.url] : [])));
    expect(images).toHaveLength(1);
    expect(images[0]!.startsWith(`${ORIGIN}/api/raise/slides-chart/`)).toBe(true);
    const ref = openChartToken(images[0]!.split("/").at(-1)!, NOW);
    expect(ref).toMatchObject({ tenantId: "ten_acme", region: "us", docId, version: 1, blockId: "mb_weekly01" });
    // The deck page lists the copy.
    expect((await deckView(ACME, doc, { db, theme: { loadTenant: async () => null, logos: async () => [], fonts: async () => [] }, saveTarget: async () => ({ state: "none" }) })).copies).toHaveLength(1);
  });

  it("names a deck in another language's file with no English word, as its last slide's footer", async () => {
    const made = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme, pré-amorçage", slides: acmeSlides(), sources: [], outline: "investor_pre_seed", by: "usr_admin", note: "Premier jet.", language: "fr" }, { db, now: () => NOW });
    if (!made.ok) throw new Error(made.error);
    const res = await saveSlidesFromRequest(ACME, req(), made.value.id, { version: 1, connectionId: CONN }, deps());
    expect(res.status).toBe(200);
    expect(calls[0]!.json).toEqual({ title: "Acme, pré-amorçage, v1" });
  });

  it("refuses a brand without the Raise kit, over its limit, another brand's deck and a version that isn't the current one", async () => {
    expect((await save({ version: 1, connectionId: CONN }, deps({ granted: async () => false }))).status).toBe(403);
    const limited = await save({ version: 1, connectionId: CONN }, deps({ limited: async () => true }));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "rate_limited", message: SLIDES_WORDS.rateLimited });
    expect((await save({ version: 1, connectionId: CONN }, deps(), FERNHILL)).status).toBe(404);
    const slides = acmeSlides().map((s, i) => (i === 1 ? { ...s, headline: "Changed" } : s));
    expect((await saveRaiseVersion(ACME, docId, { baseVersion: 1, slides, by: "usr_admin" }, { db })).ok).toBe(true);
    const stale = await save({ version: 1, connectionId: CONN });
    expect(stale.status).toBe(409);
    // Someone saved a newer version: the studio's own words for that, not Save your changes first.
    expect(await stale.json()).toEqual({ error: "stale_version", version: 2, message: RAISE_MESSAGES.stale });
    expect((await save({ version: "1" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("says to connect first with no connection, and refuses an admin who didn't sign in to it", async () => {
    const none = await save({ version: 1, connectionId: CONN }, deps({ saveTarget: async () => ({ state: "none" }) }));
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "no_connection", message: SLIDES_WORDS.connectFirst });
    const other = await save({ version: 1, connectionId: CONN }, deps({ saveTarget: async () => ({ state: "not_signer" }) }));
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ error: "not_signer", message: SLIDES_WORDS.notSigner });
    const paused = await save({ version: 1, connectionId: CONN }, deps({ saveAccess: async () => ({ ok: false, status: 409, error: "paused", message: "Paused." }) }));
    expect(paused.status).toBe(409);
    expect(calls).toEqual([]);
  });

  it("saves only to the connection the page named: another one gets 409 with no Google call and nothing written", async () => {
    const saveAccess = vi.fn(async () => access);
    // An account connected in another tab since the page opened: the save would go to its Drive.
    const changed = await save({ version: 1, connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb" }, deps({ saveAccess }));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "accounts_changed", message: SLIDES_WORDS.accountsChanged });
    expect(saveAccess).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports ?? []).toEqual([]);
    // The one it named saves.
    expect((await save({ version: 1, connectionId: CONN }, deps({ saveAccess }))).status).toBe(200);
    expect(saveAccess).toHaveBeenCalledWith(ACME, CONN);
  });

  it("needs the connection's id in the body, in its own shape, and nothing else", async () => {
    for (const body of [{ version: 1 }, { version: 1, connectionId: "" }, { version: 1, connectionId: "alex@example.com" }, { version: 1, connectionId: CONN, extra: true }]) {
      expect((await save(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("refuses another admin's connection id, with the real lookup: 409 beside your own, 403 when you have none", async () => {
    // Drive is offered only with a sign in client set up on this copy.
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", ORIGIN);
    const at = "2026-12-01T09:00:00.000Z";
    const drive = (id: string, ownerUid: string, label: string) =>
      createDataConnection(
        ACME,
        { id, connectorId: "google-drive", method: "oauth_pkce", label, account: `${ownerUid}-google`, ownerUid, grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null },
        [{ kind: "connected", by: ownerUid, at }],
        db,
      );
    const teammates = "dcn_cccccccccccccccccccc";
    await drive(teammates, "usr_admin2", "sam@example.com");
    const saveAccess = vi.fn(async () => access);
    const real = { saveTarget: undefined, saveAccess };
    const none = await save({ version: 1, connectionId: teammates }, deps(real));
    expect(none.status).toBe(403);
    expect(await none.json()).toEqual({ error: "not_signer", message: SLIDES_WORDS.notSigner });
    await drive(CONN, "usr_admin", "alex@example.com");
    const beside = await save({ version: 1, connectionId: teammates }, deps(real));
    expect(beside.status).toBe(409);
    expect(await beside.json()).toEqual({ error: "accounts_changed", message: SLIDES_WORDS.accountsChanged });
    expect(saveAccess).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports ?? []).toEqual([]);
  });

  it("passes on what Google said: an ended sign in, the Slides API off, a full Drive, another refusal, busy", async () => {
    google = (_c, i) => (i === 0 ? refused(401) : undefined);
    let res = await save();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "google_sign_in", message: SLIDES_WORDS.signInRefused });
    // A 401 marks the connection's sign in as ended, so its card shows Reconnect.
    expect(ended).toEqual([CONN]);
    expect(SLIDES_WORDS.signInRefused).toContain("Press Reconnect");
    calls = [];
    google = (_c, i) => (i === 0 ? refused(403, { error: { errors: [{ reason: "storageQuotaExceeded" }] } }) : undefined);
    res = await save();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "google_drive_full", message: SLIDES_WORDS.driveFull });
    calls = [];
    google = (_c, i) => (i === 0 ? refused(403, { error: { message: "The caller does not have permission" } }) : undefined);
    res = await save();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "google_refused", message: SLIDES_WORDS.refused });
    // No answer to the create: the page names the file Google may have made.
    calls = [];
    google = (_c, i) => (i === 0 ? { ok: false, code: "timeout", status: null, body: null, retryAfterSec: null } : undefined);
    res = await save();
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: "google_no_answer", message: 'Google didn\'t answer in time, and may have made an empty file named "Acme pre-seed, version 1". Look in Drive before you save again.' });
    // Only the 401 touched the connection.
    expect(ended).toEqual([CONN]);
    calls = [];
    google = (_c, i) => (i === 0 ? refused(403, { error: { details: [{ reason: "SERVICE_DISABLED" }] } }) : undefined);
    res = await save();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "slides_api_off", message: SLIDES_WORDS.apiOff });
    calls = [];
    google = (_c, i) => (i === 0 ? refused(429) : undefined);
    res = await save();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "google_busy", message: SLIDES_WORDS.busy });
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports).toBeUndefined();
  });

  it("still answers saved with the link when the deck's line can't be written, and says the copy isn't listed", async () => {
    const res = await save({ version: 1, connectionId: CONN }, deps({ record: async () => Promise.reject(new Error("made-up database outage")) }));
    const body = (await res.json()) as { saved: { url: string; message: string }; notes: string[]; copies?: unknown };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.saved).toMatchObject({ url: `https://docs.google.com/presentation/d/${FILE}/edit`, message: "Saved version 1 to Google Slides." });
    expect(body.notes).toContain(SLIDES_WORDS.notListed);
    // The page keeps the copies it lists: none are sent to replace them.
    expect(body).not.toHaveProperty("copies");
    // A deck deleted meanwhile is the same.
    calls = [];
    const gone = (await (await save({ version: 1, connectionId: CONN }, deps({ record: async () => ({ ok: false, status: 404, error: "not_found" }) }))).json()) as { notes: string[] };
    expect(gone.notes).toContain(SLIDES_WORDS.notListed);
  });

  it("gives the link to a file Google made but couldn't fill, and keeps no line for it", async () => {
    google = (c, i) => (i === 1 ? refused(500) : undefined);
    const res = await save();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "not_filled", message: SLIDES_WORDS.notFilled, url: `https://docs.google.com/presentation/d/${FILE}/edit` });
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports).toBeUndefined();
  });

  it("saves without the chart pictures when Google can't fetch them, and over http, saying so", async () => {
    google = (c) => ((c.json as { requests?: Array<{ createImage?: unknown }> })?.requests?.some((q) => q.createImage) ? refused(400) : undefined);
    const first = await save();
    let body = (await first.json()) as { notes: string[] };
    expect(first.status, JSON.stringify(body)).toBe(200);
    expect(body.notes).toContain(SLIDES_WORDS.noPictures);
    google = () => undefined;
    calls = [];
    body = (await (await save({ version: 1, connectionId: CONN }, deps({ origin: "http://localhost:3002" }))).json()) as { notes: string[] };
    expect(body.notes).toContain(SLIDES_WORDS.noPictures);
    expect(JSON.stringify(calls)).not.toContain("createImage");
  });

  const png = { id: "lg_1", tenantId: "ten_acme", filename: "made-up.png", mimeType: "image/png", title: "Logo", byteSize: 10, isPrimary: true, createdAt: NOW.toISOString() };
  const withLogo = () => deps({ theme: { loadTenant: async () => ({ tenantName: "Acme" }) as never, logos: async () => [png], fonts: async () => [] } });
  const pictureBatch = (c: { json?: unknown }) => (c.json as { requests?: Array<{ createImage?: { url: string } }> })?.requests?.some((q) => q.createImage) ?? false;
  const logoBatch = (c: { json?: unknown }) => (c.json as { requests?: Array<{ createImage?: { url: string } }> })?.requests?.some((q) => q.createImage?.url.includes("/api/brand-logo/")) ?? false;

  it("keeps the chart when Google refuses the logo, uses the brand's name there, and says so", async () => {
    google = (c) => (logoBatch(c) ? refused(400, { error: { message: "The provided image is too large." } }) : undefined);
    const res = await save({ version: 1, connectionId: CONN }, withLogo());
    const body = (await res.json()) as { notes: string[] };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.notes).toEqual([SLIDES_WORDS.logoNamed]);
    expect(calls.some((c) => pictureBatch(c) && !logoBatch(c))).toBe(true);
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports).toHaveLength(1);
  });

  it("saves the copy with its words and notes when Google is busy for every picture, and keeps its line", async () => {
    // The brand's name instead of the logo goes in boxes with the logo's own ids.
    const logoIds = new Set<string>();
    google = (c) => {
      const reqs = (c.json as { requests?: Array<Record<string, { objectId?: string; url?: string }>> })?.requests ?? [];
      if (logoBatch(c)) for (const q of reqs) if (q.createImage?.objectId) logoIds.add(q.createImage.objectId);
      const names = reqs.some((q) => q.createShape?.objectId && logoIds.has(q.createShape.objectId));
      return pictureBatch(c) || names ? refused(429) : undefined;
    };
    const res = await save({ version: 1, connectionId: CONN }, withLogo());
    const body = (await res.json()) as { saved: { url: string }; notes: string[] };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.notes).toEqual([SLIDES_WORDS.noPictures, SLIDES_WORDS.logoMissing]);
    expect((await readRaiseDoc(ACME, docId, { db }))!.exports).toHaveLength(1);
    expect(ended).toEqual([]);
  });

  it("says the slides use the brand's name when this copy can't send Google its PNG logo", async () => {
    const http = { ...withLogo(), origin: "http://localhost:3002" };
    const body = (await (await save({ version: 1, connectionId: CONN }, http)).json()) as { notes: string[] };
    expect(body.notes).toEqual([SLIDES_WORDS.logoOff, SLIDES_WORDS.noPictures]);
    expect(JSON.stringify(calls)).not.toContain("createImage");
    // With no key to seal links, the same.
    calls = [];
    vi.stubEnv("CONNECTORS_VAULT_KEY", "");
    const noKey = (await (await save({ version: 1, connectionId: CONN }, withLogo())).json()) as { notes: string[] };
    expect(noKey.notes).toContain(SLIDES_WORDS.logoOff);
    // With no logo, no logo line.
    calls = [];
    vi.stubEnv("CONNECTORS_VAULT_KEY", "slides-route-test-root-0123456789abcdef");
    const plain = (await (await save({ version: 1, connectionId: CONN }, deps({ origin: "http://localhost:3002" }))).json()) as { notes: string[] };
    expect(plain.notes).not.toContain(SLIDES_WORDS.logoOff);
  });

  it("uses the brand's name for a WebP logo, and says so", async () => {
    const logo = { id: "lg_1", tenantId: "ten_acme", filename: "made-up.webp", mimeType: "image/webp", title: "Logo", byteSize: 10, isPrimary: true, createdAt: NOW.toISOString() };
    const body = (await (await save({ version: 1, connectionId: CONN }, deps({ theme: { loadTenant: async () => ({ tenantName: "Acme" }) as never, logos: async () => [logo], fonts: async () => [] } }))).json()) as { notes: string[] };
    expect(body.notes).toEqual([SLIDES_WORDS.webpLogo]);
    expect(JSON.stringify(calls)).not.toContain("made-up.webp");
    const png = { ...logo, filename: "made-up.png", mimeType: "image/png" };
    calls = [];
    await save({ version: 1, connectionId: CONN }, deps({ theme: { loadTenant: async () => ({ tenantName: "Acme" }) as never, logos: async () => [png], fonts: async () => [] } }));
    expect(JSON.stringify(calls)).toContain(`${ORIGIN}/api/brand-logo/ten_acme/made-up.png`);
  });

  it("puts each slide's Needs in its speaker notes, never on the slide", async () => {
    await save();
    const notes = calls.flatMap((c) => ((c.json as { requests?: Array<{ insertText?: { objectId: string; text: string } }> })?.requests ?? []).flatMap((q) => (q.insertText ? [q.insertText] : [])));
    const onNotes = notes.filter((n) => /^n\d$/.test(n.objectId)).map((n) => n.text);
    expect(onNotes.some((t) => t.includes(`${SLIDES_WORDS.stillToAdd}\n• how much you're raising`))).toBe(true);
    expect(notes.filter((n) => !/^n\d$/.test(n.objectId)).some((n) => n.text.includes("how much you're raising"))).toBe(false);
  });
});

describe("the deck page's Save to Google Slides state", () => {
  const theme = { loadTenant: async () => null, logos: async () => [], fonts: async () => [] };
  const view = async (ctx: typeof ACME, state: "ready" | "not_signer" | "none", granted = true, label: string | null = "alex@example.com") => {
    const doc = (await readRaiseDoc(ACME, docId, { db }))!;
    return (await deckView(ctx, doc, { db, theme, granted: async () => granted, saveTarget: async () => (state === "ready" ? { state, connectionId: CONN, label } : { state }) })).slidesSave;
  };

  it("tells an admin whether they can save, must connect, or aren't the signer, and tells a member nothing", async () => {
    // Ready names the Google account the save goes to, when Google named its address.
    expect(await view(ACME, "ready")).toEqual({ state: "ready", connectionId: CONN, account: "alex@example.com" });
    expect(await view(ACME, "ready", true, null)).toEqual({ state: "ready", connectionId: CONN, account: null });
    expect(await view(ACME, "not_signer")).toEqual({ state: "not_signer" });
    expect(await view(ACME, "none")).toEqual({ state: "connect" });
    expect(await view(ACME_MEMBER, "ready")).toBeNull();
    // A brand whose plan has no Raise kit gets no button: every press would be refused.
    expect(await view(ACME, "ready", false)).toBeNull();
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "false");
    expect(await view(ACME, "ready")).toBeNull();
  });

  it("still lists the copies with the switch off", async () => {
    await save();
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "false");
    const doc = (await readRaiseDoc(ACME, docId, { db }))!;
    expect((await deckView(ACME_MEMBER, doc, { db, theme })).copies).toEqual([{ version: 1, at: NOW.toISOString(), by: "A teammate", url: `https://docs.google.com/presentation/d/${FILE}/edit` }]);
  });
});
