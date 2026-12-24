import { describe, expect, it, vi } from "vitest";
import { EMPTY_CURSOR } from "../collect/schedule";
import { checkLiveRequest, readLive } from "../live";
import { collectedStream, mcpMethod, parseManifest } from "../manifest";
import { fakeMcpServer, MCP_TEST_URL as URL_, rpcError, testFirmsManifest, testMcpManifest, toolCalls, withMeta } from "../testing/mcpServer";
import { answerMessages, eventStreamMessages, MCP_PROTOCOL_VERSIONS, openMcpSession, responseTo, rpcRefusal, silentRefusal, toolRefusal, withMcpSession } from "./client";
import { mcpAccounts, mcpCollect, mcpLive, mcpVerify, noRowsNote, asTheyStandNote } from "./hooks";
import { testMcpOAuthManifest } from "../testing/oauthServer";
import { addTallies, ANY_CURRENCY, callArgs, dayOf, instantOf, jsonIn, keyText, ownPage, streamRows, unreadMeasuresOf, valueAt } from "./result";

/**
 * The one MCP engine (ADR-0019) against a made-up MCP server: nothing reaches the network, the
 * manifest below is invented, and so is every number.
 */

const manifest = parseManifest(testMcpManifest);
const KEY = "made_up_key_0000000000";
const NOW = new Date("2026-11-21T10:00:00.000Z");
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const connection = { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health };
const input = (account = "acme.example") => ({ manifest, connection, account, token: KEY });
const depsOf = (transport: ReturnType<typeof fakeMcpServer>["transport"]) => ({ transport, limit: async () => false, log: () => {}, now: NOW });

const TOOLS = {
  who_am_i: () => ({ site: "Acme.Example", name: "Acme" }),
  history: (args: Record<string, unknown>) => ({
    data: [
      { date: "2026-11-20", count: 12 },
      { date: "2026-11-18", count: 7 },
      { date: "2026-11-19", count: 9 },
    ].filter((r) => r.date >= String(args.startDate) && r.date <= String(args.endDate)),
    pagination: { hasMore: false },
  }),
  cited: () => ({ data: [{ url: "https://acme.example/pricing?ref=x", engines: ["chatgpt", "claude"], count: 4 }] }),
  prompts: () => ({ data: [{ text: "best made up tools", metrics: { total: 3 } }], pagination: { hasMore: true } }),
};

describe("the MCP client", () => {
  it("initializes, sends initialized, then calls the tool, with the key only in Authorization", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    const r = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));
    expect(r.ok).toBe(true);
    expect(server.requests.map((q) => q.method)).toEqual(["initialize", "notifications/initialized", "tools/call"]);
    const init = server.requests[0]!;
    expect(init.params).toMatchObject({ protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: "YouGrow" } });
    for (const q of server.requests) {
      expect(q.url).toBe(URL_);
      expect(q.headers.authorization).toBe(`Bearer ${KEY}`);
      expect(q.headers.accept).toBe("application/json, text/event-stream");
    }
    // After initialize, every request names the protocol version agreed.
    expect(server.requests[1]!.headers["mcp-protocol-version"]).toBe(MCP_PROTOCOL_VERSIONS[0]);
    expect(server.requests[2]!.headers["mcp-protocol-version"]).toBe(MCP_PROTOCOL_VERSIONS[0]);
  });

  it("reads an event stream answer, skipping what comes before it, and ends a stream left open", async () => {
    for (const keepOpen of [false, true]) {
      const server = fakeMcpServer({ tools: TOOLS, sse: true, keepOpen });
      const r = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));
      expect(r).toMatchObject({ ok: true, rows: [{ day: "2026-11-18", cfRequests: 7 }, { day: "2026-11-19", cfRequests: 9 }, { day: "2026-11-20", cfRequests: 12 }] });
    }
  });

  it("echoes the session id the server names on every later request, and closes the session", async () => {
    const server = fakeMcpServer({ tools: TOOLS, sessionId: "made-up-session-1" });
    const r = await mcpVerify(input(""), depsOf(server.transport));
    expect(r).toEqual({ ok: true, account: "acme.example", label: "Acme" });
    expect(server.requests[0]!.headers["mcp-session-id"]).toBeUndefined();
    await vi.waitFor(() => expect(server.requests.at(-1)!.httpMethod).toBe("DELETE"));
    for (const q of server.requests.slice(1)) expect(q.headers["mcp-session-id"]).toBe("made-up-session-1");
  });

  it("answers without waiting for the session's close", async () => {
    const server = fakeMcpServer({ tools: TOOLS, sessionId: "made-up-session-1" });
    // A DELETE that never answers: the read must not wait for it.
    const transport: typeof server.transport = (url, init, opts) => (init.method === "DELETE" ? new Promise<Response>(() => {}) : server.transport(url, init, opts));
    expect(await mcpVerify(input(""), depsOf(transport))).toMatchObject({ ok: true });
  });

  it("sends no DELETE when the server names no session", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    await mcpVerify(input(""), depsOf(server.transport));
    expect(server.requests.some((q) => q.httpMethod === "DELETE")).toBe(false);
  });

  it("turns a 401 into a refused key, which marks the connection broken: access lost", async () => {
    const server = fakeMcpServer({ tools: TOOLS, status: 401 });
    expect(await mcpVerify(input(""), depsOf(server.transport))).toMatchObject({ ok: false, code: "token_refused" });
    expect(server.requests).toHaveLength(1);
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, status: 403 }).transport))).toMatchObject({ code: "token_refused" });
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, status: 429 }).transport))).toMatchObject({ code: "rate_limited" });
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, status: 503 }).transport))).toMatchObject({ code: "provider_error" });
    // A lost session or a wrong endpoint is the provider's, never an account the key can't read.
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, status: 404 }).transport))).toMatchObject({ code: "provider_error" });
  });

  it("refuses a host outside the manifest's allowlist before any request", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    const r = await openMcpSession({ manifest, connection, token: KEY, url: "https://evil.example/v1/mcp" }, depsOf(server.transport));
    expect(r).toMatchObject({ ok: false, code: "host_not_allowed" });
    expect(server.requests).toHaveLength(0);
  });

  it("refuses a protocol version it doesn't speak, a JSON-RPC error and a tool that says it failed", async () => {
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, protocolVersion: "2023-01-01" }).transport))).toMatchObject({ ok: false, code: "bad_response" });
    const missing = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ isError: true, text: "Error 403 INSUFFICIENT_SCOPE: made up" }) } });
    expect(await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(missing.transport))).toMatchObject({ ok: false, code: "query_refused" });
    const { history: _gone, ...noHistory } = TOOLS;
    const r = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(fakeMcpServer({ tools: noHistory }).transport));
    expect(r).toMatchObject({ ok: false, code: "query_refused" });
  });

  it("finds the answer among a batch, a stream's events, and nothing that isn't JSON", () => {
    expect(responseTo([[{ jsonrpc: "2.0", id: 2, result: 1 }, { jsonrpc: "2.0", id: 3, result: 2 }]], 3)).toEqual({ result: 2 });
    expect(responseTo([{ jsonrpc: "2.0", id: 3, error: { code: -32602 } }], 3)).toEqual({ error: { code: -32602 } });
    expect(responseTo([{ jsonrpc: "2.0", method: "notifications/progress" }], 3)).toBeNull();
    expect(eventStreamMessages('data: {"a":1}\n\n: comment\n\ndata: not json\n\ndata: {"b":\ndata: 2}\n\n')).toEqual([{ a: 1 }, { b: 2 }]);
    expect(answerMessages("text/html", "<p>hi</p>")).toBeNull();
    expect(answerMessages("application/json; charset=utf-8", '[{"id":1}]')).toEqual([{ id: 1 }]);
  });
});

