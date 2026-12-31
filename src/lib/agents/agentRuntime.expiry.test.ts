import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): a new chat asks for its ttl, its expiry is set through the
// sessions REST API when the create's answer doesn't show it, and a chat that can't get one is
// never used. Fetch and the token are mocked: nothing reaches Google.

vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    async getAccessToken() {
      return "tok";
    }
  },
}));

const { createAgentSession, agentErrorCode, agentEngineName, agentSessionOpen, compositeUserId, deleteAgentSession, isTransientAgentError, listAgentSessionTimes, listBrandChats, setAgentSessionExpiry, MAX_SESSION_PAGES, SESSIONS_RETRY_DELAYS_MS } = await import("./agentRuntime");

const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const DAY = 86_400_000;
const SESSION_URL = "https://us-central1-aiplatform.googleapis.com/v1beta1/projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/7001?updateMask=expireTime";
const USER = "ten_A_usr_1";

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

/** A fake engine: each class method and the PATCH answer as the scenario says. */
function engine(answers: {
  createWithTtl?: () => Response;
  createPlain?: () => Response;
  patch?: () => Response;
  remove?: () => Response;
}) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, body });
    if (method === "PATCH") return (answers.patch ?? (() => Response.json({ name: "s", expireTime: "x" })))();
    const input_ = (body?.input ?? {}) as Record<string, unknown>;
    if (body?.class_method === "async_create_session") {
      if ("ttl" in input_) return (answers.createWithTtl ?? (() => Response.json({ output: { id: "7001", user_id: USER, state: {}, events: [] } })))();
      return (answers.createPlain ?? (() => Response.json({ output: { id: "7001", user_id: USER, state: {}, events: [] } })))();
    }
    if (body?.class_method === "async_delete_session") return (answers.remove ?? (() => Response.json({ output: null })))();
    return new Response("unexpected", { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const creates = (calls: Call[]) => calls.filter((c) => c.body?.class_method === "async_create_session").map((c) => c.body!.input);
const patches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH");
const logged = (spy: ReturnType<typeof vi.spyOn>) => JSON.stringify(spy.mock.calls);

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj-test");
  vi.stubEnv("ROOT_AGENT_RESOURCE_ID", "4242");
  vi.stubEnv("ROOT_AGENT_LOCATION", "us-central1");
  vi.stubEnv("VIZZY_CHAT_DAYS", "");
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("with the switch off", () => {
  it("makes a chat as before: no ttl and no PATCH", async () => {
    const calls = engine({});
    expect(await createAgentSession(USER)).toBe("7001");
    expect(creates(calls)).toEqual([{ user_id: USER }]);
    expect(patches(calls)).toEqual([]);
  });

  it("still answers null when the engine names no session, as before", async () => {
    engine({ createPlain: () => Response.json({ output: {} }) });
    expect(await createAgentSession(USER)).toBeNull();
  });
});

describe("with the switch on", () => {
  beforeEach(() => vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true"));

  it("asks for a ttl of 180 days, then sets the expiry the answer doesn't show", async () => {
    const calls = engine({});
    expect(await createAgentSession(USER)).toBe("7001");
    expect(creates(calls)).toEqual([{ user_id: USER, ttl: "15552000s" }]);
    expect(patches(calls)).toHaveLength(1);
    expect(patches(calls)[0]!.url).toBe(SESSION_URL);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: new Date(NOW + 180 * DAY).toISOString() });
  });

  it("follows VIZZY_CHAT_DAYS", async () => {
    vi.stubEnv("VIZZY_CHAT_DAYS", "30");
    const calls = engine({});
    await createAgentSession(USER);
    expect(creates(calls)).toEqual([{ user_id: USER, ttl: "2592000s" }]);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: "2026-12-31T10:00:00.000Z" });
  });

  it("keeps a one day chat past Google's 24 hour minimum while the clock moves during the create", async () => {
    vi.stubEnv("VIZZY_CHAT_DAYS", "1");
    const created = () => {
      // The create takes 3 seconds: Google's 24 hours count from when it made the session.
      vi.setSystemTime(NOW + 3000);
      return Response.json({ output: { id: "7001" } });
    };
    const calls = engine({ createWithTtl: created });
    expect(await createAgentSession(USER)).toBe("7001");
    expect(creates(calls)).toEqual([{ user_id: USER, ttl: "86400s" }]);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: new Date(NOW + 3000 + DAY + 5 * 60 * 1000).toISOString() });
    expect(logged(warn)).not.toContain("unconfirmed");
  });

  it("still counts a longer chat from before the create, however long the create takes", async () => {
    const calls = engine({
      createWithTtl: () => {
        vi.setSystemTime(NOW + 3000);
        return Response.json({ output: { id: "7001" } });
      },
    });
    await createAgentSession(USER);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: new Date(NOW + 180 * DAY).toISOString() });
  });

  it("sends no PATCH when the answer already shows the right expiry", async () => {
    const calls = engine({ createWithTtl: () => Response.json({ output: { id: "7001", expireTime: new Date(NOW + 180 * DAY - 2000).toISOString() } }) });
    expect(await createAgentSession(USER)).toBe("7001");
    expect(patches(calls)).toEqual([]);
  });

  it("sets the expiry when the answer shows one even a moment later than wanted", async () => {
    const calls = engine({ createWithTtl: () => Response.json({ output: { id: "7001", expireTime: new Date(NOW + 180 * DAY + 2000).toISOString() } }) });
    await createAgentSession(USER);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: new Date(NOW + 180 * DAY).toISOString() });
  });

  it("fails straight away on a rate limit or an engine that isn't answering, without a second create", async () => {
    const transient = [
      () => new Response("Too many requests", { status: 429 }),
      () => new Response("down", { status: 503 }),
      () => new Response("gateway", { status: 504 }),
      () => new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 500 }),
      () => new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 500 }),
    ];
    for (const answer of transient) {
      const calls = engine({ createWithTtl: answer });
      await expect(createAgentSession(USER)).rejects.toThrow(/^agent_runtime_async_create_session_\d{3}/);
      expect(creates(calls)).toEqual([{ user_id: USER, ttl: "15552000s" }]);
      expect(patches(calls)).toEqual([]);
    }
    expect(logged(warn)).not.toContain("refused");
  });

  it("fails straight away when the engine can't be reached at all", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    await expect(createAgentSession(USER)).rejects.toThrow("fetch failed");
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("after a rate limit, the next chat is made as designed", async () => {
    let first = true;
    const calls = engine({
      createWithTtl: () => {
        if (first) {
          first = false;
          return new Response("Too many requests", { status: 429 });
        }
        return Response.json({ output: { id: "7002" } });
      },
    });
    await expect(createAgentSession(USER)).rejects.toThrow("agent_runtime_async_create_session_429");
    expect(await createAgentSession(USER)).toBe("7002");
    expect(creates(calls)).toEqual([
      { user_id: USER, ttl: "15552000s" },
      { user_id: USER, ttl: "15552000s" },
    ]);
    expect(patches(calls)).toHaveLength(1);
    expect(patches(calls)[0]!.url).toBe(SESSION_URL.replace("/7001?", "/7002?"));
  });

  it("sets the expiry when the answer shows a wrong one (Google's 365 day default)", async () => {
    const calls = engine({ createWithTtl: () => Response.json({ output: { id: "7001", expire_time: new Date(NOW + 365 * DAY).toISOString() } }) });
    await createAgentSession(USER);
    expect(patches(calls)).toHaveLength(1);
  });

  it("makes the chat plainly when the engine refuses the ttl, then sets its expiry", async () => {
    const calls = engine({ createWithTtl: () => new Response("unexpected keyword argument 'ttl' for user ten_A_usr_1", { status: 400 }) });
    expect(await createAgentSession(USER)).toBe("7001");
    expect(creates(calls)).toEqual([{ user_id: USER, ttl: "15552000s" }, { user_id: USER }]);
    expect(patches(calls)).toHaveLength(1);
    expect(patches(calls)[0]!.url).toBe(SESSION_URL);
    expect(patches(calls)[0]!.body).toEqual({ expireTime: new Date(NOW + 180 * DAY).toISOString() });
    // A code only: never the engine's words or the user.
    expect(logged(warn)).toContain("agent_runtime_async_create_session_400");
    expect(logged(warn)).not.toContain(USER);
    expect(logged(warn)).not.toContain("keyword");
  });

  it("deletes a plain chat whose expiry couldn't be set, and fails, so it is never used", async () => {
    const calls = engine({
      createWithTtl: () => new Response("no", { status: 400 }),
      patch: () => new Response("permission denied on sessions/7001", { status: 403 }),
    });
    await expect(createAgentSession(USER)).rejects.toThrow("agent_session_expiry_unset");
    const removed = calls.filter((c) => c.body?.class_method === "async_delete_session");
    expect(removed.map((c) => c.body!.input)).toEqual([{ user_id: USER, session_id: "7001" }]);
    expect(logged(error)).toContain("chat_expiry_403");
    expect(logged(error)).not.toContain("7001");
  });

  it("still fails when that delete fails too", async () => {
    engine({
      createWithTtl: () => new Response("no", { status: 400 }),
      patch: () => new Response("no", { status: 403 }),
      remove: () => new Response("no", { status: 500 }),
    });
    await expect(createAgentSession(USER)).rejects.toThrow("agent_session_expiry_unset");
  });

  it("uses a chat that took its ttl when only the PATCH failed, and logs that its expiry is unconfirmed", async () => {
    const calls = engine({ patch: () => new Response("no", { status: 403 }) });
    expect(await createAgentSession(USER)).toBe("7001");
    expect(calls.some((c) => c.body?.class_method === "async_delete_session")).toBe(false);
    expect(logged(warn)).toContain("agent_session_expiry_unconfirmed");
    expect(logged(warn)).not.toContain("7001");
  });

  it("fails when neither create works, so the chat route never falls back", async () => {
    const calls = engine({ createWithTtl: () => new Response("no", { status: 400 }), createPlain: () => new Response("down", { status: 503 }) });
    await expect(createAgentSession(USER)).rejects.toThrow("agent_runtime_async_create_session_503");
    expect(creates(calls)).toEqual([{ user_id: USER, ttl: "15552000s" }, { user_id: USER }]);
    expect(patches(calls)).toEqual([]);
  });

  it("fails when the engine names no session, rather than answer null", async () => {
    engine({ createWithTtl: () => Response.json({ output: {} }) });
    await expect(createAgentSession(USER)).rejects.toThrow("agent_session_no_id");
  });
});

