import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey } from "@/lib/tenant";
import { OAUTH_TOKENS } from "@/lib/tenant/oauthTokens";
import { LEO, makeWorld, PEOPLE, T0, type World } from "../testing/world";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "../testing/fixtures";
import { storedConnection, storedKey, storedToken } from "../testing/keys";
import { __resetWorkKeyCaches, authenticateWorkKey } from "./auth";
import { keysScreen } from "./screen";
import { listWorkKeys, makeWorkKey, MakeWorkKeyBodySchema, revokeWorkKey, type WorkKeyDeps } from "./service";
import { keyOpensLine } from "./words";

// Apps connected by signing in (website builder 9, MCP_SIGN_IN_ENABLED) on the Work keys page and
// its service, on the made up world: Lumen, owned by Nina, with Lumen Notes (Sam a member) and
// Lumen Europe (Leo an admin). Connections and tokens are made by the code.

const NOW = "2026-11-26T15:00:00.000Z";
const HOST = "https://app.lumen.example";
let w: World;
let deps: WorkKeyDeps;

beforeEach(() => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  w = makeWorld(NOW);
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  deps = { ...w.deps, signedInAt: async () => ({ userId: NINA, at: new Date(Date.parse(NOW) - 60_000) }) };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const tokensOf = (grantId: string) => w.control.dump(OAUTH_TOKENS).filter((t) => (t as { grantId?: string }).grantId === grantId).length;

describe("the page lists connected apps apart from keys", () => {
  it("shows your apps in words, by the address YouGrow read or Unverified, names in quotes, and never among your keys", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { name: "Claude Code", permissions: ["work", "sites"], lastUsedAt: "2026-11-26T14:58:00.000Z", lastTool: "whoami", signIn: { client: "https://claude.example.test/client.json", host: "claude.example.test", back: "claude.example.test" } } });
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { name: "Page helper", access: "read", createdAt: "2026-11-26T09:00:00.000Z", signIn: { client: "ygc_aaaaaaaaaaaaaaaaaaaa", host: null, back: "127.0.0.1" } } });
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.yours.map((k) => k.title)).toEqual(["“Laptop”"]);
    expect(s.apps?.map((a) => [a.title, a.address, a.local, a.meta, a.used, a.canDisconnect])).toEqual([
      ["“Page helper”", null, true, "Sites · Read only · Lumen Notes", "Connected today · not used yet", true],
      ["“Claude Code”", "claude.example.test/client.json", false, "Work and Sites · Read and make changes · Lumen Notes", "Connected 20 Nov · last used 2 minutes ago", true],
    ]);
    expect(s.apps?.[1]?.disconnect).toEqual({
      title: "Disconnect “Claude Code”?",
      about: "It stops working in Lumen Notes within a minute. What it already wrote in Work stays, marked with its name.",
      again: "To use it again, sign in from “Claude Code”.",
    });
    // Nothing about a token, a hash or a key's last characters reaches the page.
    expect(JSON.stringify(s.apps)).not.toMatch(/yg[aroq]_|hash|hint/);
  });

  it("says what Lovable's opens in one list, with Products beside the servers (Work task 85)", async () => {
    const signIn = { client: "https://api.lovable.dev/.well-known/oauth-client", host: "api.lovable.dev", back: "api.lovable.dev", builder: "lovable" };
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { name: "Lovable", permissions: ["sites", "products"], signIn } });
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { name: "Lovable too", permissions: ["work", "sites", "products"], signIn } });
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.apps?.map((a) => a.meta).sort()).toEqual(["Sites and Products · Read and make changes · Lumen Notes", "Work, Sites and Products · Read and make changes · Lumen Notes"]);
    expect(keyOpensLine(["work", "sites", "products"])).toContain("Work, Sites and Products");
    expect(keyOpensLine(["work", "sites", "products"])).not.toContain("not Work");
    expect(keyOpensLine(["sites", "products"])).toContain("not Work");
  });

  it("leaves out apps that were disconnected or are past their year", async () => {
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { revokedAt: "2026-11-25T09:00:00.000Z", revokedBy: NINA, revokedWhy: "not_needed", hash: "" } });
    await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { expiresAt: "2026-11-26T14:00:00.000Z" } });
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.apps).toEqual([]);
    expect(s.yours).toEqual([]);
  });

  it("shows owners everyone's apps in the organisation, admins their brand's, and members none", async () => {
    await storedConnection(w.control, SAM, LUMEN_US, "work", { key: { name: "Claude" } });
    await storedConnection(w.control, LEO, LUMEN_EU, "sites", { key: { name: "Antigravity" } });
    const owner = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(owner.everyoneApps?.title).toBe("Everyone's connected apps in Lumen");
    expect(owner.everyoneApps?.rows.map((a) => [a.title, a.canDisconnect]).sort()).toEqual([
      ["leo's “Antigravity”", true],
      ["sam's “Claude”", true],
    ]);
    const admin = await keysScreen(await w.scope(PEOPLE.leo), { origin: HOST }, deps);
    expect(admin.everyoneApps?.rows ?? []).toEqual([]);
    expect(admin.apps?.map((a) => a.title)).toEqual(["“Antigravity”"]);
    const member = await keysScreen(await w.scope(PEOPLE.sam), { origin: HOST }, deps);
    expect(member.everyoneApps).toBeNull();
    expect(member.apps?.map((a) => a.title)).toEqual(["“Claude”"]);
  });

  it("gives the addresses an app adds to sign in: this copy's own where it has one, Sites only while its tools are on", async () => {
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.signInAt).toEqual([
      { label: "Sites", url: `${HOST}/api/mcp/sites` },
      { label: "Work", url: `${HOST}/api/mcp/work` },
    ]);
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://grow.lumen.example");
    expect((await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps)).signInAt.map((a) => a.url)).toEqual(["https://grow.lumen.example/api/mcp/sites", "https://grow.lumen.example/api/mcp/work"]);
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect((await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps)).signInAt).toEqual([{ label: "Work", url: `${HOST}/api/mcp/work` }]);
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    expect((await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps)).signInAt).toEqual([]);
  });

  it("hides every app while the switch is off, and still never lists one among keys", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    await storedConnection(w.control, NINA, LUMEN_US, "sites");
    await storedConnection(w.control, SAM, LUMEN_US, "sites");
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.apps).toBeNull();
    expect(s.everyoneApps).toBeNull();
    expect(s.yours.map((k) => k.title)).toEqual(["“Laptop”"]);
    expect(s.everyone?.rows).toEqual([]);
    const page = await listWorkKeys(await w.scope(PEOPLE.nina), deps);
    if (!page.ok) throw new Error(page.error);
    expect(page.value.apps).toBeNull();
    expect(page.value.everyone?.apps).toBeNull();
  });
});

