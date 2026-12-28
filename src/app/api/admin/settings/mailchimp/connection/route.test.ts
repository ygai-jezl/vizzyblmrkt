import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailchimpWebhook } from "@/lib/mailchimp/client";
import { MAILCHIMP_CONNECT_ON } from "@/lib/mailchimp/testing/connectOn";

// The Mailchimp row on Settings › Connections: is the brand's own account connected and does it
// still work, which audiences a key can see, connecting (PUT on the parent route) and disconnecting.
// The key is never in an answer, and one brand never touches another's.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn(), getAdminContextWithHome: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

type Cfg = Record<string, unknown> | undefined;
/** `between`: what another person does after the route read the settings and before it saves. */
const store = vi.hoisted(() => ({ brands: new Map<string, { id: string; mailchimpConfig?: Record<string, unknown> }>(), between: null as null | (() => void) }));
vi.mock("@/lib/tenant", () => ({
  getTenantById: async (id: string) => structuredClone(store.brands.get(id) ?? null),
  updateTenantConfig: async (id: string, patch: { mailchimpConfig: Record<string, unknown> }) => {
    store.brands.set(id, { ...store.brands.get(id)!, mailchimpConfig: structuredClone(patch.mailchimpConfig) });
  },
  changeMailchimpConfig: async (id: string, change: (now: Record<string, unknown> | undefined) => Record<string, unknown> | null) => {
    store.between?.();
    const next = change(structuredClone(store.brands.get(id)?.mailchimpConfig));
    if (!next) return false;
    store.brands.set(id, { ...store.brands.get(id)!, mailchimpConfig: JSON.parse(JSON.stringify(next)) });
    return true;
  },
  getTenantsByMailchimpAudience: async (audienceId: string) => [...store.brands.values()].filter((t) => t.mailchimpConfig?.audienceId === audienceId),
}));

const { DELETE, GET, POST } = await import("./route");
const { PUT } = await import("../route");
const { resolveMailchimpConfig } = await import("@/lib/mailchimp/config");

