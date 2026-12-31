import ts from "typescript";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { findTag, TAG_NAME } from "@/lib/sites/tagVerify";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetConnectionCaches } from "./connectionAuth";
import { createConnection } from "./keys";
import {
  lovableDeleteCode,
  lovableEveryoneCode,
  lovableHeadCode,
  lovableNewerCode,
  lovableOlderCode,
  lovableSharedCode,
  lovableSignInCode,
} from "./lovableCode";
import { LOVABLE_EDGE_FUNCTION, LOVABLE_SECRET } from "./lovableNames";
import { BatchRequestSchema, UserPatchSchema } from "./v2/contract";
import { handleBatch, handleDeleteUser, handlePatchUser } from "./v2/http";

// The code Lovable's AI is given (Work task 85), run as a Lovable app would run it: each file with what it
// imports replaced, and its calls answered by YouGrow's own API v2 handlers.

/** A person as Supabase's sign in gives them: the shared file's own Person. */
interface Person {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  created_at: string;
  user_metadata?: Record<string, unknown> | null;
}

const ORIGIN = "https://yougrow.test";
const SAM: Person = { id: "0b1c-sam", email: "sam@fernhill.test", created_at: "2026-12-06T10:15:00.123456+00:00", user_metadata: { full_name: "Sam Fern" } };
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };

type Exports = Record<string, (...args: never[]) => Promise<never>>;

/** Runs one file: TypeScript to a CommonJS module, with its imports and the names its host gives it handed in. */
function run(code: string, modules: Record<string, unknown> = {}, host: Record<string, unknown> = {}): Exports {
  const { outputText, diagnostics } = ts.transpileModule(code, {
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  expect(diagnostics?.map((d) => d.messageText)).toEqual([]);
  const exports: Exports = {};
  const load = (id: string) => {
    if (!Object.hasOwn(modules, id)) throw new Error(`imports ${id}`);
    return modules[id];
  };
  new Function("exports", "require", ...Object.keys(host), outputText)(exports, load, ...Object.values(host));
  return exports;
}

/** TanStack Start's createServerFn, as far as the code uses it: middleware gives the context, the call only `data`. */
const createServerFn = () => {
  let guards: Array<() => Promise<object>> = [];
  const builder = {
    middleware: (m: typeof guards) => ((guards = m), builder),
    handler: (h: (a: { context: object; data: unknown }) => Promise<unknown>) => async (call?: { data?: unknown }) => {
      let context = {};
      for (const guard of guards) context = { ...context, ...(await guard()) };
      return h({ context, data: call?.data });
    },
  };
  return builder;
};

/** One brand's product in YouGrow, and `fetch` answered by its API. `edit` changes the shared file as Lovable's AI would. */
async function yougrow(edit: (code: string) => string = (code) => code, host: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  seedBrand(db, ctx.tenantId, { region: ctx.region });
  const { connection, secret } = await createConnection(ctx, { name: "Fernhill Plant Care", kind: "custom" }, db);
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith(`${ORIGIN}/api/v2/users/`)).toBe(true);
    const path = url.slice(`${ORIGIN}/api/v2/users/`.length);
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const req = new Request(url, { method: init.method, headers: init.headers, body: init.body as string | undefined });
    if (path === "batch") return handleBatch(req, { db });
    return init.method === "DELETE" ? handleDeleteUser(req, decodeURIComponent(path), { db }) : handlePatchUser(req, decodeURIComponent(path), { db });
  });
  const shared = run(edit(lovableSharedCode({ origin: ORIGIN, keyId: connection.keyId })), {}, { fetch, ...host });
  const users = () => forTenant(ctx, db).productUsers.find({ limit: 1000 });
  return { db, connection, secret, calls, fetch, shared, users };
}

/** Supabase's list of an app's people, from a sign in server that gives at most 300 a page however many are asked for. */
const listUsersOf = (people: Person[]) =>
  vi.fn(async ({ page, perPage }: { page: number; perPage: number }) => {
    const size = Math.min(perPage, 300);
    return { data: { users: people.slice((page - 1) * size, page * size) }, error: null as Error | null };
  });