describe("setAgentSessionExpiry", () => {
  const NAME = "projects/proj-test/locations/europe-west4/reasoningEngines/4242/sessions/7001";
  const io = (status = 200) => {
    const fetchMock = vi.fn(async () => new Response(status === 200 ? "{}" : "no", { status }));
    return { fetchMock, io: { fetch: fetchMock as unknown as typeof fetch, token: async () => "op-tok" } };
  };

  it("PATCHes only the expiry, on the session's own URL in its own location, with the token given", async () => {
    const { fetchMock, io: deps } = io();
    await setAgentSessionExpiry(NAME, "2027-05-30T10:00:00.000Z", deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://europe-west4-aiplatform.googleapis.com/v1beta1/${NAME}?updateMask=expireTime`);
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer op-tok");
    expect(JSON.parse(String(init.body))).toEqual({ expireTime: "2027-05-30T10:00:00.000Z" });
  });

  it("throws the status as a code when Google refuses", async () => {
    await expect(setAgentSessionExpiry(NAME, "x", io(403).io)).rejects.toThrow(/^chat_expiry_403$/);
  });

  it("never calls Google with a name that isn't a session's", async () => {
    const { fetchMock, io: deps } = io();
    await expect(setAgentSessionExpiry(`${NAME}/../../other`, "x", deps)).rejects.toThrow("chat_expiry_bad_session");
    await expect(setAgentSessionExpiry(NAME.replace("europe-west4", "evil.example.test/x"), "x", deps)).rejects.toThrow("chat_expiry_bad_session");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the deployed engine from its settings", () => {
    expect(agentEngineName()).toBe("projects/proj-test/locations/us-central1/reasoningEngines/4242");
    vi.stubEnv("ROOT_AGENT_RESOURCE_ID", "");
    expect(() => agentEngineName()).toThrow("agent_runtime_not_configured");
  });
});

describe("answers whose body isn't read", () => {
  /** A response whose body records whether it was cancelled. */
  function tracked(status: number) {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull: () => undefined, cancel });
    return { cancel, res: new Response(body, { status }) };
  }
  const ioFor = (res: Response) => ({ fetch: (async () => res) as unknown as typeof fetch, token: async () => "op-tok" });
  const NAME = "projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/7001";

  it("lets go of the PATCH's answer, taken or refused", async () => {
    for (const status of [200, 403]) {
      const { cancel, res } = tracked(status);
      await setAgentSessionExpiry(NAME, "2027-05-30T10:00:00.000Z", ioFor(res)).catch(() => undefined);
      expect(cancel, String(status)).toHaveBeenCalled();
    }
  });

  it("lets go of a refused list page", async () => {
    const { cancel, res } = tracked(403);
    await expect(listAgentSessionTimes("projects/proj-test/locations/us-central1/reasoningEngines/4242", ioFor(res))).rejects.toThrow("chat_sessions_list_403");
    expect(cancel).toHaveBeenCalled();
  });
});