describe("mcp.verify", () => {
  it("checks every tool the manifest calls is offered, then names the account from the verify tool", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    expect(await mcpVerify(input(""), depsOf(server.transport))).toEqual({ ok: true, account: "acme.example", label: "Acme" });
    expect(server.requests.map((q) => q.method)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
    expect(toolCalls(server.requests)).toEqual([{ name: "who_am_i", args: {} }]);
    const { cited: _gone, ...noCited } = TOOLS;
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: noCited }).transport))).toMatchObject({ ok: false, code: "tool_missing" });
  });

  it("refuses a key that now reads another account, and an answer with no account", async () => {
    expect(await mcpVerify(input("other.example"), depsOf(fakeMcpServer({ tools: TOOLS }).transport))).toMatchObject({ ok: false, code: "account_refused" });
    expect(await mcpVerify(input("acme.example"), depsOf(fakeMcpServer({ tools: TOOLS }).transport))).toMatchObject({ ok: true });
    const blank = fakeMcpServer({ tools: { ...TOOLS, who_am_i: () => ({ name: "Acme" }) } });
    expect(await mcpVerify(input(""), depsOf(blank.transport))).toMatchObject({ ok: false, code: "bad_response" });
  });

  it("reads structured content, and JSON a server wrapped in words", async () => {
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, structured: true }).transport))).toMatchObject({ ok: true, account: "acme.example" });
    expect(await mcpVerify(input(""), depsOf(fakeMcpServer({ tools: TOOLS, wrap: true }).transport))).toMatchObject({ ok: true, account: "acme.example" });
  });
});

describe("a provider whose keys come in kinds (verify.keyKind)", () => {
  const funds = parseManifest(testFirmsManifest);
  const plan = (kind?: unknown) => ({ plan: { ...(kind === undefined ? {} : { kind }) }, reads: { used: 1, cap: 300, left: 299, resets: "2027-01-01T00:00:00.000Z" } });
  const verify = (kind?: unknown, tools: Record<string, unknown> = {}) => {
    const server = fakeMcpServer({ tools: { my_plan: () => plan(kind), find_funds: () => ({ funds: [] }), ...tools } as never });
    return mcpVerify({ manifest: funds, connection, account: "", token: KEY }, depsOf(server.transport)).then((r) => ({ r, server }));
  };

  it("takes a kind the manifest lists, naming the connector as the account, and never searches to check", async () => {
    const { r, server } = await verify("basic");
    expect(r).toEqual({ ok: true, account: "acme-funds" });
    expect(toolCalls(server.requests)).toEqual([{ name: "my_plan", args: {} }]);
  });

  it("refuses a kind that costs money, and any kind nobody has listed, or none", async () => {
    expect((await verify("metered")).r).toMatchObject({ ok: false, code: "key_kind_refused" });
    for (const kind of ["platinum", "Basic", "", 7, undefined]) expect((await verify(kind)).r, String(kind)).toMatchObject({ ok: false, code: "key_kind_unknown" });
  });

  it("names a refused key, and a server that dropped the search or the usage tool", async () => {
    expect((await verify("basic", { my_plan: () => ({ isError: true, text: "Not JSON", meta: { why: "bad_key" } }) })).r).toMatchObject({ ok: false, code: "token_refused" });
    const gone = fakeMcpServer({ tools: { my_plan: () => plan("basic") } });
    expect(await mcpVerify({ manifest: funds, connection, account: "", token: KEY }, depsOf(gone.transport))).toMatchObject({ ok: false, code: "tool_missing" });
  });
});

describe("a pick proves the verify stream's read for the account as the list gives it", () => {
  const method = testMcpOAuthManifest.connect[0]!;
  const proving = parseManifest({ ...testMcpOAuthManifest, connect: [{ ...method, verify: { ...method.verify, stream: "now" } }] });
  const tools = { ...TOOLS, list_companies: () => ({ companies: [{ id: 4021, name: "One Ltd" }, { id: "0042", name: "Two Ltd" }] }) };
  const provedWith = (server: ReturnType<typeof fakeMcpServer>) => (server.requests.filter((q) => q.method === "tools/call" && q.params.name === "prompts").at(-1)!.params.arguments as Record<string, unknown>).company;

  it("sends text the list gives as text, though the account saved before was a number, and the other way round", async () => {
    const text = fakeMcpServer({ tools });
    expect(await mcpVerify({ ...input("0042"), manifest: proving, connection: { ...connection, oauth: { accountIsNumber: true as const } } }, depsOf(text.transport))).toEqual({ ok: true, account: "0042", label: "Two Ltd" });
    expect(provedWith(text)).toBe("0042");
    const number = fakeMcpServer({ tools });
    expect(await mcpVerify({ ...input("4021"), manifest: proving }, depsOf(number.transport))).toEqual({ ok: true, account: "4021", label: "One Ltd", accountIsNumber: true });
    expect(provedWith(number)).toBe(4021);
  });
});