/** A newer app: `signedIn` is who the app's own server check says is calling, or null. */
function newerApp(shared: Exports, signedIn: Person | null, listUsers = listUsersOf([])) {
  const requireSupabaseAuth = async () => {
    if (!signedIn) throw new Error("Unauthorized: No authorization header provided");
    return { userId: signedIn.id, supabase: { auth: { getUser: async () => ({ data: { user: signedIn } }) } } };
  };
  const modules = {
    "@tanstack/react-start": { createServerFn },
    "@/integrations/supabase/auth-middleware": { requireSupabaseAuth },
    "@/integrations/supabase/client.server": { supabaseAdmin: { auth: { admin: { listUsers } } } },
    "./yougrow.server": shared,
  };
  return (code: string) => run(code, modules);
}

/** The keys Supabase gives an edge function: the older kind, which it retires in 2027, and the newer, each a JSON dictionary. */
const OLDER_KEYS = { SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
const NEWER_KEYS = { SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_1"}', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_1"}' };

/** An older app's edge function: `people` are the tokens its sign in knows, and `used` hears each key it opens the app with. */
function edgeFunction(
  code: string,
  shared: Exports,
  secret: string | null,
  people: Record<string, Person>,
  listUsers = listUsersOf([]),
  keys: Record<string, string> = OLDER_KEYS,
  used: string[] = [],
) {
  let handler: (req: Request) => Promise<Response> = async () => new Response(null, { status: 500 });
  const env: Record<string, string | undefined> = { SUPABASE_URL: "https://db.example.com", ...keys, [LOVABLE_SECRET]: secret ?? undefined };
  const createClient = (_url: string, key: string) => {
    if (!key) throw new Error("supabaseKey is required.");
    used.push(key);
    return {
      auth: {
        getUser: async (token: string) => ({ data: { user: Object.hasOwn(people, token) ? people[token] : null } }),
        admin: { listUsers: ["service", "sb_secret_1"].includes(key) ? listUsers : async () => ({ data: { users: [] }, error: new Error("not allowed") }) },
      },
    };
  };
  run(
    code,
    { "npm:@supabase/supabase-js@2": { createClient }, "../_shared/yougrow.ts": shared },
    { Deno: { serve: (h: typeof handler) => void (handler = h), env: { get: (name: string) => env[name] } } },
  );
  return (token: string | null, body?: unknown, init: RequestInit = {}) =>
    handler(new Request(`https://db.example.com/functions/v1/${LOVABLE_EDGE_FUNCTION}`, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body), ...init }));
}

let logged: string[];
beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  vi.stubEnv("API_V2_ENABLED", "true");
  __resetConnectionCaches();
  __resetRateLimitState();
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The function on each stack, as the app's page calls it, with `signedIn` signed in. */
const STACKS = {
  "a newer app": (w: Awaited<ReturnType<typeof yougrow>>, signedIn: Person | null, secret: string | null = w.secret) => {
    vi.stubEnv(LOVABLE_SECRET, secret ?? undefined);
    const app = newerApp(w.shared, signedIn)(lovableNewerCode()) as unknown as { sendToYouGrow: (call?: unknown) => Promise<{ ok: boolean }> };
    return (sent?: unknown) => app.sendToYouGrow(sent === undefined ? undefined : { data: sent }).catch(() => "refused" as const);
  },
  "an older app": (w: Awaited<ReturnType<typeof yougrow>>, signedIn: Person | null, secret: string | null = w.secret) => {
    const call = edgeFunction(lovableOlderCode(), w.shared, secret, signedIn ? { "their-token": signedIn } : {});
    return async (sent?: unknown) => {
      const res = await call(signedIn ? "their-token" : "anon", sent);
      return res.status === 401 ? ("refused" as const) : ((await res.json()) as { ok: boolean });
    };
  },
};

