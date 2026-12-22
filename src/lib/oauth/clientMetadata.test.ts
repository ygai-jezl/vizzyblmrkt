import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRegisteredClient, getOAuthClient } from "@/lib/tenant/oauthClients";
import type { FirestoreLike } from "@/lib/tenant/types";
import { cleanAppName, clientPagePath, findClient, isClientDocumentId, readClientDocument } from "./clientMetadata";
import { SIGN_IN_LIMITS } from "./types";

// How an app says who it is (website builder 9): its own page, read through the guard, or a
// registration. Made up apps only, every address at example.test.
const ID = "https://editor.example.test/oauth/client.json";
const T0 = new Date("2026-12-22T10:00:00.000Z");
const later = (ms: number) => () => new Date(T0.getTime() + ms);

const page = (over: Record<string, unknown> = {}) => ({
  client_id: ID,
  client_name: "Example Editor",
  redirect_uris: ["https://editor.example.test/callback", "cursor://dropped/cb", "http://localhost/callback"],
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  logo_uri: "https://editor.example.test/logo.png",
  ...over,
});

const answering = (body: unknown, init: ResponseInit = {}) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init }));

const db = () => new FakeFirestore() as unknown as FirestoreLike;
/** Everyone's fresh reads under their cap. */
const OPEN = { pageReadsFull: async () => false };

describe("an app id that is its own page's address", () => {
  it("is https with a path, and nothing the draft rules out", () => {
    expect(isClientDocumentId(ID)).toBe(true);
    expect(isClientDocumentId("https://editor.example.test:443/oauth/client.json")).toBe(true);
    for (const bad of [
      "http://editor.example.test/oauth/client.json",
      "https://editor.example.test:8443/oauth/client.json",
      "https://editor.example.test:6379/oauth/client.json",
      "https://editor.example.test",
      "https://editor.example.test/",
      "https://editor.example.test?x=1",
      "https://editor.example.test/oauth/client.json#x",
      "https://user@editor.example.test/oauth/client.json",
      "https://editor.example.test./oauth/client.json",
      "https://editor.example.test/oauth/../client.json",
      "https://editor.example.test/oauth/./client.json",
      "https://editor.example.test/oauth/%2E%2E/client.json",
      "https://editor.example.test/oauth/client .json",
      "ygc_abcdefghijklmnopqrst",
      `https://editor.example.test/${"a".repeat(SIGN_IN_LIMITS.uriChars)}`,
      42,
    ]) {
      expect(isClientDocumentId(bad), String(bad)).toBe(false);
    }
  });
});

describe("clientPagePath", () => {
  it("gives the path and query as the browser sends them, with letters outside ASCII escaped", () => {
    expect(clientPagePath(ID)).toBe("/oauth/client.json");
    expect(clientPagePath("https://editor.example.test/\u00f6/c.json?v=1")).toBe("/%C3%B6/c.json?v=1");
  });
});

describe("an app's name as shown", () => {
  it("is one plain line, never reversing the text around it", () => {
    expect(cleanAppName("  Example\n\tEditor  ")).toBe("Example Editor");
    expect(cleanAppName("Evil‮rotide")).toBe("Evil rotide");
    expect(cleanAppName("a".repeat(100))).toHaveLength(SIGN_IN_LIMITS.nameChars);
    expect(cleanAppName(undefined)).toBe("");
    expect(cleanAppName({ name: "x" })).toBe("");
  });
});