describe("an accounts tool that lists other kinds of account too (idPrefix)", () => {
  // A made-up sign in whose accounts tool lists companies and funds, the companies' ids marked "company:".
  const method = testMcpOAuthManifest.connect[0]!;
  const prefixed = parseManifest({
    ...testMcpOAuthManifest,
    connect: [{ ...method, auth: { ...method.auth, accounts: { ...method.auth.accounts, idPrefix: "company:" } } }],
  });
  const listed = {
    companies: [
      { id: "company:101", name: "One Ltd" },
      { id: "fund:7", name: "A Fund" },
      { id: "company:202", name: "Two Ltd" },
      { id: "company:", name: "No id" },
      { id: "other company:9", name: "Not at the start" },
      { id: 303, name: "A number" },
    ],
  };
  const tools = { ...TOOLS, list_companies: () => listed };
  const at = (account: string) => ({ ...input(account), manifest: prefixed });

  it("lists only ids with the prefix, each without it, kept as text", async () => {
    expect(await mcpAccounts(at(""), depsOf(fakeMcpServer({ tools }).transport))).toEqual({
      ok: true,
      accounts: [
        { id: "101", label: "One Ltd", detail: null },
        { id: "202", label: "Two Ltd", detail: null },
      ],
      more: false,
    });
  });

  it("checks a saved pick against the ids without the prefix, and takes the only one by itself", async () => {
    expect(await mcpVerify(at("202"), depsOf(fakeMcpServer({ tools }).transport))).toEqual({ ok: true, account: "202", label: "Two Ltd" });
    expect(await mcpVerify(at("company:202"), depsOf(fakeMcpServer({ tools }).transport))).toMatchObject({ ok: false, code: "account_refused" });
    expect(await mcpVerify(at("7"), depsOf(fakeMcpServer({ tools }).transport))).toMatchObject({ ok: false, code: "account_refused" });
    const one = { ...TOOLS, list_companies: () => ({ companies: [{ id: "fund:7", name: "A Fund" }, { id: "company:101", name: "One Ltd" }] }) };
    expect(await mcpVerify(at(""), depsOf(fakeMcpServer({ tools: one }).transport))).toEqual({ ok: true, account: "101", label: "One Ltd" });
  });

  it("is refused when it isn't a short prefix", () => {
    for (const idPrefix of ["", "has space", "x".repeat(41)]) {
      expect(() => parseManifest({ ...testMcpOAuthManifest, connect: [{ ...method, auth: { ...method.auth, accounts: { ...method.auth.accounts, idPrefix } } }] }), idPrefix).toThrow();
    }
  });
});