const KEY = "made-up-test-key-us21";
const NEW_KEY = "made-up-newer-key-us9";
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const URL_ = "https://app.example.com/api/admin/settings/mailchimp/connection";
const req = (method: string, body?: unknown, site?: string) =>
  new Request(URL_, {
    method,
    headers: { "content-type": "application/json", host: "app.example.com", "x-forwarded-proto": "https", ...(site ? { "sec-fetch-site": site } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Two made-up Mailchimp accounts: each key sees its own audiences, and audiences keep webhooks. */
const accounts: Record<string, Array<{ id: string; name: string; stats: { member_count: number } }>> = {
  [KEY]: [
    { id: "bikes", name: "Bike shop news", stats: { member_count: 1204 } },
    { id: "vip", name: "VIP riders", stats: { member_count: 1 } },
  ],
  [NEW_KEY]: [{ id: "bikes", name: "Bike shop news", stats: { member_count: 1204 } }],
};
let hooks: Record<string, MailchimpWebhook[]>;
let down: boolean;
let refused: Set<string>;
const calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
async function mailchimp(input: string, init: RequestInit): Promise<Response> {
  if (down) throw new Error("no answer");
  const url = new URL(input);
  const key = Buffer.from(String((init.headers as Record<string, string>).Authorization).slice(6), "base64").toString().slice(4);
  calls.push(`${init.method} ${url.host}${url.pathname}`);
  const lists = refused.has(key) ? undefined : accounts[key];
  if (!lists || url.host !== `${key.split("-").at(-1)}.api.mailchimp.com`) return json({ title: "API Key Invalid" }, 401);
  const [, , , audience, sub, hook] = url.pathname.split("/");
  if (!audience) return json({ lists });
  const found = lists.find((l) => l.id === audience);
  if (!found) return json({ title: "Resource Not Found" }, 404);
  if (!sub) return json(found);
  const own = (hooks[audience] ??= []);
  if (init.method === "GET") return json({ webhooks: own });
  if (init.method === "DELETE") {
    hooks[audience] = own.filter((h) => h.id !== hook);
    return json(null, 204);
  }
  const made = { id: `wh${own.length + 1}`, ...(JSON.parse(String(init.body)) as Omit<MailchimpWebhook, "id">) };
  own.push(made);
  return json(made);
}

const config = (id = "ten_A"): Cfg => store.brands.get(id)?.mailchimpConfig;
const put = (body: Record<string, unknown>) => PUT(req("PUT", body));
const connect = (audienceId = "bikes") => put({ apiKey: KEY, serverPrefix: "us21", audienceId });

beforeEach(() => {
  vi.clearAllMocks();
  store.brands.clear();
  store.brands.set("ten_A", { id: "ten_A" });
  store.brands.set("ten_B", { id: "ten_B", mailchimpConfig: { requiresOwnApiKey: false, apiKey: "made-up-other-key-us3", audienceId: "theirs" } });
  hooks = {};
  down = false;
  refused = new Set();
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(mailchimp));
  store.between = null;
  for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
  vi.stubEnv("MAILCHIMP_SHARED_AUDIENCE_TENANTS", "");
  vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "made-up-webhook-root");
  vi.stubEnv("MAILCHIMP_API_KEY", "");
  vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("who and when", () => {
  it("answers 503 while the switch is off, and asks Mailchimp nothing", async () => {
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    for (const res of [await GET(req("GET")), await POST(req("POST", { apiKey: KEY })), await DELETE(req("DELETE"))]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "mailchimp_connect_disabled" });
    }
    expect(calls).toEqual([]);
  });

  it("refuses another site, a signed out person, and a member who changes something", async () => {
    expect((await GET(req("GET", undefined, "cross-site"))).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    for (const res of [await GET(req("GET")), await POST(req("POST", {})), await DELETE(req("DELETE"))]) expect(res.status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await POST(req("POST", { apiKey: KEY }))).status).toBe(403);
    expect((await DELETE(req("DELETE"))).status).toBe(403);
    expect((await GET(req("GET"))).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("asks for no key where it couldn't be kept sealed", async () => {
    for (const [name, value] of [["MAILCHIMP_KEY_SEALED_ENABLED", ""], ["MAILCHIMP_KEY_ENC_KEY", ""]] as const) {
      vi.stubEnv(name, value);
      expect(await (await GET(req("GET"))).json()).toMatchObject({ configured: false, connected: false });
      const res = await POST(req("POST", { apiKey: KEY }));
      expect([res.status, await res.json()]).toEqual([503, { error: "mailchimp_key_sealing_unconfigured" }]);
    }
    expect(calls).toEqual([]);
  });
});

describe("finding audiences", () => {
  it("lists what the pasted key can see, and saves nothing", async () => {
    const res = await POST(req("POST", { apiKey: ` ${KEY} ` }));
    expect(await res.json()).toEqual({
      audiences: [
        { id: "bikes", name: "Bike shop news", people: 1204 },
        { id: "vip", name: "VIP riders", people: 1 },
      ],
      serverPrefix: "us21",
    });
    expect(config()).toBeUndefined();
  });

  it("uses the saved key when none is pasted", async () => {
    expect(await (await POST(req("POST", {}))).json()).toEqual({ error: "own_key_required" });
    await connect();
    expect((await (await POST(req("POST", {}))).json()).audiences).toHaveLength(2);
  });

  it("says what's wrong with a key, and never sends one that names no data centre", async () => {
    const error = async (body: unknown) => {
      const res = await POST(req("POST", body));
      return [res.status, ((await res.json()) as { error: string }).error];
    };
    expect(await error({ apiKey: "nonsense" })).toEqual([400, "not_a_key"]);
    expect(await error({ apiKey: "key-evil.example.com" })).toEqual([400, "not_a_key"]);
    expect(await error({ apiKey: 7 })).toEqual([400, "invalid_input"]);
    expect(await error({ apiKey: KEY, tenantId: "ten_B" })).toEqual([400, "invalid_input"]);
    expect(calls).toEqual([]);
    expect(await error({ apiKey: "made-up-wrong-key-us21" })).toEqual([400, "key_refused"]);
    down = true;
    expect(await error({ apiKey: KEY })).toEqual([502, "mailchimp_unreachable"]);
  });
});

describe("connecting", () => {
  it("saves the key sealed, asks Mailchimp about unsubscribes, and says Connected without the key", async () => {
    const res = await connect();
    expect(await res.json()).toEqual({ ok: true, requiresOwnApiKey: false, unsubscribes: "on" });
    expect(config()).toMatchObject({ requiresOwnApiKey: false, audienceId: "bikes", serverPrefix: "us21" });
    expect(JSON.stringify(config())).not.toContain(KEY);
    expect(resolveMailchimpConfig(store.brands.get("ten_A") as never)).toMatchObject({ ok: true, config: { apiKey: KEY, source: "tenant" } });
    expect(hooks.bikes).toHaveLength(1);
    expect(hooks.bikes![0]!.url).toMatch(/^https:\/\/app\.example\.com\/api\/webhooks\/mailchimp\?key=/);

    session.getAdminContext.mockResolvedValue(member);
    const view = await (await GET(req("GET"))).json();
    expect(view).toEqual({
      configured: true,
      connected: true,
      check: "ok",
      audience: { id: "bikes", name: "Bike shop news", people: 1204 },
      audienceId: "bikes",
      unsubscribes: "on",
      shared: false,
    });
    expect(JSON.stringify(view)).not.toContain(KEY);
  });

  it("changes the audience, and stops listening to the old one", async () => {
    await connect();
    expect((await put({ audienceId: "vip", serverPrefix: "us21" })).status).toBe(200);
    expect(config()).toMatchObject({ audienceId: "vip" });
    expect([hooks.bikes, hooks.vip!.length]).toEqual([[], 1]);
  });

  it("takes a new key for the same audience from another data centre", async () => {
    await connect();
    expect((await put({ apiKey: NEW_KEY, serverPrefix: "us9", audienceId: "bikes" })).status).toBe(200);
    expect(resolveMailchimpConfig(store.brands.get("ten_A") as never)).toMatchObject({ ok: true, config: { apiKey: NEW_KEY, serverPrefix: "us9" } });
    expect(hooks.bikes).toHaveLength(1);
  });

  it("refuses a new key that can't read the audience in use, and keeps the one that works", async () => {
    await connect("vip");
    const before = structuredClone(config());
    const res = await put({ apiKey: NEW_KEY, serverPrefix: "us9", audienceId: "vip" });
    expect([res.status, await res.json()]).toEqual([400, { error: "audience_not_yours" }]);
    expect(config()).toEqual(before);
  });

  it("still connects when Mailchimp won't tell it about unsubscribes, and Try again asks once more", async () => {
    vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "");
    expect(await (await connect()).json()).toMatchObject({ ok: true, unsubscribes: "not_set_up" });
    vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "made-up-webhook-root");
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: true, unsubscribes: "off" });
    const before = config();
    expect(await (await put({})).json()).toMatchObject({ ok: true, unsubscribes: "on" });
    expect(config()).toEqual(before);
    expect(hooks.bikes).toHaveLength(1);
  });

  it("with the switch off, a settings save asks Mailchimp for no webhook and answers as before", async () => {
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    const res = await put({ requiresOwnApiKey: false, apiKey: KEY, serverPrefix: "us21", audienceId: "bikes" });
    expect(await res.json()).toEqual({ ok: true, requiresOwnApiKey: false });
    expect(config()).not.toHaveProperty("stopsDue");
    expect(calls).toEqual(["GET us21.api.mailchimp.com/3.0/lists/bikes"]);
    expect(hooks).toEqual({});
  });
});

describe("a connection that stopped working", () => {
  it("says whether the key, the audience or Mailchimp is the trouble", async () => {
    const check = async () => {
      const v = await (await GET(req("GET"))).json();
      // The audience saved is always there, so a new key starts from it.
      expect(v.audienceId).toBe(config()!.audienceId);
      return [v.connected, v.check, v.audience, v.unsubscribes];
    };
    await connect("vip");
    refused.add(KEY);
    expect(await check()).toEqual([true, "key_refused", null, null]);
    refused.clear();
    down = true;
    expect(await check()).toEqual([true, "unreadable", null, null]);
    down = false;
    store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { ...config(), audienceId: "gone" } });
    expect(await check()).toEqual([true, "audience_gone", null, null]);
    vi.stubEnv("MAILCHIMP_KEY_ENC_KEY", randomBytes(32).toString("base64"));
    expect(await check()).toEqual([true, "key_locked", null, null]);
    vi.stubEnv("MAILCHIMP_KEY_ENC_KEY", "");
    expect(await check()).toEqual([true, "key_locked", null, null]);
    expect(await (await GET(req("GET"))).json()).toMatchObject({ configured: false });
  });

  it("can still be disconnected when the key won't open or Mailchimp is down", async () => {
    await connect();
    down = true;
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(config()).toEqual({ requiresOwnApiKey: false, stopsDue: expect.any(String) });
    down = false;
    await connect();
    vi.stubEnv("MAILCHIMP_KEY_ENC_KEY", randomBytes(32).toString("base64"));
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(config()).toEqual({ requiresOwnApiKey: false, stopsDue: expect.any(String) });
  });
});

