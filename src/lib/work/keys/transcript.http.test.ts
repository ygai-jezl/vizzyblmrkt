import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkSession, setOrganisationWorkTranscripts, type RateLimitConfig, type WorkSessionStores } from "@/lib/tenant";
import { FakeTranscriptStore } from "@/lib/tenant/testing/fakeTranscriptStore";
import { __resetTranscriptCaches } from "../sessions/transcript";
import { LUMEN_US, NINA, ORG } from "../testing/fixtures";
import { storedKey } from "../testing/keys";
import { agentId } from "../testing/sessions";
import { makeWorld, T0, type World } from "../testing/world";
import { __resetWorkKeyCaches } from "./auth";
import { KEY_CALL_MESSAGES } from "./words";
import { handleWorkMcp, handleWorkRead, handleWorkSessionEvent, handleWorkTranscriptPart, type WorkKeyHttpDeps } from "./http";

// The hook's transcript door (PUT /api/v2/work/sessions/{id}/transcript/{part}, K's Work slice,
// decision S10) and read_transcript over REST, through the key's gate, on a made up world. The
// part is read as a stream and never whole; keys are made by the code.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let store: FakeTranscriptStore;
let deps: WorkKeyHttpDeps;
let header: string;
let session: string;

const HOST = "app.lumen.test";
const json = async (r: Response) => (await r.json()) as Body;
const line = (text: string) => JSON.stringify({ type: "user", sessionId: agentId(1), timestamp: "2026-11-28T10:02:00.000Z", message: { role: "user", content: text } });

/** Made up transcript lines of words picked at random from a few, so they zip to many chunks but well under 4 MiB. */
function madeUpText(lines: number, words: number): string {
  const pool = ["order", "bread", "van", "cutoff", "sunday", "tuesday", "oven", "shop", "rye", "loaf", "stall", "price", "box", "flour", "dough", "crust"];
  let seed = 7;
  const pick = () => pool[(seed = (seed * 1103515245 + 12345) % 2147483648) % pool.length];
  return Array.from({ length: lines }, () => line(Array.from({ length: words }, pick).join(" "))).join("\n");
}

/** A request whose body is a stream of 64 KB chunks, and whose whole-body readers fail the test. */
function streamed(path: string, zipped: Buffer, headers: Record<string, string> = {}) {
  const chunks: Buffer[] = [];
  for (let i = 0; i < zipped.length; i += 64 * 1024) chunks.push(zipped.subarray(i, i + 64 * 1024));
  let pulled = 0;
  // A high water mark of 0: nothing is read ahead, so `pulled` is what the route asked for.
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (pulled >= chunks.length) return c.close();
        c.enqueue(new Uint8Array(chunks[pulled]!));
        pulled += 1;
      },
    },
    { highWaterMark: 0 },
  );
  const req = new Request(`https://${HOST}${path}`, { method: "PUT", headers: { host: HOST, authorization: header, "content-type": "application/gzip", ...headers }, body: stream, duplex: "half" } as RequestInit);
  const whole: string[] = [];
  for (const m of ["arrayBuffer", "text", "json", "blob", "formData", "bytes"]) {
    Object.defineProperty(req, m, {
      value: () => {
        whole.push(m);
        throw new Error(`the whole body was asked for with ${m}()`);
      },
    });
  }
  return { req, whole, pulled: () => pulled, chunks: chunks.length };
}

const put = (zipped: Buffer, o: { part?: string; offset?: string; scan?: string; id?: string } = {}) =>
  streamed(`/api/v2/work/sessions/${o.id ?? session}/transcript/${o.part ?? "1"}`, zipped, { "x-work-offset": o.offset ?? "4096", "x-work-scan": o.scan ?? "1" });