describe("mcp.live", () => {
  it("fills the days from the window, ending on the last complete day, and sorts the days", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    const r = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));
    expect(toolCalls(server.requests)).toEqual([{ name: "history", args: { startDate: "2026-11-14", endDate: "2026-11-20", limit: 100 } }]);
    expect(r).toMatchObject({ ok: true, period: { from: "2026-11-14", to: "2026-11-20", timeZone: "UTC", finalThrough: "2026-11-20" }, more: false, notes: [] });
  });

  it("caps explicit days at the last complete day, with a note, and reads nothing for days not finished", async () => {
    const capped = await mcpLive({ ...input(), query: { stream: "daily", from: "2026-11-19", to: "2026-11-21", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(fakeMcpServer({ tools: TOOLS }).transport));
    expect(capped).toMatchObject({ ok: true, notes: ["The last complete day in Acme Answers is 20 Nov, so this read ends there."] });
    const server = fakeMcpServer({ tools: TOOLS });
    const empty = await mcpLive({ ...input(), query: { stream: "daily", from: "2026-11-21", to: "2026-11-21", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));
    expect(empty).toMatchObject({ ok: true, rows: [] });
    expect(server.requests).toHaveLength(0);
  });

  it("reads a stream for one page on the account's host, and refuses it without a page", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    const r = await mcpLive({ ...input(), query: { stream: "pages", period: "last_28_days", by: "page", limit: 100, page: "/pricing" }, today: "2026-11-21" }, depsOf(server.transport));
    expect(toolCalls(server.requests)).toEqual([{ name: "cited", args: { limit: 50, url: "https://acme.example/pricing" } }]);
    expect(r).toMatchObject({ ok: true, rows: [{ page: "https://acme.example/pricing?ref=x", engines: "chatgpt, claude", cfPageViews: 4 }] });
    expect(await mcpLive({ ...input(), query: { stream: "pages", period: "last_28_days", by: "page", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport))).toMatchObject({ ok: false, code: "query_refused" });
    // The live check says so before any call.
    expect(checkLiveRequest(manifest, { stream: "pages", period: "last_28_days", by: "page" }, NOW)).toEqual({ ok: false, error: "page_needed" });
  });

  it("says numbers from a call that takes no days are as they stand, and passes on that there are more", async () => {
    const r = await mcpLive({ ...input(), query: { stream: "now", period: "last_28_days", by: "topic", limit: 100 }, today: "2026-11-21" }, depsOf(fakeMcpServer({ tools: TOOLS }).transport));
    expect(r).toMatchObject({ ok: true, rows: [{ prompt: "best made up tools", cfVisits: 3 }], more: true, notes: [asTheyStandNote("Acme Answers")] });
  });

  it("never cuts numbers as they stand to the days asked: each row keeps its day, oldest first, rows with none after", async () => {
    // A made-up stream read by day whose call takes no days: rows a year old, and one with no day, are all as they stand now.
    const standing = parseManifest({
      ...testMcpManifest,
      produces: [
        ...testMcpManifest.produces,
        {
          stream: "standing",
          description: "Made-up totals as they stand, each from the day it was set.",
          shape: "numbers",
          keys: ["day", "plan"],
          measures: ["cfVisits"],
          joins: { day: "day" },
          lagDays: 0,
          personal: false,
          liveBy: ["day"],
          mcp: { tool: "standing", rows: "data", keys: { day: "setOn", plan: "name" }, measures: { cfVisits: "total" } },
        },
      ],
    });
    const tools = {
      ...TOOLS,
      standing: () => ({ data: [{ name: "B", total: 2, setOn: "2026-11-01" }, { name: "None", total: 9 }, { name: "A", total: 1, setOn: "2025-06-30" }, { name: "Also none", total: 4, setOn: null }] }),
    };
    const server = fakeMcpServer({ tools });
    const r = await mcpLive({ ...input(), manifest: standing, query: { stream: "standing", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));
    expect(toolCalls(server.requests)).toEqual([{ name: "standing", args: {} }]);
    expect(r).toMatchObject({
      ok: true,
      rows: [
        { day: "2025-06-30", plan: "A", cfVisits: 1 },
        { day: "2026-11-01", plan: "B", cfVisits: 2 },
        { day: null, plan: "None", cfVisits: 9 },
        { day: null, plan: "Also none", cfVisits: 4 },
      ],
      notes: [asTheyStandNote("Acme Answers")],
    });
    // A stream whose call takes the days still gives only the days read.
    const dated = await mcpLive({ ...input(), query: { stream: "daily", from: "2026-11-19", to: "2026-11-19", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [{ date: "2026-11-18", count: 7 }, { date: "2026-11-19", count: 9 }] }) } }).transport));
    expect(dated).toMatchObject({ ok: true, rows: [{ day: "2026-11-19", cfRequests: 9 }] });
  });

  it("gives no rows, with a note and the unreadShape flag, when they aren't where the manifest says", async () => {
    const moved = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ items: [{ date: "2026-11-20", count: 12 }] }) } });
    const r = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(moved.transport));
    expect(r).toMatchObject({ ok: true, rows: [], notes: [noRowsNote("Acme Answers")], unreadShape: true });
    // The flag reaches readLive's answer, so no reader has to match the note's words.
    const live = await readLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 } }, depsOf(moved.transport));
    expect(live).toMatchObject({ ok: true, answer: { rows: [], unreadShape: true } });
    // An answer in the shape it reads, even an empty one, has no flag.
    const empty = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [] }) } }).transport));
    expect(empty).toMatchObject({ ok: true, rows: [] });
    expect(empty).not.toHaveProperty("unreadShape");
    const whole = await readLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 } }, depsOf(fakeMcpServer({ tools: TOOLS }).transport));
    expect(whole.ok && whole.answer).not.toHaveProperty("unreadShape");
  });

  it("flags rows that hold none of the stream's numbers where the manifest says, keeping the rows and notes it always gave", async () => {
    const q = { stream: "daily", period: "last_7_days", by: "day", limit: 100 } as const;
    const answering = (data: unknown[]) => depsOf(fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data, pagination: { hasMore: false } }) } }).transport);
    const normal = await mcpLive({ ...input(), query: q, today: "2026-11-21" }, answering([{ date: "2026-11-20", count: 12 }]));
    // The count renamed: the row as read before, its number null, the same notes, and the flag.
    const renamed = await mcpLive({ ...input(), query: q, today: "2026-11-21" }, answering([{ date: "2026-11-20", hits: 12 }]));
    expect(normal).not.toHaveProperty("unreadShape");
    expect(renamed).toEqual({ ...normal, rows: [{ day: "2026-11-20", cfRequests: null }], unreadShape: true });
    // Items that aren't objects hold none either.
    expect(await mcpLive({ ...input(), query: q, today: "2026-11-21" }, answering(["2026-11-20", 12]))).toMatchObject({ ok: true, unreadShape: true });
    // Some rows read and others with no number, a null number, or an empty list: read, no flag.
    for (const data of [[{ date: "2026-11-20", count: 12 }, { date: "2026-11-19", hits: 9 }], [{ date: "2026-11-20", count: null }], []]) {
      expect(await mcpLive({ ...input(), query: q, today: "2026-11-21" }, answering(data)), JSON.stringify(data)).not.toHaveProperty("unreadShape");
    }
    // readLive answers as it did, flag and all, and collecting keeps what it kept: the day with no number.
    expect(await readLive({ ...input(), query: q }, answering([{ date: "2026-11-20", hits: 12 }]))).toMatchObject({ ok: true, answer: { rows: [{ day: "2026-11-20", cfRequests: null }], unreadShape: true } });
    const collected = await mcpCollect({ ...input(), ask: { stream: collectedStream(manifest)!, cursor: EMPTY_CURSOR, now: NOW, canStart: () => true } }, answering([{ date: "2026-11-20", hits: 12 }]));
    expect(collected.failure).toBeNull();
    expect(collected.days.find((d) => d.day === "2026-11-20")!.docs[0]!.totals).toEqual({ cfRequests: null });
    expect(streamRows({ data: [{ hits: 1 }] }, { rows: "data", keys: {}, measures: { a: "count" } })).toEqual({ rows: [{ a: null }], more: false, unpriced: false, unread: true, tally: { a: { rows: 1, absent: 1, other: 0, amounts: 0, dropped: 0 } } });
    expect(streamRows({ data: [{ hits: 1 }] }, { rows: "data", keys: { h: "hits" }, measures: {} })).toEqual({ rows: [{ h: "1" }], more: false, unpriced: false, tally: {} });
  });

  it("goes through readLive: page keys cleaned to their paths, every number with its meaning", async () => {
    const r = await readLive({ ...input(), query: { stream: "pages", period: "last_28_days", by: "page", limit: 100, page: "/pricing" } }, depsOf(fakeMcpServer({ tools: TOOLS }).transport));
    expect(r).toMatchObject({ ok: true, answer: { connectorId: "acme-answers", rows: [{ page: "/pricing", engines: "chatgpt, claude", cfPageViews: 4 }] } });
    if (r.ok) expect(Object.keys(r.answer.meanings)).toEqual(["cfPageViews"]);
  });
});