describe("disconnecting", () => {
  it("forgets the key and audience, takes its webhook away, and leaves the other brand alone", async () => {
    const other = structuredClone(config("ten_B"));
    await connect();
    hooks.bikes!.push({ id: "theirs", url: "https://crm.example.com/hook" });
    expect(await (await DELETE(req("DELETE"))).json()).toEqual({ ok: true });
    expect(config()).toEqual({ requiresOwnApiKey: false, stopsDue: expect.any(String) });
    expect(hooks.bikes!.map((h) => h.id)).toEqual(["theirs"]);
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: false, check: null, audience: null });
    expect(config("ten_B")).toEqual(other);
    // Nothing to forget: nothing asked, nothing written.
    calls.length = 0;
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("says when newsletters then go out from the account this copy shares, and never when the brand must use its own", async () => {
    vi.stubEnv("MAILCHIMP_API_KEY", "made-up-shared-key-us21");
    vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "shared-list");
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: false, shared: true });
    await connect();
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: true, shared: true });
    await put({ requiresOwnApiKey: true });
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: true, shared: false });
    await DELETE(req("DELETE"));
    expect(config()).toEqual({ requiresOwnApiKey: true, stopsDue: expect.any(String) });
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: false, shared: false });
  });
});

describe("people who asked to stop", () => {
  it("are due in the account in use after any change of it, and only then", async () => {
    await connect();
    const due = () => config()!.stopsDue as string | undefined;
    expect(due()).toEqual(expect.any(String));
    const settled = () => store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { ...config(), stopsDue: undefined } });
    settled();
    await put({});
    expect(due()).toBeUndefined();
    await put({ apiKey: KEY, serverPrefix: "us21", audienceId: "bikes" });
    expect(due()).toEqual(expect.any(String));
    settled();
    await put({ audienceId: "vip" });
    expect(due()).toEqual(expect.any(String));
    // Still due after a save that changes nothing, with the switch on or off.
    await put({});
    expect(due()).toEqual(expect.any(String));
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    await put({ requiresOwnApiKey: true });
    expect(due()).toEqual(expect.any(String));
  });

  it("says so when unsubscribes in the shared account don't reach this brand", async () => {
    vi.stubEnv("MAILCHIMP_API_KEY", "made-up-shared-key-us21");
    vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "shared-list");
    const hears = async () => (await (await GET(req("GET"))).json()).unsubscribes;
    expect(await hears()).toBe("not_set_up");
    vi.stubEnv("MAILCHIMP_SHARED_AUDIENCE_TENANTS", "ten_B, ten_A");
    expect(await hears()).toBeNull();
    vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "");
    expect(await hears()).toBe("not_set_up");
  });
});