beforeEach(async () => {
  __resetWorkKeyCaches();
  __resetTranscriptCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  store = new FakeTranscriptStore();
  Object.assign(w.deps, { transcripts: store });
  await setOrganisationWorkTranscripts(ORG, true, NINA, w.control);
  deps = { ...w.deps, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async (_s: string, _c: RateLimitConfig) => false, log: () => {} };
  header = (await storedKey(w.control, NINA, LUMEN_US, { transcripts: true })).header;
  const start = await handleWorkSessionEvent(
    new Request(`https://${HOST}/api/v2/work/sessions/events`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json" }, body: JSON.stringify({ v: 1, event: "start", agentSessionId: agentId(1), source: "startup" }) }),
    deps,
  );
  const b = await json(start);
  expect(b.transcript).toEqual({ on: true, nextPart: 1, offset: 0, minScan: 1 });
  session = b.session;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the transcript door", () => {
  it("keeps a part read as a stream, in many chunks, and never asks for the whole body", async () => {
    // About 12 MB of made up transcript, under the 16 MiB a part may unzip to.
    const text = madeUpText(6000, 340);
    expect(text.length).toBeGreaterThan(12_000_000);
    const r = put(gzipSync(text));
    const res = await handleWorkTranscriptPart(r.req, session, "1", deps);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ part: 1, kept: true, nextPart: 2, offset: 4096, lines: 6000 });
    expect(text.length).toBeLessThan(16 * 1024 * 1024);
    expect(r.whole).toEqual([]);
    expect(r.pulled()).toBe(r.chunks);
    expect(r.chunks).toBeGreaterThan(1);
    expect(store.parts.get(`us/s/${session}/00001.jsonl.gz`)!.chunks).toBeGreaterThan(1);
  });

  it("stops a 30 MB made up transcript at 16 MiB unzipped, keeping nothing and reading no more of it", async () => {
    const text = madeUpText(30, 180_000);
    expect(text.length).toBeGreaterThan(30_000_000);
    const r = put(gzipSync(text));
    const res = await handleWorkTranscriptPart(r.req, session, "1", deps);
    expect(res.status).toBe(413);
    expect(await json(res)).toMatchObject({ error: "part_too_big" });
    expect(r.whole).toEqual([]);
    expect(r.pulled()).toBeLessThan(r.chunks);
    expect(store.count(session)).toBe(0);
    expect((await getWorkSession(ORG, session, "us", w.deps as WorkSessionStores))?.transcript).toMatchObject({ refused: { why: "part_too_big" } });
  });

  it("refuses a bad part number or headers, an unknown session, and a key that records nothing", async () => {
    expect((await handleWorkTranscriptPart(put(gzipSync(line("x")), { offset: "soon" }).req, session, "1", deps)).status).toBe(400);
    expect((await handleWorkTranscriptPart(put(gzipSync(line("x"))).req, session, "0", deps)).status).toBe(400);
    expect(await json(await handleWorkTranscriptPart(put(gzipSync(line("x"))).req, "ws_nosuchsessionaaaaaaa", "1", deps))).toMatchObject({ error: "session_unknown" });
    header = (await storedKey(w.control, NINA, LUMEN_US, { sessions: false })).header;
    expect(await json(await handleWorkTranscriptPart(put(gzipSync(line("x"))).req, session, "1", deps))).toMatchObject({ error: "sessions_off" });
  });

  it("refuses an Antigravity key's part, keeping nothing: its chats are recorded without a transcript", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    header = (await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["work", "sites"], transcripts: true })).header;
    const r = put(gzipSync(line("x")));
    const answer = await handleWorkTranscriptPart(r.req, session, "1", deps);
    expect(answer.status).toBe(403);
    expect(await json(answer)).toMatchObject({ error: "transcripts_app", message: KEY_CALL_MESSAGES.transcripts_app });
    expect(r.pulled()).toBe(0);
  });

  it("answers 404 while Work keys are off, before reading the key", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    const r = put(gzipSync(line("x")));
    expect((await handleWorkTranscriptPart(r.req, session, "1", deps)).status).toBe(404);
    expect(r.pulled()).toBe(0);
  });

  it("reads the kept part back over REST, a page at a time, for the session's person", async () => {
    await handleWorkTranscriptPart(put(gzipSync([line("Add the cut-off."), line("Then the tests.")].join("\n"))).req, session, "1", deps);
    const res = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/sessions/${session}/transcript`, { headers: { host: HOST, authorization: header } }), "read_transcript", { id: session, find: "tests" }, deps);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ session, part: "Part 1 of 1 · page 1 of 1", shown: 1, lines: [{ line: 2, from: "Your person", quoted: "Then the tests." }] });
    expect(T0).toBeTruthy();
  });

  it("reads no transcript through a key once transcripts are off, though its parts are still kept", async () => {
    await handleWorkTranscriptPart(put(gzipSync([line("Add the cut-off."), line("Then the tests.")].join("\n"))).req, session, "1", deps);
    expect(store.count(session)).toBe(1);
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "false");
    const rest = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/sessions/${session}/transcript`, { headers: { host: HOST, authorization: header } }), "read_transcript", { id: session }, deps);
    expect(rest.status).toBe(404);
    const refused = await json(rest);
    expect(refused).toMatchObject({ error: "transcript_none", message: "Transcripts aren't kept on this copy." });
    expect(JSON.stringify(refused)).not.toContain("cut-off");
    const mcp = (body: Body) => handleWorkMcp(new Request(`https://${HOST}/api/mcp/work`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json" }, body: JSON.stringify(body) }), deps);
    const called = await json(await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_transcript", arguments: { id: session } } }));
    expect(called.result).toMatchObject({ isError: true, content: [{ type: "text", text: "Transcripts aren't kept on this copy." }] });
    expect(JSON.stringify(called)).not.toContain("cut-off");
    // Nor is it offered: tools/list leaves read_transcript out, and get_session says why.
    const listed = await json(await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
    expect((listed.result.tools as Body[]).map((t) => t.name)).not.toContain("read_transcript");
    const got = await json(await handleWorkRead(new Request(`https://${HOST}/api/v2/work/sessions/${session}`, { headers: { host: HOST, authorization: header } }), "get_session", { id: session }, deps));
    expect(got.transcript).toBe("Transcripts aren't kept on this copy.");
    // Back on, the same part reads again.
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
    const back = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/sessions/${session}/transcript`, { headers: { host: HOST, authorization: header } }), "read_transcript", { id: session }, deps);
    expect(await json(back)).toMatchObject({ lines: [{ quoted: "Add the cut-off." }, { quoted: "Then the tests." }] });
  });
});