describe("mcp.collect", () => {
  const stream = collectedStream(manifest)!;
  const ask = (cursor = EMPTY_CURSOR) => ({ stream, cursor, now: NOW, canStart: () => true });

  it("fills its days in one call, newest first, each day's numbers as the day's totals", async () => {
    const server = fakeMcpServer({ tools: TOOLS });
    const r = await mcpCollect({ ...input(), ask: ask() }, depsOf(server.transport));
    // At 10:00 UTC on 21 Nov the newest day due is 20 Nov (a day's lag, from 03:00).
    expect(toolCalls(server.requests)).toEqual([{ name: "history", args: { startDate: "2026-08-23", endDate: "2026-11-20", limit: 90 } }]);
    expect(r.failure).toBeNull();
    expect(r.newest).toBe("2026-11-20");
    expect(r.days).toHaveLength(90);
    const day = (d: string) => r.days.find((x) => x.day === d)!;
    // The newest day is kept, and stays open to be read again until it settles.
    expect(day("2026-11-20")).toEqual({ day: "2026-11-20", final: false, docs: [{ by: "day", totals: { cfRequests: 12 }, rows: [], more: false }] });
    // A day the tool doesn't list is kept with no numbers, never zero: final once it is old enough.
    expect(day("2026-11-17").docs[0]!.totals).toEqual({ cfRequests: null });
    expect(day("2026-11-17").final).toBe(true);
  });

  it("keeps a recent day the tool listed open, so a half finished day is read again until it settles", async () => {
    const r = await mcpCollect({ ...input(), ask: ask() }, depsOf(fakeMcpServer({ tools: TOOLS }).transport));
    const final = (d: string) => r.days.find((x) => x.day === d)!.final;
    // Newest due 20 Nov: within 2 days of it a listed day may still change.
    expect([final("2026-11-18"), final("2026-11-19"), final("2026-11-20")]).toEqual([true, false, false]);
    expect(r.days.find((x) => x.day === "2026-11-20")!.docs[0]!.totals).toEqual({ cfRequests: 12 });
  });

  it("reads a day the tool writes as a timestamp as that day", async () => {
    const stamped = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [{ date: "2026-11-20T00:00:00Z", count: 12 }, { date: "2026-11-19T23:30:00-02:00", count: 9 }], pagination: { hasMore: false } }) } });
    const collected = await mcpCollect({ ...input(), ask: ask() }, depsOf(stamped.transport));
    // 23:30 at UTC-2 on 19 Nov is 01:30 UTC on 20 Nov: the later row for that day wins.
    expect(collected.days.find((d) => d.day === "2026-11-20")!.docs[0]!.totals).toEqual({ cfRequests: 9 });
    const live = await mcpLive({ ...input(), query: { stream: "daily", period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(stamped.transport));
    expect(live).toMatchObject({ ok: true, rows: [{ day: "2026-11-20", cfRequests: 12 }, { day: "2026-11-20", cfRequests: 9 }] });
  });

  it("reads a recent day the tool doesn't list yet again later", async () => {
    const late = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [{ date: "2026-11-18", count: 7 }], pagination: { hasMore: false } }) } });
    const r = await mcpCollect({ ...input(), ask: ask({ lastDay: "2026-11-17", finalThrough: "2026-11-17", backfilledTo: "2026-08-20", filled: true, timeZone: "UTC" }) }, depsOf(late.transport));
    expect(r.days.map((d) => [d.day, d.final, d.docs[0]!.totals?.cfRequests])).toEqual([
      ["2026-11-18", true, 7],
      ["2026-11-19", false, null],
      ["2026-11-20", false, null],
    ]);
  });

  it("keeps only the days a paged answer covers, and reads the rest on the next run", async () => {
    const paged = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [{ date: "2026-11-20", count: 12 }, { date: "2026-11-18", count: 7 }], pagination: { hasMore: true } }) } });
    const r = await mcpCollect({ ...input(), ask: ask() }, depsOf(paged.transport));
    expect(r.days.map((d) => [d.day, d.docs[0]!.totals])).toEqual([
      ["2026-11-18", { cfRequests: 7 }],
      ["2026-11-19", { cfRequests: null }],
      ["2026-11-20", { cfRequests: 12 }],
    ]);
    expect(r.moreDue).toBe(true);
    const none = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ data: [], pagination: { hasMore: true } }) } });
    expect(await mcpCollect({ ...input(), ask: ask() }, depsOf(none.transport))).toMatchObject({ days: [], failure: { code: "bad_response" } });
  });

  it("keeps nothing when the rows aren't where the manifest says, or the call fails", async () => {
    const moved = fakeMcpServer({ tools: { ...TOOLS, history: () => ({ items: [] }) } });
    expect(await mcpCollect({ ...input(), ask: ask() }, depsOf(moved.transport))).toMatchObject({ days: [], failure: { code: "bad_response" } });
    expect(await mcpCollect({ ...input(), ask: ask() }, depsOf(fakeMcpServer({ tools: TOOLS, status: 401 }).transport))).toMatchObject({ days: [], failure: { code: "token_refused" } });
  });
});