describe.each(Object.entries(STACKS))("the function in %s", (_name, stack) => {
  it("sends the signed in person, with their real sign up date and only what our API takes", async () => {
    const w = await yougrow();
    expect(await stack(w, SAM)()).toEqual({ ok: true });
    expect(w.calls).toEqual([{ method: "PATCH", path: SAM.id, body: { signedUpAt: "2026-12-06T10:15:00.123Z", email: "sam@fernhill.test", firstName: "Sam", updatedAt: expect.any(String) } }]);
    expect(UserPatchSchema.safeParse(w.calls[0]!.body).success).toBe(true);
    expect(await w.users()).toMatchObject([{ externalUserId: SAM.id, email: "sam@fernhill.test", firstName: "Sam", signedUpAt: "2026-12-06T10:15:00.123Z" }]);
    expect(logged).toEqual([]);
  });

  it("makes one person of two sign ins", async () => {
    const w = await yougrow();
    const call = stack(w, SAM);
    await call();
    await call();
    expect(await w.users()).toHaveLength(1);
  });

  it("sends nothing with no one signed in", async () => {
    const w = await yougrow();
    expect(await stack(w, null)()).toBe("refused");
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it("never takes a person from the call, only from the app's own sign in", async () => {
    const w = await yougrow();
    const someoneElse = { id: "someone_else", userId: "someone_else", email: "else@fernhill.test", user: { id: "someone_else" } };
    expect(await stack(w, SAM)(someoneElse)).toEqual({ ok: true });
    expect((await w.users()).map((u) => u.externalUserId)).toEqual([SAM.id]);
    expect(await stack(w, null)(someoneElse)).toBe("refused");
    expect(w.fetch).toHaveBeenCalledTimes(1);
  });

  it("answers ok false, and breaks nothing, with a wrong secret, no secret or YouGrow away, and logs no one's details", async () => {
    const w = await yougrow();
    expect(await stack(w, SAM, "ygs_not_this_one")()).toEqual({ ok: false });
    expect(await stack(w, SAM, null)()).toEqual({ ok: false });
    w.fetch.mockRejectedValueOnce(new Error("The operation was aborted due to timeout"));
    expect(await stack(w, SAM)()).toEqual({ ok: false });
    expect(logged).toHaveLength(3);
    expect(logged[0]).toMatch(/^YouGrow 401 /);
    expect(logged[1]).toBe(`YouGrow ${LOVABLE_SECRET} is not set`);
    for (const line of logged) for (const theirs of ["sam@fernhill.test", "Sam", "ygs_"]) expect(line).not.toContain(theirs);
    expect(await w.users()).toEqual([]);
  });

  it("leaves out a guest with no email and the made up people of a draft, and sends a person with no name", async () => {
    const w = await yougrow();
    expect(await stack(w, { id: "guest", created_at: SAM.created_at })()).toEqual({ ok: false });
    // Lovable signs its owner in to a draft as a new Demo User each time, and a draft can hold the live secret. It has a
    // second made up account too, and any the owner asked for.
    for (const email of ["demo@example.com", "admin@example.com", "Member@Example.org"]) {
      expect(await stack(w, { ...SAM, id: "draft-1", email, user_metadata: { full_name: "Demo User" } })(), email).toEqual({ ok: false });
    }
    expect(w.fetch).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
    expect(await stack(w, { ...SAM, email: "sam@example.company", user_metadata: null })()).toEqual({ ok: true });
    expect(w.calls[0]!.body).not.toHaveProperty("firstName");
  });

  it("leaves what YouGrow already knows alone when the app doesn't know it: a name, and an answer about marketing email", async () => {
    // The guide's own line, with where this app keeps the answer.
    const w = await yougrow((code) => {
      const line = '// consent: marketingOk == null ? undefined : marketingOk ? "consent" : "none",';
      expect(code).toContain(line);
      return code.replace(line, line.slice(3)).replace("  return {\n    signedUpAt", "  const marketingOk = person.user_metadata?.marketing_ok;\n  return {\n    signedUpAt");
    });
    // A moved person, whom the app before this one sent with their name and its own basis for marketing email.
    const before = new Request(`${ORIGIN}/api/v2/users/${SAM.id}`, {
      method: "PATCH",
      headers: { authorization: `Basic ${btoa(`${w.connection.keyId}:${w.secret}`)}`, "content-type": "application/json" },
      body: JSON.stringify({ email: SAM.email, firstName: "Sam", consent: "soft_opt_in" }),
    });
    expect((await handlePatchUser(before, SAM.id, { db: w.db })).status).toBe(200);
    const held = async () => (await w.users()).map((u) => [u.firstName, u.consent?.basis]);
    const send = (user_metadata: Record<string, unknown> | null) => stack(w, { ...SAM, user_metadata })();
    expect(await send(null)).toEqual({ ok: true });
    expect(await held()).toEqual([["Sam", "soft_opt_in"]]);
    const everyone = w.shared.sendEveryone as unknown as (secret: string, list: (page: number) => Promise<Person[]>) => Promise<{ sent: number }>;
    expect(await everyone(w.secret, async (page) => (page === 1 ? [{ ...SAM, user_metadata: null, email_confirmed_at: SAM.created_at }] : []))).toMatchObject({ sent: 1 });
    expect(await held()).toEqual([["Sam", "soft_opt_in"]]);
    // Once asked, their own answer counts.
    await send({ marketing_ok: false });
    expect(await held()).toEqual([["Sam", "none"]]);
    await send({ marketing_ok: true });
    expect(await held()).toEqual([["Sam", "consent"]]);
  });

  it("takes a name only when it is text: people can write their own metadata", async () => {
    const w = await yougrow();
    for (const [user_metadata, firstName] of [
      [{ full_name: 7, name: "Robin Moss" }, "Robin"],
      [{ full_name: "  ", name: " Ada  Reed " }, "Ada"],
      [{ full_name: { en: "Kim" }, name: ["Kim"] }, undefined],
    ] as const) {
      expect(await stack(w, { ...SAM, user_metadata })()).toEqual({ ok: true });
      expect((w.calls.at(-1)!.body as { firstName?: string }).firstName).toBe(firstName);
    }
    expect(logged).toEqual([]);
  });
});

describe("an older app's functions, called from the browser", () => {
  it("allow whichever headers this app's Supabase client asks to send, before anyone is signed in", async () => {
    const w = await yougrow();
    for (const code of [lovableOlderCode(), lovableEveryoneCode("older")]) {
      const call = edgeFunction(code, w.shared, w.secret, {});
      const ask = "authorization,x-client-info,apikey,content-type,x-supabase-client-platform,traceparent";
      const preflight = await call(null, undefined, { method: "OPTIONS", headers: { "Access-Control-Request-Headers": ask } });
      expect(preflight.status).toBe(200);
      expect(preflight.headers.get("Access-Control-Allow-Headers")).toBe(ask);
      expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
      // The page can read a refusal too.
      expect((await call("anon")).headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
    expect(w.fetch).not.toHaveBeenCalled();
  });
});

describe("an older app's functions, as Supabase changes its keys", () => {
  const OWNER: Person = { ...SAM, id: "owner-1", email: "owner@fernhill.test", email_confirmed_at: SAM.created_at };

  it.each([
    ["only the older ones", OLDER_KEYS, ["anon", "service"]],
    ["both", { ...OLDER_KEYS, ...NEWER_KEYS }, ["sb_publishable_1", "sb_secret_1"]],
    ["only the newer ones, once the older are gone", NEWER_KEYS, ["sb_publishable_1", "sb_secret_1"]],
    ["the newer names with no key in them", { ...OLDER_KEYS, SUPABASE_PUBLISHABLE_KEYS: "{}", SUPABASE_SECRET_KEYS: "" }, ["anon", "service"]],
    // Supabase's own compose file, on a copy that hasn't made the newer keys yet.
    ["the newer names with an empty key", { ...OLDER_KEYS, SUPABASE_PUBLISHABLE_KEYS: '{"default":""}', SUPABASE_SECRET_KEYS: '{"default":""}' }, ["anon", "service"]],
    // Changed for one with a name of its own, the first one deleted and the older kind turned off.
    ["a newer key by another name", { SUPABASE_PUBLISHABLE_KEYS: '{"web":"sb_publishable_1"}', SUPABASE_SECRET_KEYS: '{"server":"sb_secret_1"}' }, ["sb_publishable_1", "sb_secret_1"]],
  ])("open the app with the right key when it has %s", async (_name, keys, expected) => {
    const w = await yougrow();
    const used: string[] = [];
    const send = edgeFunction(lovableOlderCode(), w.shared, w.secret, { "their-token": SAM }, undefined, keys, used);
    expect(await (await send("their-token")).json()).toEqual({ ok: true });
    expect((await send("anon")).status).toBe(401);
    const code = lovableEveryoneCode("older").replace("YOUR_USER_ID", OWNER.id);
    const everyone = edgeFunction(code, w.shared, w.secret, { "their-token": OWNER }, listUsersOf([OWNER, SAM]), keys, used);
    expect(await (await everyone("their-token")).json()).toMatchObject({ sent: 1, failed: 0, leftOut: 1 });
    expect([...new Set(used)]).toEqual(expected);
    expect(logged).toEqual([]);
  });
});

describe("the people a Lovable app already has", () => {
  const joined = "2026-11-02T08:30:00Z";
  const OWNER: Person = { id: "owner-1", email: "owner@fernhill.test", email_confirmed_at: joined, created_at: joined };
  // 700 people: some guests with no email, some who never confirmed the address they gave.
  const everyone: Person[] = [
    OWNER,
    ...Array.from({ length: 699 }, (_, i) => ({ id: `usr_${i}`, email: i % 100 === 7 ? null : `p${i}@fernhill.test`, email_confirmed_at: i % 100 === 8 ? null : joined, created_at: joined })),
  ];
  const mine = (code: string) => {
    expect(code).toContain('const OWNER_ID = "YOUR_USER_ID";');
    return code.replace("YOUR_USER_ID", OWNER.id);
  };
  type Answer = { sent: number; failed: number; leftOut: number } | "refused" | "broke";

  const stacks: Record<string, (w: Awaited<ReturnType<typeof yougrow>>, caller: Person | null, list?: ReturnType<typeof listUsersOf>, code?: (c: string) => string) => () => Promise<Answer>> = {
    "a newer app": (w, caller, list = listUsersOf(everyone), code = mine) => {
      vi.stubEnv(LOVABLE_SECRET, w.secret);
      const app = newerApp(w.shared, caller, list)(`${lovableNewerCode()}\n${code(lovableEveryoneCode("newer"))}`) as unknown as { sendEveryoneToYouGrow: () => Promise<Answer> };
      return () => app.sendEveryoneToYouGrow().catch((e: Error) => (/owner|Unauthorized/.test(e.message) ? "refused" : "broke"));
    },
    "an older app": (w, caller, list = listUsersOf(everyone), code = mine) => {
      const call = edgeFunction(code(lovableEveryoneCode("older")), w.shared, w.secret, caller ? { "their-token": caller } : {}, list);
      return async () => {
        const res = await call(caller ? "their-token" : null);
        return res.status === 403 ? "refused" : res.ok ? ((await res.json()) as Answer) : "broke";
      };
    },
  };

  it.each(Object.entries(stacks))("are all sent from %s, in our API's batches, with their real sign up dates", async (_name, stack) => {
    const w = await yougrow();
    const reachable = everyone.filter((p) => p.email && p.email_confirmed_at);
    expect(everyone.length - reachable.length).toBe(14);
    // Its owner can check it: the three come to the number of people in Lovable's own list.
    expect(await stack(w, OWNER)()).toEqual({ sent: reachable.length, failed: 0, leftOut: 14 });
    for (const c of w.calls) {
      const users = BatchRequestSchema.parse(c.body).users as Array<Record<string, unknown>>;
      for (const { userId, ...patch } of users) expect(UserPatchSchema.safeParse(patch).success, String(userId)).toBe(true);
    }
    const kept = await w.users();
    expect(kept.map((u) => u.externalUserId).sort()).toEqual(reachable.map((p) => p.id).sort());
    expect(kept.find((u) => u.externalUserId === "usr_0")).toMatchObject({ email: "p0@fernhill.test", signedUpAt: "2026-11-02T08:30:00.000Z" });
  }, 20_000);

  it.each(Object.entries(stacks))("are sent from %s by its owner only, and by no one until the owner's id is in it", async (_name, stack) => {
    const w = await yougrow();
    for (const caller of [SAM, null]) expect(await stack(w, caller)()).toBe("refused");
    expect(await stack(w, OWNER, undefined, (code) => code)()).toBe("refused");
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it.each(Object.entries(stacks))("say it broke in %s when the app can't list them", async (_name, stack) => {
    const w = await yougrow();
    const list = listUsersOf(everyone).mockResolvedValue({ data: { users: [] }, error: new Error("not allowed") });
    expect(await stack(w, OWNER, list)()).toBe("broke");
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it.each(Object.entries(stacks))("are counted as failed from %s when a call fails, and the rest still go", async (_name, stack) => {
    const w = await yougrow();
    const reachable = everyone.filter((p) => p.email && p.email_confirmed_at).length;
    w.fetch.mockRejectedValueOnce(new Error("The operation was aborted due to timeout"));
    expect(await stack(w, OWNER)()).toEqual({ sent: reachable - 100, failed: 100, leftOut: 14 });
    expect(logged).toEqual(["YouGrow The operation was aborted due to timeout"]);
  }, 20_000);

  it.each(Object.entries(stacks))("stop after the first page from %s when nothing gets through", async (_name, stack) => {
    const w = await yougrow();
    const list = listUsersOf(everyone);
    w.fetch.mockRejectedValue(new Error("offline"));
    const answer = (await stack(w, OWNER, list)()) as { sent: number; failed: number };
    expect(answer.sent).toBe(0);
    expect(answer.failed).toBeGreaterThan(0);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("are all sent when one of them has a name that isn't text, or an address YouGrow can't use", async () => {
    const w = await yougrow();
    const people: Person[] = [
      OWNER,
      { ...OWNER, id: "odd-name", email: "odd@fernhill.test", user_metadata: { full_name: 7 } },
      { ...OWNER, id: "odd-address", email: "robin at fernhill.test" },
      { ...OWNER, id: "last", email: "last@fernhill.test" },
    ];
    expect(await stacks["a newer app"]!(w, OWNER, listUsersOf(people))()).toEqual({ sent: 4, failed: 0, leftOut: 0 });
    const kept = await w.users();
    expect(kept.map((u) => u.externalUserId).sort()).toEqual(["last", "odd-address", "odd-name", OWNER.id]);
    expect(kept.find((u) => u.externalUserId === "odd-address")?.email ?? null).toBeNull();
  });

  it("are nearly all left out, and counted, in an app just moved here: they confirm their email when they next sign in", async () => {
    const w = await yougrow();
    const moved = Array.from({ length: 5 }, (_, i): Person => ({ id: `moved_${i}`, email: `moved${i}@fernhill.test`, email_confirmed_at: null, created_at: joined }));
    expect(await stacks["a newer app"]!(w, OWNER, listUsersOf([OWNER, ...moved]))()).toEqual({ sent: 1, failed: 0, leftOut: 5 });
  });

  it("say why in the log, with no one's details, when YouGrow refuses someone", async () => {
    // A step id YouGrow doesn't take, as an edited stateOf might send for one person.
    const w = await yougrow((code) => code.replace("updatedAt:", 'steps: person.id === "odd" ? { "Not An Id": "2026-12-06T10:15:00Z" } : {},\n    updatedAt:'));
    const people: Person[] = [OWNER, { ...OWNER, id: "odd", email: "odd@fernhill.test" }];
    expect(await stacks["a newer app"]!(w, OWNER, listUsersOf(people))()).toEqual({ sent: 1, failed: 1, leftOut: 0 });
    expect(logged).toEqual([expect.stringMatching(/^YouGrow \[\{"index":1,"userId":"odd","status":"failed"/)]);
    expect(logged[0]).not.toContain("odd@fernhill.test");
  });

  it("never read for ever: a list that ignores the page stops", async () => {
    const w = await yougrow();
    const same = vi.fn(async () => ({ data: { users: [{ ...OWNER, email: null }] }, error: null as Error | null }));
    expect(await stacks["a newer app"]!(w, OWNER, same)()).toEqual({ sent: 0, failed: 0, leftOut: 100 });
    expect(same).toHaveBeenCalledTimes(100);
  });
});

describe("a product's own steps and facts, read from the app's database", () => {
  const steps = { first_plant: "2026-12-07T09:00:00.000Z" };
  const edit = (code: string) => code.replace("updatedAt:", "steps: await stepsOf(person.id),\n    updatedAt:");

  it("go with one person and with everyone, waited for in both", async () => {
    const w = await yougrow(edit, { stepsOf: async () => steps });
    expect(await STACKS["a newer app"](w, SAM)()).toEqual({ ok: true });
    expect(w.calls.at(-1)!.body).toMatchObject({ email: SAM.email, steps });
    const sendEveryone = w.shared.sendEveryone as unknown as (secret: string, list: (page: number) => Promise<Person[]>) => Promise<unknown>;
    expect(await sendEveryone(w.secret, async (page) => (page === 1 ? [{ ...SAM, email_confirmed_at: SAM.created_at }] : []))).toEqual({ sent: 1, failed: 0, leftOut: 0 });
    expect(w.calls.at(-1)!.body).toMatchObject({ users: [{ userId: SAM.id, email: SAM.email, steps }] });
  });

  it("never break a sign in when the database can't be read", async () => {
    const w = await yougrow(edit, {
      stepsOf: async () => {
        throw new Error("permission denied for table plants");
      },
    });
    expect(await STACKS["a newer app"](w, SAM)()).toEqual({ ok: false });
    expect(logged).toEqual(["YouGrow permission denied for table plants"]);
  });
});

describe("erasing a person", () => {
  it("erases them in YouGrow just before the app deletes them, and stops the app there when it can't", async () => {
    const w = await yougrow();
    await STACKS["a newer app"](w, SAM)();
    const removePerson = w.shared.removePerson as unknown as (secret: string | undefined, id: string) => Promise<void>;
    w.fetch.mockRejectedValueOnce(new Error("offline"));
    await expect(removePerson(w.secret, SAM.id)).rejects.toThrow("offline");
    await expect(removePerson(undefined, SAM.id)).rejects.toThrow(LOVABLE_SECRET);
    expect((await w.users()).filter((u) => u.email)).toHaveLength(1);
    await removePerson(w.secret, SAM.id);
    expect(w.calls.at(-1)).toEqual({ method: "DELETE", path: SAM.id, body: undefined });
    expect((await w.users()).filter((u) => u.email)).toEqual([]);
    expect(lovableDeleteCode()).toMatch(/^\/\/ Just before this app deletes the account.*\nawait removePerson\(/);
  });

  it("waits longer for an erase than for a send: one took 8 seconds on 31 December 2026", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const w = await yougrow();
    await STACKS["a newer app"](w, SAM)();
    expect(timeout.mock.calls.at(-1)).toEqual([10_000]);
    await (w.shared.removePerson as unknown as (secret: string, id: string) => Promise<void>)(w.secret, SAM.id);
    expect(timeout.mock.calls.at(-1)).toEqual([30_000]);
    await (w.shared.sendEveryone as unknown as (secret: string, list: (page: number) => Promise<Person[]>) => Promise<unknown>)(w.secret, async (page) => (page === 1 ? [{ ...SAM, email_confirmed_at: SAM.created_at }] : []));
    expect(timeout.mock.calls.at(-1)).toEqual([60_000]);
  });

  it("lets them come back with their first sign up date when the app then keeps them", async () => {
    const w = await yougrow();
    const send = STACKS["a newer app"](w, SAM);
    await send();
    await (w.shared.removePerson as unknown as (secret: string, id: string) => Promise<void>)(w.secret, SAM.id);
    await new Promise((r) => setTimeout(r, 5)); // a write as old as the erasure is ignored
    expect(await send()).toEqual({ ok: true });
    expect((await w.users()).filter((u) => u.email)).toMatchObject([{ externalUserId: SAM.id, signedUpAt: "2026-12-06T10:15:00.123Z" }]);
  });
});

describe("the call in the app", () => {
  /** One page load: the wrapper component runs, and Supabase tells it about sign ins. It is given no storage: a browser may refuse it. */
  function pageLoad(send: () => Promise<{ ok: boolean }>) {
    let listener: (event: string, session: { user: { id: string } } | null) => void = () => {};
    let stopped = false;
    const auth = { onAuthStateChange: (l: typeof listener) => ((listener = l), { data: { subscription: { unsubscribe: () => void (stopped = true) } } }) };
    let stop = () => {};
    run(lovableSignInCode(), {}, {
      useEffect: (effect: () => () => void) => void (stop = effect()),
      supabase: { auth },
      sendToYouGrow: send,
      setTimeout: globalThis.setTimeout,
    });
    return { event: (name: string, id: string | null = SAM.id) => listener(name, id ? { user: { id } } : null), stop: () => stop(), stopped: () => stopped };
  }
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("sends after a sign in, once, and never inside Supabase's own callback", async () => {
    const send = vi.fn(async () => ({ ok: true }));
    const t = pageLoad(send);
    t.event("INITIAL_SESSION", null); // no one is signed in yet
    for (const other of ["TOKEN_REFRESHED", "USER_UPDATED", "PASSWORD_RECOVERY"]) t.event(other);
    t.event("SIGNED_OUT", null);
    await vi.runAllTimersAsync();
    expect(send).not.toHaveBeenCalled();
    t.event("SIGNED_IN");
    expect(send).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
    t.event("SIGNED_IN"); // the tab woke up
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
    t.event("SIGNED_IN", "someone-else"); // another person on the same browser
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(2);
    t.stop();
    expect(t.stopped()).toBe(true);
  });

  it("sends someone who opens the app already signed in, once each time the page loads", async () => {
    // What an app hears that starts listening after Supabase read a confirm link, or after the page changed as they signed in.
    const send = vi.fn(async () => ({ ok: true }));
    const first = pageLoad(send);
    first.event("INITIAL_SESSION");
    first.event("SIGNED_IN"); // and both, when it was listening in time
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
    pageLoad(send).event("INITIAL_SESSION");
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("tries again at the next event after a call that failed", async () => {
    const send = vi.fn<() => Promise<{ ok: boolean }>>().mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ok: true });
    const t = pageLoad(send);
    for (let i = 0; i < 4; i += 1) {
      t.event("SIGNED_IN");
      await vi.runAllTimersAsync();
    }
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe("the head of every page", () => {
  const TOKEN = "0123456789abcdef0123456789abcdef";
  const o = { script: `${ORIGIN}/sites.js`, tag: { name: TAG_NAME, content: TOKEN } };

  it("gives a newer app's root route the script and the tag, as an object its head() may return", () => {
    const head = new Function(`return ({ ${lovableHeadCode("newer", o)} }).head();`)() as unknown;
    expect(head).toEqual({ meta: [{ name: TAG_NAME, content: TOKEN }], scripts: [{ src: `${ORIGIN}/sites.js`, defer: true }] });
    expect(new Function(`return ({ ${lovableHeadCode("newer", { script: o.script })} }).head();`)()).toEqual({ scripts: [{ src: `${ORIGIN}/sites.js`, defer: true }] });
  });

  it("links the brand's look, once one is picked, in either app's head", () => {
    const css = `${ORIGIN}/looks/ten_fernhill/look.css`;
    const newer = new Function(`return ({ ${lovableHeadCode("newer", { script: o.script, css })} }).head();`)() as unknown;
    expect(newer).toEqual({ links: [{ rel: "stylesheet", href: css }], scripts: [{ src: o.script, defer: true }] });
    expect(lovableHeadCode("older", { script: o.script, css })).toBe(`<link rel="stylesheet" href="${css}">\n<script src="${o.script}" defer></script>`);
    for (const stack of ["newer", "older"] as const) expect(lovableHeadCode(stack, { script: o.script, css: null })).not.toContain("stylesheet");
  });

  it("puts the tag where our check looks: in the head of the page as each stack sends it", () => {
    // What @tanstack/react-router 1.170 sends for a root route with that head().
    const newer = `<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/><title>Fernhill Plants</title><meta name="${TAG_NAME}" content="${TOKEN}"/><script src="${ORIGIN}/sites.js" defer=""></script></head><body><!--$--><main><yg-waitlist page-key="ygp_fernhill"></yg-waitlist></main><!--/$--></body></html>`;
    const older = `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Fernhill Plants</title>${lovableHeadCode("older", o)}</head><body><div id="root"></div></body></html>`;
    expect(findTag(newer, TOKEN)).toBe("found");
    expect(findTag(older, TOKEN)).toBe("found");
    expect(lovableHeadCode("older", { script: o.script })).toBe(`<script src="${ORIGIN}/sites.js" defer></script>`);
  });
});

describe("the Lovable code as text", () => {
  const all = [lovableSharedCode({ origin: ORIGIN, keyId: "ygk_fernhill" }), lovableNewerCode(), lovableOlderCode(), lovableSignInCode(), lovableEveryoneCode("newer"), lovableEveryoneCode("older"), lovableDeleteCode()];

  it("holds no secret, only its name, which Lovable accepts", () => {
    for (const code of all) expect(code).not.toMatch(/ygs_|secret\s*[:=]\s*"[^"]+"/);
    expect(LOVABLE_SECRET).not.toMatch(/^(VITE_|SUPABASE_|LOVABLE_)/);
    expect(LOVABLE_SECRET).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });

  it("reads the secret on the server, when the function runs, and never where the browser gets the file", () => {
    // Lovable ships *.functions.ts to the browser with each handler taken out: nothing outside one may read the secret.
    const newer = lovableNewerCode();
    expect(newer.indexOf(`process.env.${LOVABLE_SECRET}`)).toBeGreaterThan(newer.indexOf(".handler("));
    expect(newer).toContain('await import("./yougrow.server")');
    expect(newer).not.toMatch(/^import .*yougrow\.server/m);
    expect(lovableSignInCode()).not.toContain(LOVABLE_SECRET);
  });
});