describe("listAgentSessionTimes", () => {
  const ENGINE = "projects/proj-test/locations/us-central1/reasoningEngines/4242";
  const session = (id: number) => ({
    name: `${ENGINE}/sessions/${id}`,
    userId: "ten_A_usr_1",
    sessionState: { note: "words" },
    createTime: "2026-06-01T10:00:00Z",
    expireTime: "2027-06-01T10:00:00Z",
  });
  /** Pages of sessions, each answered once for its token. */
  function pages(byToken: Record<string, { sessions?: unknown[]; nextPageToken?: string }>) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = new URL(String(input));
      const page = byToken[url.searchParams.get("pageToken") ?? ""];
      return page ? Response.json(page) : new Response("no", { status: 400 });
    });
    return { fetchMock, io: { fetch: fetchMock as unknown as typeof fetch, token: async () => "op-tok" } };
  }

  it("follows every page, 100 at a time, and keeps only the name and the two times", async () => {
    const { fetchMock, io } = pages({
      "": { sessions: [session(1), session(2)], nextPageToken: "p2" },
      p2: { sessions: [session(3)], nextPageToken: "p3" },
      p3: { sessions: [] },
    });
    const got = await listAgentSessionTimes(ENGINE, io);
    expect(got.map((s) => s.name)).toEqual([1, 2, 3].map((id) => `${ENGINE}/sessions/${id}`));
    expect(got[0]).toEqual({ name: `${ENGINE}/sessions/1`, createTime: "2026-06-01T10:00:00Z", expireTime: "2027-06-01T10:00:00Z" });
    expect(JSON.stringify(got)).not.toContain("ten_A_usr_1");
    expect(JSON.stringify(got)).not.toContain("words");
    const urls = fetchMock.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls.map((u) => u.pathname)).toEqual(Array(3).fill(`/v1beta1/${ENGINE}/sessions`));
    expect(urls.map((u) => u.host)).toEqual(Array(3).fill("us-central1-aiplatform.googleapis.com"));
    expect(urls.map((u) => u.searchParams.get("pageSize"))).toEqual(["100", "100", "100"]);
    expect(urls.map((u) => u.searchParams.get("pageToken"))).toEqual([null, "p2", "p3"]);
    const init = fetchMock.mock.calls[0]![1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer op-tok");
  });

  it("reads an engine with no chats", async () => {
    expect(await listAgentSessionTimes(ENGINE, pages({ "": {} }).io)).toEqual([]);
  });

  it("throws the status of a refused page as a code", async () => {
    const { io } = pages({ "": { sessions: [session(1)], nextPageToken: "gone" } });
    await expect(listAgentSessionTimes(ENGINE, io)).rejects.toThrow(/^chat_sessions_list_400$/);
  });

  it("stops with an error when a page token comes back twice, rather than loop", async () => {
    const { io } = pages({ "": { sessions: [], nextPageToken: "a" }, a: { sessions: [], nextPageToken: "a" } });
    await expect(listAgentSessionTimes(ENGINE, io)).rejects.toThrow("chat_sessions_list_loop");
  });

  it("never calls Google for an engine name that isn't one", async () => {
    const { fetchMock, io } = pages({});
    await expect(listAgentSessionTimes("projects/x/locations/evil.example.test/reasoningEngines/1", io)).rejects.toThrow("chat_sessions_bad_engine");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a brand's chats, for Delete a brand", () => {
  const ENGINE = "projects/proj-test/locations/us-central1/reasoningEngines/4242";
  const nameOf = (id: number) => `${ENGINE}/sessions/${id}`;
  /** The engine's sessions by page, and every request it got. */
  function chats(byToken: Record<string, { sessions?: unknown[]; nextPageToken?: string }>) {
    const calls: { method: string; url: URL }[] = [];
    const fetchMock = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ method: init?.method ?? "GET", url });
      return Response.json(byToken[url.searchParams.get("pageToken") ?? ""] ?? {});
    };
    return { calls, io: { fetch: fetchMock as unknown as typeof fetch, token: async () => "op-tok" } };
  }

  it("are everybody's in it, and nobody's in a brand whose id starts the same", async () => {
    const user = (tenantId: string, userId: string) => compositeUserId({ tenantId, userId, region: "eu", source: "idtoken" });
    const { calls, io } = chats({
      "": {
        sessions: [
          { name: nameOf(1), userId: user("ten_acme", "Ab12") },
          { name: nameOf(2), userId: user("ten_acme-two", "Ab12") },
          { name: nameOf(3), userId: user("ten_acme_old", "Ab12") },
          { name: nameOf(4), userId: "ten_acme" },
          // One with an id just as long.
          { name: nameOf(9), userId: user("ten_bolt", "Ab12") },
        ],
        nextPageToken: "p2",
      },
      p2: { sessions: [{ name: nameOf(5), userId: user("ten_acme", "Cd34") }, { name: nameOf(6), userId: user("ten_other", "Ab12") }, { name: nameOf(7) }, { userId: user("ten_acme", "Ef56") }, { name: nameOf(8), userId: "ten_acme_" }] },
    });
    expect(await listBrandChats("ten_acme", io)).toEqual([nameOf(1), nameOf(5)]);
    expect(calls.map(({ url }) => url.pathname)).toEqual(Array(2).fill(`/v1beta1/${ENGINE}/sessions`));
    // No words of anyone's chat are ever asked for.
    expect(calls.map(({ url }) => url.searchParams.get("fields"))).toEqual(Array(2).fill("sessions(name,userId),nextPageToken"));
  });

  it("are never taken for none when Google can't be asked, or no brand is named", async () => {
    const refused = { fetch: (async () => new Response("no", { status: 403 })) as unknown as typeof fetch, token: async () => "op-tok" };
    await expect(listBrandChats("ten_acme", refused)).rejects.toThrow("chat_sessions_list_403");
    const { calls, io } = chats({});
    await expect(listBrandChats("", io)).rejects.toThrow("chat_sessions_bad_brand");
    vi.stubEnv("ROOT_AGENT_RESOURCE_ID", "");
    await expect(listBrandChats("ten_acme", io)).rejects.toThrow("agent_runtime_not_configured");
    expect(calls).toEqual([]);
  });

  it("are deleted one by one by name, and one that has gone already is fine", async () => {
    for (const status of [200, 404]) {
      const { calls, io } = chats({});
      const seen = { ...io, fetch: (async (input: RequestInfo | URL, init?: RequestInit) => (await io.fetch(input, init), new Response("{}", { status }))) as unknown as typeof fetch };
      await deleteAgentSession(nameOf(5), seen);
      expect(calls.map(({ method, url }) => `${method} ${url.origin}${url.pathname}`)).toEqual([`DELETE https://us-central1-aiplatform.googleapis.com/v1beta1/${nameOf(5)}`]);
    }
  });

  it("say when one couldn't be deleted, after the waits a busy Google gets", async () => {
    let asked = 0;
    const answers = (status: number) => ({ fetch: (async () => (asked++, new Response("no", { status }))) as unknown as typeof fetch, token: async () => "op-tok", retryDelaysMs: SESSIONS_RETRY_DELAYS_MS, sleep: async () => undefined });
    await expect(deleteAgentSession(nameOf(5), answers(403))).rejects.toThrow(/^chat_session_delete_403$/);
    expect(asked).toBe(1);
    await expect(deleteAgentSession(nameOf(5), answers(429))).rejects.toThrow(/^chat_session_delete_429$/);
    expect(asked).toBe(1 + 4);
  });

  it("are never asked for by a name that isn't a chat's", async () => {
    const { calls, io } = chats({});
    for (const name of [ENGINE, `${nameOf(5)}/../../other`, `${nameOf(5)}/events/1`, ""]) await expect(deleteAgentSession(name, io), name).rejects.toThrow("chat_session_bad_name");
    expect(calls).toEqual([]);
  });
});