describe("reading a result as data", () => {
  it("follows a path, writes keys as text and numbers only as numbers", () => {
    expect(valueAt({ a: { b: 2 } }, "a.b")).toBe(2);
    expect(valueAt({ a: [1] }, "a.length")).toBeUndefined();
    expect(valueAt([1], "$")).toEqual([1]);
    expect(keyText(["chatgpt", "claude"])).toBe("chatgpt, claude");
    expect(keyText("two\nlines")).toBe("two lines");
    expect(keyText({})).toBeNull();
    expect(streamRows({ data: [{ n: "4", m: 4 }] }, { rows: "data", keys: {}, measures: { a: "n", b: "m" } })).toMatchObject({ rows: [{ a: null, b: 4 }], more: false, unpriced: false });
    // without: a row with a value at that path is left out, so a sub item its top row counts isn't counted twice.
    const top = { rows: "data", keys: { name: "n" }, measures: { v: "v" }, without: "parent" };
    expect(streamRows({ data: [{ n: "a", v: 10 }, { n: "b", v: 2, parent: 1 }, { n: "c", v: 3, parent: null }, { n: "d", v: 4, parent: "" }, { n: "e", v: 5, parent: { id: 1 } }] }, top)!.rows.map((r) => r.name)).toEqual(["a", "c", "d"]);
    // Money: an amount with no currency is dropped and marked unpriced; no amount at all isn't.
    const money = { money: { currencyKey: "currency", measures: new Set(["paid"]), minorUnits: false, accountCurrency: null } };
    const priced = { rows: "data", keys: { currency: "c" }, measures: { paid: "a" } };
    expect(streamRows({ data: [{ a: 5, c: "USD" }, { a: null, c: null }, { c: null }] }, priced, money)).toMatchObject({ rows: [{ paid: 5 }, { paid: null }, { paid: null }], unpriced: false });
    expect(streamRows({ data: [{ a: 5, c: "USD" }, { a: 7 }] }, priced, money)).toMatchObject({ rows: [{ paid: 5 }, { currency: null, paid: null }], unpriced: true });
    expect(streamRows({ data: {} }, { rows: "data", keys: {}, measures: {} })).toBeNull();
    // keepUnpriced (the cap check alone) keeps the amount in any currency instead; never an amount in minor units.
    const kept = streamRows({ data: [{ a: 5, c: "USD" }, { a: 7 }, { a: 9, c: "Dollar" }] }, priced, { money: { ...money.money, keepUnpriced: true } });
    expect(kept).toMatchObject({ rows: [{ currency: "USD", paid: 5 }, { currency: ANY_CURRENCY, paid: 7 }, { currency: ANY_CURRENCY, paid: 9 }], unpriced: false });
    expect(unreadMeasuresOf(kept!.tally)).toEqual([]);
    expect(streamRows({ data: [{ a: 700 }] }, priced, { money: { ...money.money, minorUnits: true, keepUnpriced: true } })).toMatchObject({ rows: [{ currency: null, paid: null }], unpriced: true });
    expect(jsonIn('Some words.\n{"a":1}\nMore words.')).toEqual({ a: 1 });
    // A list in words is the list, whichever opening comes first, and braces after it don't matter.
    expect(jsonIn('Rows:\n[{"a":1},{"a":2}]\nSee {docs}.')).toEqual([{ a: 1 }, { a: 2 }]);
    expect(jsonIn('Note {not json} then {"a":"}"}')).toEqual({ a: "}" });
    expect(jsonIn("no json here")).toBeUndefined();
    expect(jsonIn('{"a": [1, 2}')).toBeUndefined();
    // A page key keeps only the brand's own pages; a day key is a day.
    expect(ownPage("https://acme.example/pricing", "acme.example")).toBe("https://acme.example/pricing");
    expect(ownPage("https://www.acme.example/pricing", "acme.example")).toBe("https://www.acme.example/pricing");
    expect(ownPage("https://rival.example/pricing", "acme.example")).toBeNull();
    expect(ownPage("https://acme.example.rival.example/x", "acme.example")).toBeNull();
    expect(ownPage("/pricing", "acme.example")).toBe("/pricing");
    expect(dayOf("2026-11-20")).toBe("2026-11-20");
    expect(dayOf("2026-11-20T23:30:00-02:00")).toBe("2026-11-21");
    expect(dayOf("2026-11-20T23:30:00-02:00", "America/Los_Angeles")).toBe("2026-11-20");
    expect(dayOf("20 Nov 2026")).toBeNull();
    expect(callArgs({ args: { x: 1 }, fill: { y: "page" } }, {})).toBeNull();
    expect(callArgs({ args: { x: 1 }, fill: { y: "from" } }, { from: "2026-11-01" })).toEqual({ x: 1, y: "2026-11-01" });
  });
});

describe("each measure judged on its own", () => {
  const block = { rows: "results", keys: { day: "d", currency: "money.currency" }, measures: { reserved: "reserved", available: "available", paid: "money.amount" } };
  const rules = { numbersAsText: true, money: { currencyKey: "currency", measures: new Set(["paid"]), minorUnits: false, accountCurrency: null } };
  const unread = (results: unknown[], over: Partial<typeof rules> = {}) => {
    const r = streamRows({ results }, block, { ...rules, ...over });
    return r ? { unread: r.unread ?? false, measures: unreadMeasuresOf(r.tally) } : null;
  };
  it("flags a measure absent on every row, though the others are read", () => {
    expect(unread([{ d: "2026-01-01", reserved_quantity: "1000", available: "420", money: { amount: "5", currency: "USD" } }])).toEqual({ unread: false, measures: ["reserved"] });
    // Absent on one row and read on another is read.
    expect(unread([{ d: "2026-01-01", reserved: "1000", available: "420", money: null }, { d: "2026-01-02", available: "1", money: null }])).toEqual({ unread: false, measures: [] });
    // Every measure absent on every row is the shape as a whole.
    expect(unread([{ d: "2026-01-01", x: 1 }])).toEqual({ unread: true, measures: ["reserved", "available", "paid"] });
  });
  it("flags a measure that holds something that isn't a number or nothing, on any row", () => {
    // (A list is a count of its items, as a manifest can ask for.)
    for (const bad of [{ value: "1000" }, "1,000", "10,000,000.000000", "one thousand", true]) {
      expect(unread([{ d: "2026-01-01", reserved: bad, available: "420", money: null }]), JSON.stringify(bad)).toEqual({ unread: false, measures: ["reserved"] });
    }
    // Text where an object should be, and an object where a number should be.
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: "12000000.00" }])).toEqual({ unread: false, measures: ["paid"] });
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: { amount: { value: "5" }, currency: "USD" } }])).toEqual({ unread: false, measures: ["paid"] });
  });
  it("flags money whose every amount was left out for want of a currency, unless the cap check keeps it", () => {
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: { amount: "5" } }])).toEqual({ unread: false, measures: ["paid"] });
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: { amount: "5" } }, { d: "2026-01-02", reserved: "1", available: "2", money: { amount: "6", currency: "EUR" } }])).toEqual({ unread: false, measures: [] });
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: { amount: "5" } }], { money: { ...rules.money, keepUnpriced: true } } as never)).toEqual({ unread: false, measures: [] });
  });
  it("never flags real nothing: a null, a null or empty object on the way, an empty list, or no rows", () => {
    expect(unread([{ d: "2026-01-01", reserved: null, available: "", money: null }])).toEqual({ unread: false, measures: [] });
    expect(unread([{ d: "2026-01-01", reserved: "1", available: "2", money: {} }])).toEqual({ unread: false, measures: [] });
    expect(unread([])).toEqual({ unread: false, measures: [] });
    const listed = streamRows({ results: [{ d: "2026-11-18", results: [] }] }, { rows: "results", keys: { day: "d" }, measures: { paid: "results.0.amount" } });
    expect(listed!.unread).toBeUndefined();
    expect(unreadMeasuresOf(listed!.tally)).toEqual([]);
    // A one row read whose summary is null or {} is Carta's "nothing to report".
    const one = { rows: "$", oneRow: true as const, keys: { asOf: "meta.as_of" }, measures: { total: "summary.total", count: "summary.by_type.SAFE" } };
    for (const summary of [null, {}, { total: null, by_type: {} }]) {
      const r = streamRows({ meta: { as_of: "2026-12-15" }, summary }, one, { numbersAsText: true })!;
      expect([r.unread ?? false, unreadMeasuresOf(r.tally)], JSON.stringify(summary)).toEqual([false, []]);
    }
    // A summary renamed, or one holding other things, is absent.
    expect(unreadMeasuresOf(streamRows({ meta: { as_of: "2026-12-15" }, summary: { total_invested: "5", by_type: { SAFE: 2 } } }, one, { numbersAsText: true })!.tally)).toEqual(["total"]);
  });
  it("adds a list's pages up before judging", () => {
    const page1 = streamRows({ results: [{ d: "2026-01-01", reserved_quantity: "1", available: "2", money: null }] }, block, rules)!;
    const page2 = streamRows({ results: [{ d: "2026-01-02", reserved: "3", available: "4", money: null }] }, block, rules)!;
    expect(unreadMeasuresOf(page1.tally)).toEqual(["reserved"]);
    expect(unreadMeasuresOf(addTallies(page1.tally, page2.tally))).toEqual([]);
  });
});