describe("reading an app's own page", () => {
  it("keeps its name, the return addresses YouGrow would use and its checked host", async () => {
    const fetchPage = answering(page());
    const r = await readClientDocument(ID, { fetchPage, now: () => T0 });
    expect(fetchPage).toHaveBeenCalledWith(ID);
    expect(r).toEqual({
      ok: true,
      client: {
        clientId: ID,
        kind: "document",
        name: "Example Editor",
        redirectUris: ["https://editor.example.test/callback", "http://localhost/callback"],
        host: "editor.example.test",
        createdAt: T0.toISOString(),
        usedAt: null,
      },
    });
  });

  it("takes a page that doesn't say how it signs in, and ignores fields it doesn't know", async () => {
    const r = await readClientDocument(ID, { fetchPage: answering(page({ token_endpoint_auth_method: undefined, software_statement: "x", jwks_uri: "https://x.example.test" })) });
    expect(r.ok).toBe(true);
  });

  it("refuses a page that names another address, has a secret, signs in another way or has no usable return address", async () => {
    for (const over of [
      { client_id: "https://other.example.test/oauth/client.json" },
      { client_id: undefined },
      { client_secret: "shh" },
      { client_secret_expires_at: 0 },
      { token_endpoint_auth_method: "client_secret_basic" },
      { token_endpoint_auth_method: "private_key_jwt" },
      { redirect_uris: ["cursor://only/cb", "http://editor.example.test/cb"] },
      { redirect_uris: "https://editor.example.test/callback" },
    ]) {
      const r = await readClientDocument(ID, { fetchPage: answering(page(over)) });
      expect(r, JSON.stringify(over)).toEqual({ ok: false, why: "app_page_wrong" });
    }
    expect(await readClientDocument(ID, { fetchPage: answering([page()]) })).toEqual({ ok: false, why: "app_page_wrong" });
  });

  it("refuses a page it can't read: not 200, a redirect, too big, not JSON, private or slow", async () => {
    const cases: Array<(url: string) => Promise<Response>> = [
      answering(page(), { status: 404 }),
      answering(page(), { status: 302, headers: { location: "https://elsewhere.example.test/" } }),
      answering(JSON.stringify({ ...page(), pad: "x".repeat(SIGN_IN_LIMITS.appPageBytes) })),
      answering("<html>not json</html>"),
      answering(page(), { headers: { "content-type": "text/plain" } }),
      answering(page(), { headers: {} }),
      vi.fn(async () => {
        throw new Error("ssrf_blocked:10.0.0.1");
      }),
      vi.fn(async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }),
    ];
    for (const fetchPage of cases) {
      expect(await readClientDocument(ID, { fetchPage })).toEqual({ ok: false, why: "app_page_unreadable" });
    }
  });

  it("takes JSON sent as application/json or a +json type, with parameters", async () => {
    for (const type of ["application/json; charset=utf-8", "Application/JSON", "application/oauth-client+json"]) {
      expect((await readClientDocument(ID, { fetchPage: answering(page(), { headers: { "content-type": type } }) })).ok, type).toBe(true);
    }
  });

  it("never fetches an id that isn't a page address", async () => {
    const fetchPage = answering(page());
    expect(await readClientDocument("http://editor.example.test/x", { fetchPage })).toEqual({ ok: false, why: "unknown_app" });
    expect(fetchPage).not.toHaveBeenCalled();
  });
});

describe("finding the app an id names", () => {
  it("reads an app's page once and keeps it a day", async () => {
    const store = db();
    const fetchPage = answering(page());
    const first = await findClient(ID, { ...OPEN, db: store, fetchPage, now: () => T0 });
    expect(first.ok).toBe(true);
    expect((await getOAuthClient(ID, store))?.kind).toBe("document");
    await findClient(ID, { ...OPEN, db: store, fetchPage, now: later(SIGN_IN_LIMITS.appPageKeepMs - 1) });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    const changed = answering(page({ client_name: "Renamed Editor" }));
    const after = await findClient(ID, { ...OPEN, db: store, fetchPage: changed, now: later(SIGN_IN_LIMITS.appPageKeepMs) });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(after.ok && after.client.name).toBe("Renamed Editor");
  });

  it("refuses when the page can't be read again, even with an older copy kept", async () => {
    const store = db();
    await findClient(ID, { ...OPEN, db: store, fetchPage: answering(page()), now: () => T0 });
    const r = await findClient(ID, { ...OPEN, db: store, fetchPage: answering(page(), { status: 500 }), now: later(SIGN_IN_LIMITS.appPageKeepMs + 1) });
    expect(r).toEqual({ ok: false, why: "app_page_unreadable" });
  });

  it("past everyone's cap of fresh reads, uses a kept copy of any age, else waits, and reads nothing", async () => {
    const store = db();
    await findClient(ID, { ...OPEN, db: store, fetchPage: answering(page()), now: () => T0 });
    const fetchPage = answering(page({ client_name: "Renamed Editor" }));
    const full = { pageReadsFull: async () => true };
    const kept = await findClient(ID, { ...full, db: store, fetchPage, now: later(SIGN_IN_LIMITS.appPageKeepMs * 30) });
    expect(kept.ok && kept.client.name).toBe("Example Editor");
    const other = "https://other.example.test/oauth/client.json";
    expect(await findClient(other, { ...full, db: store, fetchPage, now: () => T0 })).toEqual({ ok: false, why: "app_pages_busy" });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("finds an app that registered itself by its id, and nothing else", async () => {
    const store = db();
    await createRegisteredClient(
      { clientId: "ygc_abcdefghijklmnopqrst", kind: "registered", name: "Page helper", redirectUris: ["http://localhost/cb"], host: null, createdAt: T0.toISOString(), usedAt: null },
      store,
    );
    const fetchPage = answering(page());
    expect((await findClient("ygc_abcdefghijklmnopqrst", { ...OPEN, db: store, fetchPage })).ok).toBe(true);
    expect(await findClient("ygc_bbbbbbbbbbbbbbbbbbbb", { db: store, fetchPage })).toEqual({ ok: false, why: "unknown_app" });
    expect(await findClient("some-app", { db: store, fetchPage })).toEqual({ ok: false, why: "unknown_app" });
    expect(await findClient(undefined, { db: store, fetchPage })).toEqual({ ok: false, why: "unknown_app" });
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