describe("retries and the page cap (the script's io)", () => {
  const ENGINE = "projects/proj-test/locations/us-central1/reasoningEngines/4242";
  const NAME = `${ENGINE}/sessions/7001`;
  /** An io that answers these statuses in turn (then 200), waiting on a spy instead of the clock. */
  function answering(statuses: number[], body: () => unknown = () => ({ sessions: [] })) {
    const sleep = vi.fn(async () => undefined);
    let i = 0;
    const fetchMock = vi.fn(async () => {
      const status = statuses[i++] ?? 200;
      return status === 200 ? Response.json(body()) : new Response("busy", { status });
    });
    return { sleep, fetchMock, io: { fetch: fetchMock as unknown as typeof fetch, token: async () => "op-tok", retryDelaysMs: SESSIONS_RETRY_DELAYS_MS, sleep } };
  }

  it("asks a list page again after 1 and 2 seconds on a 429 and a 503", async () => {
    expect(SESSIONS_RETRY_DELAYS_MS).toEqual([1000, 2000, 4000]);
    const { sleep, fetchMock, io } = answering([429, 503], () => ({ sessions: [{ name: NAME, createTime: "2026-06-01T10:00:00Z", expireTime: "2027-06-01T10:00:00Z" }] }));
    expect(await listAgentSessionTimes(ENGINE, io)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[1000], [2000]]);
  });

  it("gives up after its three waits", async () => {
    const { sleep, fetchMock, io } = answering([429, 429, 429, 429]);
    await expect(listAgentSessionTimes(ENGINE, io)).rejects.toThrow("chat_sessions_list_429");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls).toEqual([[1000], [2000], [4000]]);
  });

  it("asks a PATCH again on a 503, and never on a refusal", async () => {
    const busy = answering([503]);
    await setAgentSessionExpiry(NAME, "2027-05-30T10:00:00.000Z", busy.io);
    expect(busy.fetchMock).toHaveBeenCalledTimes(2);
    expect(busy.sleep.mock.calls).toEqual([[1000]]);
    const refused = answering([403]);
    await expect(setAgentSessionExpiry(NAME, "2027-05-30T10:00:00.000Z", refused.io)).rejects.toThrow("chat_expiry_403");
    expect(refused.fetchMock).toHaveBeenCalledTimes(1);
    expect(refused.sleep).not.toHaveBeenCalled();
  });

  it("never waits in the app, where an io has no retries", async () => {
    const fetchMock = vi.fn(async () => new Response("busy", { status: 503 }));
    await expect(setAgentSessionExpiry(NAME, "x", { fetch: fetchMock as unknown as typeof fetch, token: async () => "tok" })).rejects.toThrow("chat_expiry_503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops with an error past its most pages, even when every token is new", async () => {
    expect(MAX_SESSION_PAGES).toBe(10_000);
    let n = 0;
    const fetchMock = vi.fn(async () => Response.json({ sessions: [], nextPageToken: `t${++n}` }));
    await expect(listAgentSessionTimes(ENGINE, { fetch: fetchMock as unknown as typeof fetch, token: async () => "tok" }, 3)).rejects.toThrow("chat_sessions_list_too_many");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("agentSessionOpen", () => {
  const GET_URL = "https://us-central1-aiplatform.googleapis.com/v1beta1/projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/7001";
  const answer = (res: () => Response) => {
    const fetchMock = vi.fn(async () => res());
    return { fetchMock, io: { fetch: fetchMock as unknown as typeof fetch, token: async () => "tok" } };
  };
  const session = (over: Record<string, unknown> = {}) =>
    Response.json({ name: "s", userId: USER, createTime: new Date(NOW - DAY).toISOString(), expireTime: new Date(NOW + 179 * DAY).toISOString(), ...over });

  it("reads the session alone, by GET on its own URL", async () => {
    const { fetchMock, io } = answer(() => session());
    expect(await agentSessionOpen(USER, "7001", io)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(url).toBe(GET_URL);
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("is ended when Google has no such session", async () => {
    expect(await agentSessionOpen(USER, "7001", answer(() => new Response("not found", { status: 404 })).io)).toBe(false);
  });

  it("is ended when the session is someone else's, or past its expiry", async () => {
    expect(await agentSessionOpen(USER, "7001", answer(() => session({ userId: "ten_B_usr_9" })).io)).toBe(false);
    expect(await agentSessionOpen(USER, "7001", answer(() => session({ expireTime: new Date(NOW - 1000).toISOString() })).io)).toBe(false);
  });

  it("is ended for an id that can't be a session, without asking Google", async () => {
    const { fetchMock, io } = answer(() => session());
    expect(await agentSessionOpen(USER, "../other", io)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws a code when Google answers anything else, so the route goes on as before", async () => {
    await expect(agentSessionOpen(USER, "7001", answer(() => new Response("no", { status: 403 })).io)).rejects.toThrow(/^chat_session_get_403$/);
  });
});

describe("isTransientAgentError", () => {
  it("tells a rate limit or unavailability from a refusal", () => {
    for (const m of ["agent_runtime_async_create_session_429: slow down", "agent_runtime_async_create_session_503", "agent_runtime_async_create_session_502: bad gateway", "agent_runtime_async_create_session_500: {\"status\":\"RESOURCE_EXHAUSTED\"}", "agent_runtime_async_create_session_500: UNAVAILABLE", "agent_runtime_no_access_token", "fetch failed"]) {
      expect(isTransientAgentError(new Error(m)), m).toBe(true);
    }
    for (const m of ["agent_runtime_async_create_session_400: unexpected keyword argument 'ttl'", "agent_runtime_async_create_session_500: TypeError", "agent_runtime_async_create_session_404"]) {
      expect(isTransientAgentError(new Error(m)), m).toBe(false);
    }
  });
});

describe("agentErrorCode", () => {
  it("keeps the code before any detail, and nothing else", () => {
    expect(agentErrorCode(new Error("agent_runtime_async_create_session_400: user ten_A_usr_1"))).toBe("agent_runtime_async_create_session_400");
    expect(agentErrorCode(new Error("chat_expiry_403"))).toBe("chat_expiry_403");
    expect(agentErrorCode(new Error("fetch failed"))).toBe("error");
    expect(agentErrorCode("ten_A_usr_1")).toBe("error");
  });
});