describe("an audience others use", () => {
  it("keeps its webhook when one brand leaves it: another brand's, or the one this copy shares", async () => {
    await connect();
    store.brands.set("ten_B", { id: "ten_B", mailchimpConfig: { requiresOwnApiKey: false, apiKey: "made-up-other-key-us3", audienceId: "bikes" } });
    await DELETE(req("DELETE"));
    expect(hooks.bikes).toHaveLength(1);

    store.brands.set("ten_B", { id: "ten_B" });
    await connect("vip");
    vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "vip");
    await put({ audienceId: "bikes" });
    expect(config()).toMatchObject({ audienceId: "bikes" });
    expect(hooks.vip).toHaveLength(1);
  });
});

describe("two people at once", () => {
  it("refuses a save that raced a disconnect, so a key someone was told is gone stays gone", async () => {
    await connect();
    store.between = () => store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { requiresOwnApiKey: false } });
    const res = await put({ audienceId: "vip" });
    expect([res.status, await res.json()]).toEqual([409, { error: "settings_changed" }]);
    expect(config()).toEqual({ requiresOwnApiKey: false });
    expect(hooks.vip ?? []).toEqual([]);
  });

  it("disconnects whatever is there when it saves, and leaves that audience", async () => {
    await connect();
    await put({ audienceId: "vip" });
    const later = structuredClone(config());
    store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { ...later, audienceId: "bikes" } });
    store.between = () => store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: later });
    await DELETE(req("DELETE"));
    expect(config()).not.toHaveProperty("apiKeyEnc");
    expect(hooks.vip).toEqual([]);
  });
});

describe("older settings", () => {
  it("saves a padded audience id clean once a new key proves it, so the webhook finds the brand", async () => {
    store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { requiresOwnApiKey: false, apiKey: KEY, audienceId: " bikes " } });
    await put({ apiKey: KEY, serverPrefix: "us21", audienceId: "bikes" });
    expect(config()).toMatchObject({ audienceId: "bikes" });
  });

  it("doesn't say a key saved without an audience sends from the shared account: it can't send at all", async () => {
    vi.stubEnv("MAILCHIMP_API_KEY", "made-up-shared-key-us21");
    vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "shared-list");
    store.brands.set("ten_A", { id: "ten_A", mailchimpConfig: { requiresOwnApiKey: false, apiKey: KEY } });
    expect(await (await GET(req("GET"))).json()).toMatchObject({ connected: false, shared: false });
  });

  it("with the switch off, still needs requiresOwnApiKey, as before", async () => {
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    const res = await put({ audienceId: "bikes" });
    expect([res.status, await res.json()]).toEqual([400, { error: "invalid_input" }]);
  });
});