describe("one row reads, event times and a refusing tool's reason", () => {
  it("reads the object at a one row path as its only row, and nothing when it isn't one", () => {
    const block = { rows: "$", oneRow: true as const, keys: { link: "link_id" }, measures: { cfVisits: "views" } };
    expect(streamRows({ link_id: "lnk_1", views: 4 }, block)).toEqual({ rows: [{ link: "lnk_1", cfVisits: 4 }], more: false, unpriced: false, tally: { cfVisits: { rows: 1, absent: 0, other: 0, amounts: 0, dropped: 0 } } });
    expect(streamRows([{ link_id: "lnk_1" }], block)).toBeNull();
    expect(streamRows(null, block)).toBeNull();
  });

  it("writes an event's time as a UTC instant, a time with no zone as UTC, and anything else as nothing", () => {
    expect(instantOf("2026-12-01T09:30:00.000Z")).toBe("2026-12-01T09:30:00.000Z");
    expect(instantOf("2026-12-01T10:30:00+01:00")).toBe("2026-12-01T09:30:00.000Z");
    expect(instantOf("2026-12-01 09:30:00")).toBe("2026-12-01T09:30:00.000Z");
    expect(instantOf("2026-12-01")).toBeNull();
    expect(instantOf("yesterday")).toBeNull();
    const rows = streamRows({ data: [{ when: "2026-12-01T09:30:00Z" }] }, { rows: "data", keys: { at: "when" }, measures: {} }, { atKey: "at" });
    expect(rows?.rows).toEqual([{ at: "2026-12-01T09:30:00.000Z" }]);
  });

  it("names a refusing tool's plan, key or rate only where the manifest says, and never keeps its words", () => {
    const withRules = { connect: [{ ...mcpMethod(manifest)!, toolErrors: { code: "error.code", plan: ["plan_restriction"], token: ["unauthorized", "forbidden"], rate: ["rate_limit_exceeded"] } }] };
    const text = (code: string) => [{ type: "text", text: JSON.stringify({ error: { code, message: "Made-up words, maybe echoing ada@example.test" } }) }];
    expect(toolRefusal(withRules, text("plan_restriction"))).toBe("plan_refused");
    expect(toolRefusal(withRules, text("forbidden"))).toBe("token_refused");
    expect(toolRefusal(withRules, text("unauthorized"))).toBe("token_refused");
    expect(toolRefusal(withRules, text("rate_limit_exceeded"))).toBe("rate_limited");
    expect(toolRefusal(withRules, text("not_found"))).toBe("query_refused");
    // An item that isn't there only where the manifest lists its code.
    const withMissing = { connect: [{ ...withRules.connect[0]!, toolErrors: { ...withRules.connect[0]!.toolErrors, missing: ["not_found"] } }] };
    expect(toolRefusal(withMissing, text("not_found"))).toBe("item_not_found");
    const withServer = { connect: [{ ...withRules.connect[0]!, toolErrors: { ...withRules.connect[0]!.toolErrors, server: ["internal_server_error"] } }] };
    expect(toolRefusal(withServer, text("internal_server_error"))).toBe("provider_error");
    // Several paths, tried in order: the first that holds text names the reason.
    const twoPaths = { connect: [{ ...withRules.connect[0]!, toolErrors: { ...withRules.connect[0]!.toolErrors, code: ["error.code", "code"] } }] };
    expect(toolRefusal(twoPaths, text("forbidden"))).toBe("token_refused");
    expect(toolRefusal(twoPaths, [{ type: "text", text: JSON.stringify({ code: "rate_limit_exceeded", message: "Made-up words" }) }])).toBe("rate_limited");
    expect(toolRefusal(twoPaths, [{ type: "text", text: JSON.stringify({ error: { code: 7 }, code: "plan_restriction" }) }])).toBe("plan_refused");
    // A role that can't see the read, only where the manifest lists its code.
    expect(toolRefusal(withRules, text("role_required"))).toBe("query_refused");
    const withRole = { connect: [{ ...withRules.connect[0]!, toolErrors: { ...withRules.connect[0]!.toolErrors, role: ["role_required"] } }] };
    expect(toolRefusal(withRole, text("role_required"))).toBe("role_refused");
    // The account itself: a reason the manifest lists, or a listed reason about the argument that carries it.
    const withAccount = {
      connect: [
        {
          ...withRules.connect[0]!,
          toolErrors: { ...withRules.connect[0]!.toolErrors, code: ["error.code", "code"], role: ["role_required"], missing: ["gone"], account: ["ambiguous"], accountField: { at: ["error.field", "field"], names: ["workspace_id"], codes: ["not_found"] } },
        },
      ],
    };
    const about = (code: string, field: string) => [{ type: "text", text: JSON.stringify({ error: { code, field } }) }];
    expect(toolRefusal(withAccount, text("ambiguous"))).toBe("account_refused");
    expect(toolRefusal(withAccount, about("not_found", "workspace_id"))).toBe("account_refused");
    expect(toolRefusal(withAccount, [{ type: "text", text: JSON.stringify({ code: "not_found", field: "workspace_id" }) }])).toBe("account_refused");
    // A not found on another argument, or with no field, isn't the account.
    expect(toolRefusal(withAccount, about("not_found", "report_id"))).toBe("query_refused");
    expect(toolRefusal(withAccount, text("not_found"))).toBe("query_refused");
    // A refusal about the account argument's shape ("requires workspace_id") is the question refused.
    expect(toolRefusal(withAccount, about("invalid_argument", "workspace_id"))).toBe("query_refused");
    expect(toolRefusal(withAccount, about("gone", "workspace_id"))).toBe("item_not_found");
    expect(toolRefusal(withAccount, about("gone", "report_id"))).toBe("item_not_found");
    expect(toolRefusal(withAccount, about("invalid_argument", "after"))).toBe("query_refused");
    // The role, the key, the pace and the provider's own fault keep their own codes, whatever the field.
    expect(toolRefusal(withAccount, about("role_required", "workspace_id"))).toBe("role_refused");
    expect(toolRefusal(withAccount, about("forbidden", "workspace_id"))).toBe("token_refused");
    expect(toolRefusal(withRules, [{ type: "text", text: "Not JSON at all" }])).toBe("query_refused");
    // Without rules, any refusal is the provider refusing the question, as before.
    expect(toolRefusal(manifest, text("plan_restriction"))).toBe("query_refused");
    expect(toolRefusal({}, text("plan_restriction"))).toBe("query_refused");
  });

  it("names a reason a server puts in the result's _meta or a JSON-RPC error's data, only where the manifest says", () => {
    const method = mcpMethod(manifest)!;
    const words = [{ type: "text", text: "Your key was not recognised. Made-up words, maybe echoing ada@example.test" }];
    const elsewhere = { connect: [{ ...method, toolErrors: { meta: "error_reason", data: "error_reason", token: ["invalid_key"], quota: ["reads_used_up"], rate: ["slow_down"] } }] };
    expect(toolRefusal(elsewhere, words, { error_reason: "invalid_key" })).toBe("token_refused");
    expect(toolRefusal(elsewhere, words, { error_reason: "reads_used_up" })).toBe("quota_used");
    expect(toolRefusal(elsewhere, words, { error_reason: "something_new" })).toBe("query_refused");
    expect(toolRefusal(elsewhere, words)).toBe("query_refused");
    expect(rpcRefusal(elsewhere, { error_reason: "invalid_key", pulls_used: 3 })).toBe("token_refused");
    expect(rpcRefusal(elsewhere, { error_reason: "something_new" })).toBe("query_refused");
    expect(rpcRefusal(elsewhere, undefined)).toBe("query_refused");
    // An ordinary answer whose _meta holds other things is no refusal; one that names a listed reason is.
    expect(silentRefusal(elsewhere, [], undefined, { auth: "ok", calls_used: 3 })).toBeNull();
    expect(silentRefusal(elsewhere, [], undefined, { error_reason: "reads_used_up" })).toBe("quota_used");
    // The text's own reason comes first where a manifest names both places.
    const both = { connect: [{ ...method, toolErrors: { code: "code", meta: "error_reason", token: ["invalid_key"], quota: ["reads_used_up"] } }] };
    expect(toolRefusal(both, [{ type: "text", text: JSON.stringify({ code: "reads_used_up" }) }], { error_reason: "invalid_key" })).toBe("quota_used");
    expect(toolRefusal(both, words, { error_reason: "invalid_key" })).toBe("token_refused");
    // A manifest that names only the text never reads the other two, so every connector before this one answers as it did.
    const textOnly = { connect: [{ ...method, toolErrors: { code: "error.code", token: ["invalid_key"] } }] };
    expect(toolRefusal(textOnly, words, { error: { code: "invalid_key" }, error_reason: "invalid_key" })).toBe("query_refused");
    expect(rpcRefusal(textOnly, { error: { code: "invalid_key" } })).toBe("query_refused");
    expect(rpcRefusal(manifest, { error_reason: "invalid_key" })).toBe("query_refused");
    expect(responseTo([{ jsonrpc: "2.0", id: 3, error: { code: -32001, data: { error_reason: "invalid_key" } } }], 3)).toEqual({ error: { code: -32001, data: { error_reason: "invalid_key" } } });
  });

  it("carries those reasons out of a session, with a tool's _meta beside its answer", async () => {
    const method = mcpMethod(manifest)!;
    const elsewhere = { ...manifest, connect: [{ ...method, toolErrors: { meta: "error_reason", data: "error_reason", token: ["invalid_key"], quota: ["reads_used_up"], rate: ["slow_down"] } }] };
    const server = fakeMcpServer({
      tools: {
        refused: () => ({ isError: true, text: "Not JSON", meta: { error_reason: "invalid_key" } }),
        used_up: () => rpcError(-32001, { error_reason: "reads_used_up" }),
        slow: () => rpcError(-32001, { error_reason: "slow_down" }),
        unknown: () => rpcError(-32602),
        fine: () => withMeta({ data: [1] }, { calls_used: 4 }),
      },
    });
    const call = (tool: string) => withMcpSession({ manifest: elsewhere, connection, token: KEY, url: URL_ }, depsOf(server.transport), (s) => s.callTool(tool, {}));
    expect(await call("refused")).toEqual({ ok: false, code: "token_refused", retryAfterSec: null });
    expect(await call("used_up")).toEqual({ ok: false, code: "quota_used", retryAfterSec: null });
    expect(await call("slow")).toEqual({ ok: false, code: "rate_limited", retryAfterSec: 60 });
    expect(await call("unknown")).toEqual({ ok: false, code: "query_refused", retryAfterSec: null });
    expect(await call("fine")).toMatchObject({ ok: true, result: { meta: { calls_used: 4 }, isError: false } });
  });
});