describe("Disconnect", () => {
  it("revokes the connection, deletes its tokens and stops it at once on this instance", async () => {
    const { header, key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    await storedToken(w.control, key.id, "work");
    expect(await authenticateWorkKey(header, { controlDb: w.control, now: () => new Date(T0), account: async () => ({ disabled: false, tenantId: null, role: null }) }, { signIn: "sites" })).toMatchObject({ ok: true });
    expect(tokensOf(key.id)).toBe(2);
    const r = await revokeWorkKey(await w.scope(PEOPLE.nina), key.id, "not_needed", deps);
    expect(r).toMatchObject({ ok: true, value: { state: "revoked" } });
    expect(tokensOf(key.id)).toBe(0);
    expect(await getWorkKey(key.id, w.control)).toMatchObject({ revokedBy: NINA, revokedWhy: "not_needed", hash: "" });
    expect(await authenticateWorkKey(header, { controlDb: w.control, now: () => new Date(T0), account: async () => ({ disabled: false, tenantId: null, role: null }) }, { signIn: "sites" })).toMatchObject({ ok: false, error: "sign_in_ended" });
  });

  it("lets the same people disconnect as revoke: an owner anyone's, an admin their brand's, a member only their own", async () => {
    const sams = await storedConnection(w.control, SAM, LUMEN_US, "work");
    const leos = await storedConnection(w.control, LEO, LUMEN_EU, "sites");
    expect(await revokeWorkKey(await w.scope(PEOPLE.sam), leos.key.id, "not_needed", deps)).toMatchObject({ ok: false, error: "key_missing" });
    expect(tokensOf(leos.key.id)).toBe(1);
    expect(await revokeWorkKey(await w.scope(PEOPLE.leo), sams.key.id, "not_needed", deps)).toMatchObject({ ok: false, error: "key_missing" });
    expect(tokensOf(sams.key.id)).toBe(1);
    expect(await revokeWorkKey(await w.scope(PEOPLE.nina), sams.key.id, "not_needed", deps)).toMatchObject({ ok: true });
    expect(tokensOf(sams.key.id)).toBe(0);
  });

  it("deletes tokens left from a first Disconnect when it is asked again", async () => {
    const { key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    await revokeWorkKey(await w.scope(PEOPLE.nina), key.id, "not_needed", deps);
    await storedToken(w.control, key.id, "sites");
    expect(await revokeWorkKey(await w.scope(PEOPLE.nina), key.id, "not_needed", deps)).toMatchObject({ ok: true });
    expect(tokensOf(key.id)).toBe(0);
  });

  it("leaves a key's revoke as it was, with no tokens to delete", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    const made = await makeWorkKey(await w.scope(PEOPLE.nina), MakeWorkKeyBodySchema.parse({ name: "Laptop", app: "claude_code", sessions: false }), deps);
    if (!made.ok) throw new Error(made.error);
    expect(await revokeWorkKey(await w.scope(PEOPLE.nina), made.value.record.id, "lost", deps)).toMatchObject({ ok: true, value: { state: "revoked", revokedWhy: "lost" } });
  });
});
