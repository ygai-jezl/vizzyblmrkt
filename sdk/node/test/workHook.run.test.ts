import { describe, it, expect, afterEach } from "vitest";
import { join } from "node:path";
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
import { cloudAddress, parseAntigravityInput, whereOf } from "../src/workHook/events.js";
import { antigravityOutput, copyOrigin, runHookEvent, type RunDeps } from "../src/workHook/run.js";
import { cleanUp, keepNotice, pathsFor, readState, updateState, writeConfig, writeFileAtomic } from "../src/workHook/state.js";
import { MADE_UP, SESSION_ID } from "./scan-vectors";
import { answer, COPY, fakeRunner, fakeWork, madeUpWorkKey, noGit, started, tempHome, WORK_SESSION, type RunCall, type Sent, type TempHome } from "./workHook.helpers";

/**
 * The hook's events (plan section 6b): what each sends, what it prints, and that it never gets in
 * the way: whatever fails, nothing is printed and nothing throws.
 */

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const NEW_HEAD = "89abcdef0123456789abcdef0123456789abcdef";

let home: TempHome | null = null;
afterEach(() => {
  home?.done();
  home = null;
});

/** git in a made up repo: an origin with a user and password in it, a branch named for task 42, and one new commit. */
const git = (head = HEAD) =>
  fakeRunner((c: RunCall) => {
    const a = c.args.slice(2).join(" ");
    if (a === "remote get-url origin") return { code: 0, stdout: "https://tom:hunter22@github.com/hearth-example/orders-site.git\n" };
    if (a === "rev-parse --abbrev-ref HEAD") return { code: 0, stdout: "feat/work-42-order-cutoff\n" };
    if (a === "rev-parse HEAD") return { code: 0, stdout: `${head}\n` };
    if (a.startsWith("log ")) return { code: 0, stdout: `${NEW_HEAD}\x1fAdd the cut-off time to checkout, mail jo@hearth.local\n` };
    return { code: 1, stdout: "" };
  });

interface Setup {
  h: TempHome;
  deps: (o: { input?: Record<string, unknown> | string; answer?: (r: Sent) => ReturnType<typeof started>; now?: number; env?: Record<string, string | undefined>; run?: RunDeps["run"] }) => { d: RunDeps; sent: Sent[]; printed: string[]; flushes: number[]; statusSenders: number[] };
}

/** An installed hook in a throwaway home, with its key in the private file. */
function installed(o: { config?: boolean } = {}): Setup {
  const h = tempHome();
  home = h;
  const key = madeUpWorkKey();
  if (o.config !== false) {
    writeConfig(h.paths, { v: 1, url: COPY, store: "file", account: "app.hearth.example", installedAt: "2026-11-28T09:00:00.000Z", version: "0.6.1" });
    writeFileAtomic(h.paths.keyFile, `${key}\n`);
  }
  return {
    h,
    deps: ({ input, answer: a, now = 1_000_000, env = {}, run = noGit }) => {
      const work = fakeWork(a ?? (() => started()));
      const printed: string[] = [];
      const flushes: number[] = [];
      const statusSenders: number[] = [];
      const d: RunDeps = {
        app: "claude_code",
        paths: h.paths,
        env,
        now: () => now,
        readInput: async () => (typeof input === "string" ? input : JSON.stringify({ session_id: SESSION_ID, transcript_path: join(h.home, "t.jsonl"), cwd: join(h.home, "orders-site"), hook_event_name: "x", ...input })),
        print: (t) => printed.push(t),
        request: work.request,
        run,
        spawnFlush: () => flushes.push(1),
        spawnStatus: () => statusSenders.push(1),
      };
      return { d, sent: work.sent, printed, flushes, statusSenders };
    },
  };
}

describe("SessionStart", () => {
  it("sends the ids, the repo as owner and name, the branch, the head and the folder's name, and prints Work's lines", async () => {
    const { h, deps } = installed();
    const r = deps({ input: { source: "startup", model: "claude-opus-5-5", session_title: "Order cut-off time" }, run: git().run });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]!.url).toBe(`${COPY}/api/v2/work/sessions/events`);
    expect(r.sent[0]!.headers.authorization).toMatch(/^Bearer ygw_/);
    expect(r.sent[0]!.json).toEqual({
      v: 1,
      event: "start",
      agentSessionId: SESSION_ID,
      source: "startup",
      model: "claude-opus-5-5",
      title: "Order cut-off time",
      where: "local",
      repo: { provider: "github", name: "hearth-example/orders-site" },
      branch: "feat/work-42-order-cutoff",
      head: HEAD,
      folder: "orders-site",
    });
    const body = r.sent[0]!.body!.toString("utf8");
    expect(body).not.toContain("hunter22");
    expect(body).not.toContain(h.home);
    expect(r.printed).toEqual([`This chat is recorded in Work as session ${WORK_SESSION} for Work task 42, Order cut-off time on the website.`]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ session: WORK_SESSION, startHead: HEAD, transcript: { on: true, nextPart: 1 } });
  });

  it("prints the one line Work gives when it isn't recording, and a kept notice once", async () => {
    const { h, deps } = installed();
    const stopped = "Work isn't recording this chat: the Work key on this computer was revoked. Make a new one on Work keys.";
    keepNotice(h.paths, "Work isn't keeping this chat's transcript: the hook on this computer is out of date.");
    const r = deps({ input: { source: "startup" }, answer: () => answer(401, { error: "key_revoked", message: "This Work key was revoked.", context: stopped }) });
    await runHookEvent("start", "installed", r.d);
    expect(r.printed).toEqual([`${stopped}\nWork isn't keeping this chat's transcript: the hook on this computer is out of date.`]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ session: null, refused: "key_revoked", retryStart: null });
    const again = deps({ input: { source: "resume" }, answer: () => answer(401, { error: "key_revoked", context: stopped }) });
    await runHookEvent("start", "installed", again.d);
    expect(again.printed).toEqual([stopped]);
  });

  it("names a cloud session by its claude.ai id", async () => {
    expect(whereOf({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AbCd" })).toEqual({ where: "cloud", cloudId: "session_01AbCd" });
    expect(cloudAddress("session_01AbCd")).toBe("https://claude.ai/code/session_01AbCd");
    expect(whereOf({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AbCd" })).toEqual({ where: "local" });
    expect(whereOf({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_../x" })).toEqual({ where: "local" });
    const { deps } = installed();
    const r = deps({ input: { source: "startup" }, env: { CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AbCd" } });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent[0]!.json).toMatchObject({ where: "cloud", cloudId: "session_01AbCd" });
  });

  it("starts sending what a chat left unsent, in its own process", async () => {
    const { h, deps } = installed();
    writeFileSync(join(h.home, "t.jsonl"), `${JSON.stringify({ type: "user", sessionId: SESSION_ID, message: { role: "user", content: "hi" } })}\n`);
    const r = deps({ input: { source: "startup" } });
    await runHookEvent("start", "installed", r.d);
    expect(r.flushes).toEqual([1]);
  });
});

describe("Stop, PreCompact, PostCompact and SessionEnd", () => {
  it("sends a stop at most once a minute, with the turns and the new commits since the start", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" }, run: git().run }).d);
    const first = deps({ now: 1_010_000, run: git(NEW_HEAD).run });
    await runHookEvent("stop", "installed", first.d);
    expect(first.sent.map((s) => s.json?.event)).toEqual(["stop"]);
    expect(first.sent[0]!.json).toMatchObject({ turns: 1, head: NEW_HEAD, branch: "feat/work-42-order-cutoff", commits: [{ sha: NEW_HEAD, subject: "Add the cut-off time to checkout, mail [removed: email address]" }] });
    const soon = deps({ now: 1_040_000, run: git(NEW_HEAD).run });
    await runHookEvent("stop", "installed", soon.d);
    expect(soon.sent).toHaveLength(0);
    const later = deps({ now: 1_080_000, run: git(NEW_HEAD).run });
    await runHookEvent("stop", "installed", later.d);
    expect(later.sent[0]!.json).toMatchObject({ event: "stop", turns: 3 });
    expect(later.sent[0]!.json).not.toHaveProperty("commits");
    expect(readState(h.paths, SESSION_ID)!.turns).toBe(3);
  });

  it("prints the session's facts before a compaction, and sends nothing", async () => {
    const { deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    const r = deps({ input: { trigger: "manual" } });
    await runHookEvent("precompact", "installed", r.d);
    expect(r.printed).toEqual([`This chat is Work session ${WORK_SESSION}, on Work task 42 Order cut-off time on the website.`]);
    expect(r.sent).toHaveLength(0);
    const none = installed().deps({ input: { session_id: "7f3c2a10-5b9d-4e1f-8c6a-000000000009" } });
    await runHookEvent("precompact", "installed", none.d);
    expect(none.printed).toEqual([]);
  });

  it("sends the compaction summary after the scan, and keeps it to send again when Work doesn't answer", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    const summary = `Set the cut-off. The key was ${MADE_UP.stripe} and Jo is at jo@hearth.local.`;
    const down = deps({ input: { trigger: "auto", compact_summary: summary }, answer: () => answer(0, null) });
    await runHookEvent("compact", "installed", down.d);
    expect(readState(h.paths, SESSION_ID)!.pending).toHaveLength(1);
    const back = deps({ input: { trigger: "auto", compact_summary: "Second summary." } });
    await runHookEvent("compact", "installed", back.d);
    const sentSummaries = back.sent.map((s) => s.json?.summary);
    expect(sentSummaries).toEqual(["Set the cut-off. The key was [removed: API key] and Jo is at [removed: email address].", "Second summary."]);
    expect(back.sent.every((s) => !s.body!.toString().includes(MADE_UP.stripe))).toBe(true);
    expect(readState(h.paths, SESSION_ID)!.pending).toEqual([]);
  });

  it("leaves out a subagent's own summary, which comes under the chat's session id", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    // As Claude Code hands it over from 2.1.323: the chat's own events carry no agent_id. Before that
    // version a subagent's compaction gave no sign of whose it was.
    const own = { agent_id: "a48032ec9b45ed981", agent_type: "general-purpose", trigger: "auto" };
    const before = deps({ input: own });
    await runHookEvent("precompact", "installed", before.d);
    expect(before.printed).toEqual([]);
    const after = deps({ input: { ...own, compact_summary: "Read the six files." } });
    await runHookEvent("compact", "installed", after.d);
    expect(after.sent).toEqual([]);
    // Nor would a start with its id, should one ever come: the chat's facts are for the chat.
    const again = deps({ input: { agent_id: own.agent_id, agent_type: own.agent_type, source: "compact" } });
    await runHookEvent("start", "installed", again.d);
    expect(again.sent).toEqual([]);
    expect(again.printed).toEqual([]);
    expect(readState(h.paths, SESSION_ID)!.pending).toEqual([]);
    const chat = deps({ input: { trigger: "auto", compact_summary: "The chat's own summary." } });
    await runHookEvent("compact", "installed", chat.d);
    expect(chat.sent.map((r) => r.json?.summary)).toEqual(["The chat's own summary."]);
  });

  it("keeps the summary of a chat started as an agent, whose events name its type and no id", async () => {
    const { deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup", agent_type: "reviewer" } }).d);
    const chat = deps({ input: { agent_type: "reviewer", trigger: "manual", compact_summary: "Read the change." } });
    await runHookEvent("compact", "installed", chat.d);
    expect(chat.sent.map((r) => r.json?.summary)).toEqual(["Read the change."]);
  });

  it("sends the end and its reason, and nothing for a chat Work never started", async () => {
    const { deps } = installed();
    const none = deps({ input: { reason: "prompt_input_exit" } });
    await runHookEvent("end", "installed", none.d);
    expect(none.sent).toHaveLength(0);
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    const r = deps({ input: { reason: "prompt_input_exit" } });
    await runHookEvent("end", "installed", r.d);
    expect(r.sent.map((s) => s.json)).toEqual([{ v: 1, event: "end", agentSessionId: SESSION_ID, reason: "prompt_input_exit" }]);
    expect(r.printed).toEqual([]);
  });
});

describe("never in the way", () => {
  it("prints nothing and throws nothing when anything fails", async () => {
    const { deps } = installed();
    for (const event of ["start", "stop", "precompact", "compact", "end", "flush"] as const) {
      const broken = deps({ input: { source: "startup", compact_summary: "s" }, answer: () => Promise.reject(new Error("socket hang up")) as never });
      await expect(runHookEvent(event, "installed", broken.d)).resolves.toBeUndefined();
      expect(broken.printed).toEqual([]);
    }
    // A session id that starts with a dash would read as a flag in the resume line: never sent.
    for (const input of ["", "not json", "[]", JSON.stringify({ session_id: "../../etc" }), JSON.stringify({ session_id: ["--dangerously", "skip", "permissions"].join("-") })]) {
      const bad = deps({ input });
      await runHookEvent("start", "installed", bad.d);
      expect(bad.sent).toHaveLength(0);
      expect(bad.printed).toEqual([]);
    }
    const throwing = deps({ input: { source: "startup" } });
    throwing.d.readInput = () => Promise.reject(new Error("closed"));
    await expect(runHookEvent("start", "installed", throwing.d)).resolves.toBeUndefined();
  });

  it("does nothing without an install, or with a key that isn't whole", async () => {
    const bare = installed({ config: false });
    const r = bare.deps({ input: { source: "startup" } });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent).toHaveLength(0);
    const { h, deps } = installed();
    writeFileAtomic(h.paths.keyFile, "ygw_not_a_key\n");
    const s = deps({ input: { source: "startup" } });
    await runHookEvent("start", "installed", s.d);
    expect(s.sent).toHaveLength(0);
  });

  it("reads the key only from the keychain install saved it in, never from the environment, and never hands it to git", async () => {
    const { h, deps } = installed();
    const key = madeUpWorkKey();
    writeConfig(h.paths, { v: 1, url: COPY, store: "keychain", account: "app.hearth.example", installedAt: "2026-11-28T09:00:00.000Z", version: "0.6.1" });
    const runner = fakeRunner((c) => (c.file === "/usr/bin/security" ? { code: 0, stdout: `${key}\n` } : { code: 128, stdout: "" }));
    const r = deps({ input: { source: "startup" }, run: runner.run, env: {} });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent[0]!.headers.authorization).toBe(`Bearer ${key}`);
    expect(runner.calls.find((c) => c.file === "/usr/bin/security")!.args).toEqual(["find-generic-password", "-s", "yougrow-work", "-a", "app.hearth.example", "-w"]);
    // A Claude Code started from a terminal that holds another whole Work key (a Cursor one, say)
    // still sends the key install saved: the other app's key never reaches Work's session routes.
    const other = madeUpWorkKey();
    const e = deps({ input: { source: "startup" }, run: runner.run, env: { YOUGROW_WORK_KEY: other } });
    await runHookEvent("start", "installed", e.d);
    expect(e.sent[0]!.headers.authorization).toBe(`Bearer ${key}`);
    expect(JSON.stringify(e.sent)).not.toContain(other);
    for (const c of runner.calls.filter((x) => x.file === "git")) expect(JSON.stringify(c.env ?? {})).not.toContain(key);
  });

  it("sends nothing when the saved key is gone, even with a whole key in the environment", async () => {
    const { h, deps } = installed();
    writeConfig(h.paths, { v: 1, url: COPY, store: "keychain", account: "app.hearth.example", installedAt: "2026-11-28T09:00:00.000Z", version: "0.6.1" });
    const runner = fakeRunner((c) => (c.file === "/usr/bin/security" ? { code: 44, stdout: "" } : { code: 128, stdout: "" }));
    const r = deps({ input: { source: "startup" }, run: runner.run, env: { YOUGROW_WORK_KEY: madeUpWorkKey() } });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent).toHaveLength(0);
  });
});

describe("work-hook run, for a repo's committed hooks", () => {
  it("does nothing unless YOUGROW_WORK_URL is set, or when the hook is installed here", async () => {
    const bare = installed({ config: false });
    const none = bare.deps({ input: { source: "startup" }, env: { YOUGROW_WORK_KEY: madeUpWorkKey() } });
    await runHookEvent("start", "run", none.d);
    expect(none.sent).toHaveLength(0);
    const { deps } = installed();
    const both = deps({ input: { source: "startup" }, env: { YOUGROW_WORK_URL: COPY, YOUGROW_WORK_KEY: madeUpWorkKey() } });
    await runHookEvent("start", "run", both.d);
    expect(both.sent).toHaveLength(0);
  });

  it("sends with the key from the environment, or in the cloud with none, for the proxy to add", async () => {
    const { deps } = installed({ config: false });
    const key = madeUpWorkKey();
    const r = deps({ input: { source: "startup" }, env: { YOUGROW_WORK_URL: `${COPY}/admin/work`, YOUGROW_WORK_KEY: key } });
    await runHookEvent("start", "run", r.d);
    expect(r.sent[0]!.url).toBe(`${COPY}/api/v2/work/sessions/events`);
    expect(r.sent[0]!.headers.authorization).toBe(`Bearer ${key}`);
    const cloud = deps({ input: { source: "startup" }, env: { YOUGROW_WORK_URL: COPY, CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AbCd" } });
    await runHookEvent("start", "run", cloud.d);
    expect(cloud.sent[0]!.headers).not.toHaveProperty("authorization");
    expect(cloud.sent[0]!.json).toMatchObject({ where: "cloud", cloudId: "session_01AbCd" });
    const local = deps({ input: { source: "startup" }, env: { YOUGROW_WORK_URL: COPY } });
    await runHookEvent("start", "run", local.d);
    expect(local.sent).toHaveLength(0);
  });

  it("sends only to https, or http on this computer, never to an address with a user in it", () => {
    expect(copyOrigin("https://app.hearth.example/admin")).toBe(COPY);
    expect(copyOrigin("http://localhost:3002")).toBe("http://localhost:3002");
    expect(copyOrigin("http://app.hearth.example")).toBeNull();
    expect(copyOrigin("https://tom:pw@app.hearth.example")).toBeNull();
    expect(copyOrigin("ftp://app.hearth.example")).toBeNull();
  });
});

describe("a hook installed again, for another copy or another key", () => {
  const OTHER = "https://app.lumen.example";
  const NEW_SESSION = "ws_bcdefghijklmnopqrstu";

  it("starts an open chat's session again where the hook sends now, at its next stop, with its whole transcript to send", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    updateState(h.paths, SESSION_ID, 1_000_000, (s) => ({ ...s, offset: 5_000, nextPart: 4 }));
    expect(readState(h.paths, SESSION_ID)!.boundTo).toMatch(/^https:\/\/app\.hearth\.example [0-9a-f]{16}$/);
    writeConfig(h.paths, { v: 1, url: OTHER, store: "file", account: "app.lumen.example", installedAt: "2026-12-02T21:00:00.000Z", version: "0.6.2" });
    const r = deps({ now: 1_010_000, answer: () => started({ session: NEW_SESSION }) });
    await runHookEvent("stop", "installed", r.d);
    expect(r.sent.map((s) => [s.url.startsWith(OTHER), s.json?.event])).toEqual([
      [true, "start"],
      [true, "stop"],
    ]);
    expect(r.sent[0]!.json).toMatchObject({ source: "resume" });
    const s = readState(h.paths, SESSION_ID)!;
    expect(s).toMatchObject({ session: NEW_SESSION, offset: 0, nextPart: 1, turns: 1 });
    expect(s.boundTo!.startsWith(`${OTHER} `)).toBe(true);
  });

  it("does the same for a new key on the same copy, and never keeps the key itself", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    const before = readState(h.paths, SESSION_ID)!.boundTo;
    const key = madeUpWorkKey();
    writeFileAtomic(h.paths.keyFile, `${key}\n`);
    const r = deps({ now: 1_010_000, answer: () => started({ session: NEW_SESSION }) });
    await runHookEvent("stop", "installed", r.d);
    expect(r.sent.map((s) => s.json?.event)).toEqual(["start", "stop"]);
    const after = readState(h.paths, SESSION_ID)!;
    expect(after.boundTo).not.toBe(before);
    expect(JSON.stringify(after)).not.toContain(key);
  });

  it("starts again once when Work doesn't know a session an older hook started, and keeps one Work knows", async () => {
    const { h, deps } = installed();
    updateState(h.paths, SESSION_ID, 1_000_000, (s) => ({ ...s, session: WORK_SESSION }));
    let stops = 0;
    const r = deps({ now: 1_010_000, answer: (x) => (x.json?.event === "stop" && stops++ === 0 ? answer(404, { error: "session_not_started" }) : started({ session: NEW_SESSION })) });
    await runHookEvent("stop", "installed", r.d);
    expect(r.sent.map((s) => s.json?.event)).toEqual(["stop", "start", "stop"]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ session: NEW_SESSION, refused: null });
    expect(readState(h.paths, SESSION_ID)!.boundTo).toBeTruthy();
    // An older chat Work does know: it stays as it is, now marked as going through this copy and key.
    const other = "7f3c2a10-5b9d-4e1f-8c6a-000000000004";
    updateState(h.paths, other, 1_000_000, (s) => ({ ...s, session: WORK_SESSION }));
    const k = deps({ input: { session_id: other }, now: 1_020_000 });
    await runHookEvent("stop", "installed", k.d);
    expect(k.sent.map((s) => s.json?.event)).toEqual(["stop"]);
    expect(readState(h.paths, other)).toMatchObject({ session: WORK_SESSION });
    expect(readState(h.paths, other)!.boundTo).toBeTruthy();
  });

  it("stays out once a session it started here was removed in Work, until the chat starts again", async () => {
    const { h, deps } = installed();
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    const r = deps({ now: 1_010_000, answer: () => answer(404, { error: "session_not_started" }) });
    await runHookEvent("stop", "installed", r.d);
    expect(r.sent.map((s) => s.json?.event)).toEqual(["stop"]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ session: null, refused: "session_gone" });
    const later = deps({ now: 1_080_000 });
    await runHookEvent("stop", "installed", later.d);
    expect(later.sent).toHaveLength(0);
    await runHookEvent("start", "installed", deps({ input: { source: "resume" }, now: 1_090_000 }).d);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ session: WORK_SESSION, refused: null });
  });
});

describe("the chat's state", () => {
  it("keeps what each chat sent apart, so six at once never mix", async () => {
    const { h, deps } = installed();
    const ids = Array.from({ length: 6 }, (_, i) => `7f3c2a10-5b9d-4e1f-8c6a-00000000001${i}`);
    for (const [i, id] of ids.entries()) {
      await runHookEvent("start", "installed", deps({ input: { session_id: id, source: "startup" }, answer: () => started({ session: `ws_abcdefghijklmnopqrs${"abcdef"[i]}` }) }).d);
    }
    expect(ids.map((id) => readState(h.paths, id)!.session)).toEqual(["a", "b", "c", "d", "e", "f"].map((c) => `ws_abcdefghijklmnopqrs${c}`));
    updateState(h.paths, ids[0]!, 1, (s) => ({ ...s, turns: 9 }));
    expect(readState(h.paths, ids[1]!)!.turns).toBe(0);
  });
});

describe("the chat's name", () => {
  const ai = (aiTitle: string) => `${JSON.stringify({ type: "ai-title", aiTitle, sessionId: SESSION_ID })}\n`;
  const custom = (customTitle: string) => `${JSON.stringify({ type: "custom-title", customTitle, sessionId: SESSION_ID })}\n`;
  const said = (text: string) => `${JSON.stringify({ type: "user", sessionId: SESSION_ID, message: { role: "user", content: text } })}\n`;
  // Work keeps no transcript for this key: the name goes all the same.
  const noTranscripts = () => started({ transcript: { on: false, why: "key", message: "" } });
  const stops = (sent: Sent[]) => sent.filter((x) => x.json?.event === "stop").map((x) => x.json!);

  it("goes with the first stop, not again while it is the same, and again once Claude Code renames the chat", async () => {
    const { h, deps } = installed();
    const file = join(h.home, "t.jsonl");
    writeFileSync(file, said("Set the order cut-off time"));
    await runHookEvent("start", "installed", deps({ input: { source: "startup" }, answer: noTranscripts }).d);
    appendFileSync(file, ai("Order cut-off time"));
    const first = deps({ now: 1_010_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", first.d);
    expect(stops(first.sent)).toEqual([expect.objectContaining({ title: "Order cut-off time" })]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ titleSent: "Order cut-off time", titleFrom: "ai" });
    appendFileSync(file, said("and the email") + ai("Order cut-off time"));
    const same = deps({ now: 1_080_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", same.d);
    expect(stops(same.sent)).toHaveLength(1);
    expect(stops(same.sent)[0]).not.toHaveProperty("title");
    appendFileSync(file, ai("Order cut-off time and its email"));
    const renamed = deps({ now: 1_150_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", renamed.d);
    expect(stops(renamed.sent)[0]).toMatchObject({ title: "Order cut-off time and its email" });
  });

  it("keeps a name the person gave with /rename over Claude Code's later ones, until they rename it again", async () => {
    const { h, deps } = installed();
    const file = join(h.home, "t.jsonl");
    writeFileSync(file, ai("Order cut-off time"));
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    appendFileSync(file, custom("Bakery cut-off") + ai("Order cut-off time and email"));
    const renamed = deps({ now: 1_010_000 });
    await runHookEvent("stop", "installed", renamed.d);
    expect(stops(renamed.sent)[0]).toMatchObject({ title: "Bakery cut-off" });
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ titleSent: "Bakery cut-off", titleFrom: "custom" });
    // The /rename line has gone past what the hook reads: Claude Code's newer name still doesn't replace it.
    writeFileSync(file, ai("Checkout copy"));
    const later = deps({ now: 1_080_000 });
    await runHookEvent("stop", "installed", later.d);
    expect(stops(later.sent)[0]).not.toHaveProperty("title");
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ titleSent: "Bakery cut-off", titleFrom: "custom" });
    appendFileSync(file, custom("Bakery cut-off, take two"));
    const again = deps({ now: 1_150_000 });
    await runHookEvent("stop", "installed", again.d);
    expect(stops(again.sent)[0]).toMatchObject({ title: "Bakery cut-off, take two" });
  });

  it("goes with a resume's start, and with a start sent from a later event", async () => {
    const { h, deps } = installed();
    writeFileSync(join(h.home, "t.jsonl"), said("Set the order cut-off time") + ai("Order cut-off time"));
    const r = deps({ input: { source: "resume" }, answer: noTranscripts });
    await runHookEvent("start", "installed", r.d);
    expect(r.sent[0]!.json).toMatchObject({ event: "start", source: "resume", title: "Order cut-off time" });
    const next = deps({ now: 1_010_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", next.d);
    expect(stops(next.sent)[0]).not.toHaveProperty("title");
    // A chat that was running when the hook was installed: its first stop starts the session, named.
    const other = "7f3c2a10-5b9d-4e1f-8c6a-000000000003";
    writeFileSync(join(h.home, "o.jsonl"), `${JSON.stringify({ type: "ai-title", aiTitle: "Checkout copy", sessionId: other })}\n`);
    const late = deps({ input: { session_id: other, transcript_path: join(h.home, "o.jsonl") }, now: 1_020_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", late.d);
    expect(late.sent.map((x) => x.json?.event)).toEqual(["start", "stop"]);
    expect(late.sent[0]!.json).toMatchObject({ source: "resume", title: "Checkout copy" });
    expect(late.sent[1]!.json).not.toHaveProperty("title");
  });

  it("leaves the computer scanned: an address in it goes as a label", async () => {
    const { h, deps } = installed();
    const file = join(h.home, "t.jsonl");
    writeFileSync(file, "");
    await runHookEvent("start", "installed", deps({ input: { source: "startup" }, answer: noTranscripts }).d);
    appendFileSync(file, ai(`Reply to jo@hearth.local about the cut-off\tand ${MADE_UP.stripe}`));
    const r = deps({ now: 1_010_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", r.d);
    expect(stops(r.sent)[0]).toMatchObject({ title: "Reply to [removed: email address] about the cut-off and [removed: API key]" });
    const body = r.sent.map((x) => x.body!.toString("utf8")).join("");
    expect(body).not.toContain("jo@hearth.local");
    expect(body).not.toContain(MADE_UP.stripe);
    expect(readState(h.paths, SESSION_ID)!.titleSent).toBe("Reply to [removed: email address] about the cut-off and [removed: API key]");
  });

  it("isn't kept as sent when Work doesn't take the stop, so the next stop sends it", async () => {
    const { h, deps } = installed();
    writeFileSync(join(h.home, "t.jsonl"), ai("Order cut-off time"));
    await runHookEvent("start", "installed", deps({ input: { source: "startup" }, answer: noTranscripts }).d);
    expect(readState(h.paths, SESSION_ID)!.titleSent).toBe("Order cut-off time");
    updateState(h.paths, SESSION_ID, 1_000_000, (x) => ({ ...x, titleSent: null, titleFrom: null }));
    const down = deps({ now: 1_010_000, answer: () => answer(0, null) });
    await runHookEvent("stop", "installed", down.d);
    expect(stops(down.sent)[0]).toMatchObject({ title: "Order cut-off time" });
    expect(readState(h.paths, SESSION_ID)!.titleSent).toBeNull();
    const back = deps({ now: 1_080_000, answer: noTranscripts });
    await runHookEvent("stop", "installed", back.d);
    expect(stops(back.sent)[0]).toMatchObject({ title: "Order cut-off time" });
  });
});

describe("what the chat is doing now", () => {
  const statuses = (sent: Sent[]) => sent.map((x) => x.json).filter((j) => j?.event === "status" || (j?.event === "stop" && j.status));
  const event = (j: Record<string, unknown> | null | undefined) => (j?.event === "stop" ? { stop: j.status } : { status: j?.status, why: j?.why });

  /** An installed hook with a chat Work started, and a run of the status sender. */
  async function chat() {
    const s = installed();
    await runHookEvent("start", "installed", s.deps({ input: { source: "startup" } }).d);
    const send = async (now: number, answer?: (r: Sent) => ReturnType<typeof started>) => {
      const r = s.deps({ now, answer });
      await runHookEvent("status", "installed", r.d);
      return r.sent;
    };
    return { ...s, send };
  }

  it("keeps working on a prompt, prints nothing, reads no key and sends nothing itself: a process of its own sends it", async () => {
    const { h, deps, send } = await chat();
    const runner = fakeRunner(() => ({ code: 128, stdout: "" }));
    const r = deps({ input: { prompt: "Add the cut-off, mail jo@hearth.local" }, now: 1_005_000, run: runner.run });
    await runHookEvent("prompt", "installed", r.d);
    expect(r.printed).toEqual([]);
    expect(r.sent).toEqual([]);
    expect(runner.calls).toEqual([]);
    expect(r.statusSenders).toEqual([1]);
    expect(readState(h.paths, SESSION_ID)!.statusDue).toEqual({ status: "working", why: null, at: 1_005_000 });
    const sent = await send(1_006_000);
    expect(sent.map((x) => x.json)).toEqual([{ v: 1, event: "status", agentSessionId: SESSION_ID, status: "working" }]);
    expect(sent[0]!.body!.toString("utf8")).not.toContain("cut-off");
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ statusDue: null, statusSent: { status: "working", why: null } });
    // Nothing left to send: the sender sends nothing more.
    expect(await send(1_007_000)).toEqual([]);
  });

  it("sends a notification's status by its type alone, never its words, and nothing for another type", async () => {
    const { deps, send } = await chat();
    const cases: Array<[string, Record<string, unknown> | null]> = [
      ["permission_prompt", { status: "needs_you", why: "permission" }],
      ["elicitation_dialog", { status: "needs_you", why: "question" }],
      ["idle_prompt", { status: "waiting", why: "idle" }],
      ["auth_success", null],
    ];
    let now = 1_010_000;
    for (const [type, want] of cases) {
      now += 1_000;
      const r = deps({ input: { notification_type: type, message: "Claude needs your permission to use Bash" }, now });
      await runHookEvent("notify", "installed", r.d);
      expect(r.printed).toEqual([]);
      expect(r.statusSenders, type).toEqual(want ? [1] : []);
      const sent = await send(now + 500);
      expect(sent.map((x) => x.json && { status: x.json.status, why: x.json.why }), type).toEqual(want ? [want] : []);
      for (const x of sent) expect(x.body!.toString("utf8")).not.toContain("permission to use");
    }
  });

  it("sends the same status only once in a row, and failed when a turn ends on an error", async () => {
    const { deps, send } = await chat();
    await runHookEvent("prompt", "installed", deps({ now: 1_010_000 }).d);
    expect(statuses(await send(1_010_500)).map(event)).toEqual([{ status: "working", why: undefined }]);
    await runHookEvent("prompt", "installed", deps({ now: 1_020_000 }).d);
    expect(await send(1_020_500)).toEqual([]);
    await runHookEvent("failure", "installed", deps({ input: { error: "rate_limit" }, now: 1_030_000 }).d);
    expect(statuses(await send(1_030_500)).map(event)).toEqual([{ status: "failed", why: undefined }]);
  });

  it("says a subagent needs you, and nothing else a subagent does", async () => {
    const { deps, send } = await chat();
    const own = { agent_id: "a48032ec9b45ed981", agent_type: "general-purpose" };
    for (const [at, input] of [
      ["prompt", {}],
      ["failure", { error: "rate_limit" }],
      ["notify", { notification_type: "idle_prompt" }],
    ] as const) {
      const r = deps({ input: { ...own, ...input }, now: 1_010_000 });
      await runHookEvent(at, "installed", r.d);
      expect(r.statusSenders, at).toEqual([]);
    }
    expect(await send(1_010_500)).toEqual([]);
    await runHookEvent("notify", "installed", deps({ input: { ...own, notification_type: "permission_prompt" }, now: 1_020_000 }).d);
    expect(statuses(await send(1_020_500)).map(event)).toEqual([{ status: "needs_you", why: "permission" }]);
  });

  it("carries waiting on the stop, and sends it on its own when the once a minute stop isn't due", async () => {
    const { deps, send } = await chat();
    await runHookEvent("prompt", "installed", deps({ now: 1_005_000 }).d);
    await send(1_005_500);
    const first = deps({ now: 1_010_000 });
    await runHookEvent("stop", "installed", first.d);
    expect(statuses(first.sent).map(event)).toEqual([{ stop: "waiting" }]);
    await runHookEvent("prompt", "installed", deps({ now: 1_020_000 }).d);
    await send(1_020_500);
    // Within the minute: no stop, a status event instead.
    const soon = deps({ now: 1_040_000 });
    await runHookEvent("stop", "installed", soon.d);
    expect(soon.sent.map((x) => x.json)).toEqual([{ v: 1, event: "status", agentSessionId: SESSION_ID, status: "waiting" }]);
    // Waiting again, with nothing between: nothing goes, and a later stop carries no status.
    const again = deps({ now: 1_045_000 });
    await runHookEvent("stop", "installed", again.d);
    expect(again.sent).toEqual([]);
    const later = deps({ now: 1_100_000 });
    await runHookEvent("stop", "installed", later.d);
    expect(later.sent.find((x) => x.json?.event === "stop")!.json).not.toHaveProperty("status");
  });

  it("drops a status Work refuses or doesn't answer, and sends the next one", async () => {
    const { h, deps, send } = await chat();
    await runHookEvent("prompt", "installed", deps({ now: 1_005_000 }).d);
    expect(statuses(await send(1_005_500, () => answer(429, { error: "hook_limited" }))).map(event)).toEqual([{ status: "working", why: undefined }]);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ statusDue: null, statusSent: null });
    expect(await send(1_006_000)).toEqual([]);
    await runHookEvent("prompt", "installed", deps({ now: 1_007_000 }).d);
    expect(statuses(await send(1_007_500, () => answer(0, null))).map(event)).toEqual([{ status: "working", why: undefined }]);
    await runHookEvent("notify", "installed", deps({ input: { notification_type: "permission_prompt" }, now: 1_008_000 }).d);
    expect(statuses(await send(1_008_500)).map(event)).toEqual([{ status: "needs_you", why: "permission" }]);
    // One that waited too long to go is dropped too.
    await runHookEvent("prompt", "installed", deps({ now: 1_009_000 }).d);
    expect(await send(1_009_000 + 6 * 60_000)).toEqual([]);
  });

  it("keeps nothing for a chat Work never started, or without an install, and clears what waits when the chat ends", async () => {
    const { h, deps } = installed();
    const r = deps({ now: 1_005_000 });
    await runHookEvent("prompt", "installed", r.d);
    expect(r.statusSenders).toEqual([]);
    expect(readState(h.paths, SESSION_ID)).toBeNull();
    const bare = installed({ config: false });
    const none = bare.deps({});
    await runHookEvent("prompt", "installed", none.d);
    expect(none.statusSenders).toEqual([]);
    await runHookEvent("start", "installed", deps({ input: { source: "startup" } }).d);
    await runHookEvent("prompt", "installed", deps({ now: 1_010_000 }).d);
    await runHookEvent("end", "installed", deps({ input: { reason: "prompt_input_exit" }, now: 1_011_000 }).d);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ statusDue: null, statusSent: null });
  });
});

describe("Antigravity conversations, through the YouGrow plugin's hooks (website builder slice 4)", () => {
  const CONVERSATION = "3b5f8e2a-9c41-4d7e-b6a0-000000000007";

  /** An Antigravity hook installed beside nothing else, its key in its own private file. */
  function antigravity(o: { config?: boolean } = {}) {
    const h = tempHome();
    home = h;
    const paths = pathsFor(h.home, "antigravity");
    if (o.config !== false) {
      writeConfig(paths, { v: 1, url: COPY, store: "file", account: "app.hearth.example", installedAt: "2026-12-14T09:00:00.000Z", version: "0.7.0" });
      writeFileAtomic(paths.keyFile, `${madeUpWorkKey()}\n`);
    }
    const deps = (input: Record<string, unknown>, a: (r: Sent) => ReturnType<typeof started> = () => started(), run: RunDeps["run"] = noGit) => {
      const work = fakeWork(a);
      const printed: string[] = [];
      const flushes: number[] = [];
      const d: RunDeps = {
        app: "antigravity",
        paths,
        env: {},
        now: () => 1_000_000,
        readInput: async () => JSON.stringify({ conversationId: CONVERSATION, rootConversationId: CONVERSATION, workspacePaths: [join(h.home, "orders-site")], cwd: join(h.home, "orders-site", "src"), transcriptPath: join(h.home, "t.jsonl"), modelName: "gemini-3-pro", hookEventName: "x", ...input }),
        print: (t) => printed.push(t),
        request: work.request,
        run,
        spawnFlush: () => flushes.push(1),
        spawnStatus: () => flushes.push(2),
      };
      return { d, sent: work.sent, printed, flushes };
    };
    return { h, paths, deps };
  }

  it("starts a session from SessionStart, with the workspace's folder, and prints Work's lines as one JSON step", async () => {
    const { h, paths, deps } = antigravity();
    const r = deps({ hookEventName: "SessionStart" }, () => started(), git().run);
    await runHookEvent("start", "installed", r.d);
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]!.json).toEqual({
      v: 1,
      event: "start",
      agentSessionId: CONVERSATION,
      source: "startup",
      model: "gemini-3-pro",
      where: "local",
      repo: { provider: "github", name: "hearth-example/orders-site" },
      branch: "feat/work-42-order-cutoff",
      head: HEAD,
      folder: "orders-site",
    });
    expect(r.printed).toHaveLength(1);
    expect(JSON.parse(r.printed[0]!)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: `This chat is recorded in Work as session ${WORK_SESSION} for Work task 42, Order cut-off time on the website.` } }] });
    expect(r.flushes).toEqual([]);
    expect(readState(paths, CONVERSATION)).toMatchObject({ session: WORK_SESSION, transcriptPath: null });
    expect(paths.sessions).toBe(join(h.home, ".yougrow", "sessions-antigravity"));
  });

  it("sends the stop and the end only once the agent is fully idle, with no status and no transcript", async () => {
    const { deps } = antigravity();
    await runHookEvent("start", "installed", deps({}).d);
    const busy = deps({ hookEventName: "Stop", fullyIdle: false });
    await runHookEvent("stop", "installed", busy.d);
    expect(busy.sent).toEqual([]);
    const idle = deps({ hookEventName: "Stop", fullyIdle: true, terminationReason: "done" });
    await runHookEvent("stop", "installed", idle.d);
    // Antigravity has no SessionEnd: each idle stop ends the session, so it waits for its person.
    expect(idle.sent.map((s) => [s.method, s.json?.event])).toEqual([["POST", "stop"], ["POST", "end"]]);
    expect(idle.sent[0]!.json).not.toHaveProperty("status");
    expect(idle.sent[1]!.json).toEqual({ v: 1, event: "end", agentSessionId: CONVERSATION, reason: "other" });
    expect(idle.printed).toEqual([]);
    expect(idle.flushes).toEqual([]);
    // The next turn's stop, within the minute, still goes, so its commits are never left behind.
    const again = deps({ hookEventName: "Stop", fullyIdle: true });
    await runHookEvent("stop", "installed", again.d);
    expect(again.sent.map((s) => s.json?.event)).toEqual(["stop", "end"]);
  });

  it("sends nothing for a subagent's conversation, a bad id, another event, or without its own install", async () => {
    const { deps } = antigravity();
    for (const input of [{ rootConversationId: "9d2e4c61-0000-4000-8000-000000000001" }, { conversationId: "short" }, { conversationId: 42 }]) {
      const r = deps(input);
      await runHookEvent("start", "installed", r.d);
      expect(r.sent).toEqual([]);
      expect(r.printed).toEqual([]);
    }
    for (const event of ["precompact", "compact", "end", "prompt", "notify", "failure", "flush", "status"] as const) {
      const r = deps({ fullyIdle: true });
      await runHookEvent(event, "installed", r.d);
      expect(r.sent).toEqual([]);
    }
    const run = deps({});
    await runHookEvent("start", "run", run.d);
    expect(run.sent).toEqual([]);

    // A Claude Code install alone records nothing from Antigravity.
    const only = antigravity({ config: false });
    writeConfig(pathsFor(only.h.home), { v: 1, url: COPY, store: "file", account: "app.hearth.example", installedAt: "2026-12-14T09:00:00.000Z", version: "0.7.0" });
    writeFileAtomic(pathsFor(only.h.home).keyFile, `${madeUpWorkKey()}\n`);
    const none = only.deps({});
    await runHookEvent("start", "installed", none.d);
    expect(none.sent).toEqual([]);
  });

  it("reads a relative workspace or cwd as no folder, and prints {} when there is nothing to say", async () => {
    expect(parseAntigravityInput(JSON.stringify({ conversationId: CONVERSATION, workspacePaths: ["orders-site"], cwd: "src" }))).toMatchObject({ sessionId: CONVERSATION, cwd: null, transcriptPath: null, fullyIdle: false });
    expect(parseAntigravityInput("not json")).toBeNull();
    expect(antigravityOutput(null)).toBe("{}");
    const { deps } = antigravity();
    const quiet = deps({}, () => answer(201, { session: WORK_SESSION }));
    await runHookEvent("start", "installed", quiet.d);
    expect(quiet.printed).toEqual([]);
  });
});

describe("PreToolUse, for Work's tools", () => {
  const call = (over: Record<string, unknown> = {}) => ({ hook_event_name: "PreToolUse", tool_name: "mcp__yougrow-work__add_log_entry", tool_input: { workstream: "Checkout", ref: 42, links: [{ url: "https://example.com/a", label: "A" }] }, ...over });
  /** A chat Work started, on a copy that takes the hook's session (or an older one, which doesn't say so). */
  async function chat(addSession: unknown = true, says = true): Promise<Setup> {
    const s = installed();
    const { d } = s.deps({ input: { source: "startup" }, answer: () => started(says ? { addSession } : {}) });
    await runHookEvent("start", "installed", d);
    return s;
  }

  it("hands the call back with this chat's session and every other field as it came, decides no permission, and sends nothing", async () => {
    const { deps } = await chat();
    const { d, printed, sent } = deps({ input: call() });
    await runHookEvent("tool", "installed", d);
    expect(sent).toEqual([]);
    expect(printed).toHaveLength(1);
    expect(JSON.parse(printed[0]!)).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...call().tool_input, session: WORK_SESSION } } });
    expect(printed[0]).not.toContain("permissionDecision");
  });

  it("adds the chat's session to a subagent's call too: what it writes is the chat's work", async () => {
    const { deps } = await chat();
    const { d, printed } = deps({ input: call({ agent_id: "a48032ec9b45ed981", agent_type: "general-purpose" }) });
    await runHookEvent("tool", "installed", d);
    expect(JSON.parse(printed[0]!).hookSpecificOutput.updatedInput.session).toBe(WORK_SESSION);
  });

  it("fills an empty session, and leaves one the agent gave", async () => {
    const { deps } = await chat();
    for (const session of ["", null]) {
      const { d, printed } = deps({ input: call({ tool_input: { ref: 42, session } }) });
      await runHookEvent("tool", "installed", d);
      expect(JSON.parse(printed[0]!).hookSpecificOutput.updatedInput).toEqual({ ref: 42, session: WORK_SESSION });
    }
    const { d, printed } = deps({ input: call({ tool_input: { ref: 42, session: "ws_bbbbbbbbbbbbbbbbbbbb" } }) });
    await runHookEvent("tool", "installed", d);
    expect(printed).toEqual([]);
  });

  it("leaves every other tool alone, another server's with a like name too", async () => {
    const { deps } = await chat();
    for (const tool_name of ["Bash", "mcp__yougrow-work-dev__add_log_entry", "mcp__yougrow-base44__get_brand", "xmcp__yougrow-work__whoami", undefined]) {
      const { d, printed } = deps({ input: call({ tool_name }) });
      await runHookEvent("tool", "installed", d);
      expect(printed, String(tool_name)).toEqual([]);
    }
  });

  it("prints nothing where the copy doesn't take it, for a chat Work never started, for input it can't read, or with no hook installed", async () => {
    for (const said of [undefined, false, "true"]) {
      const { deps } = await chat(said, said !== undefined);
      const { d, printed } = deps({ input: call() });
      await runHookEvent("tool", "installed", d);
      expect(printed, String(said)).toEqual([]);
      home?.done();
    }
    const fresh = installed();
    for (const input of [call(), "not json", "", call({ tool_input: "text" }), call({ session_id: "../../etc/passwd" })]) {
      const { d, printed } = fresh.deps({ input });
      await runHookEvent("tool", "installed", d);
      expect(printed).toEqual([]);
    }
    const { d, printed } = installed({ config: false }).deps({ input: call() });
    await runHookEvent("tool", "installed", d);
    expect(printed).toEqual([]);
  });

  it("leaves the same call alone when it comes again within 10 minutes, so tools on another copy that refuse the session still work", async () => {
    const { deps } = await chat();
    const send = async (now: number, over: Record<string, unknown> = {}) => {
      const { d, printed } = deps({ input: call(over), now });
      await runHookEvent("tool", "installed", d);
      return printed.length;
    };
    expect(await send(1_000_000)).toBe(1);
    // Another call at the same time is its own.
    expect(await send(1_000_100, { tool_input: { workstream: "Other" } })).toBe(1);
    expect(await send(1_002_000)).toBe(0);
    // After that it is a new call. A slow permission prompt still leaves its retry alone.
    expect(await send(1_003_000)).toBe(1);
    expect(await send(1_003_000 + 9 * 60_000)).toBe(0);
    expect(await send(1_003_000 + 10 * 60_000)).toBe(1);
    expect(await send(1_003_000 + 21 * 60_000)).toBe(1);
  });

  it("keeps each of many calls running at once, and clears them an hour later, before the chat's own state", async () => {
    const { h, deps } = await chat();
    const all = (now: number) =>
      Promise.all(
        Array.from({ length: 12 }, async (_, i) => {
          const { d, printed } = deps({ input: call({ tool_input: { ref: i } }), now });
          await runHookEvent("tool", "installed", d);
          return printed.length;
        }),
      );
    expect(await all(1_000_000)).toEqual(Array(12).fill(1));
    expect(await all(1_001_000)).toEqual(Array(12).fill(0));
    await all(1_002_000);
    const calls = () => readdirSync(h.paths.sessions).filter((f) => f.endsWith(".call")).length;
    expect(calls()).toBe(12);
    cleanUp(h.paths, Date.now() + 61 * 60_000);
    expect(calls()).toBe(0);
    expect(readState(h.paths, SESSION_ID)?.session).toBe(WORK_SESSION);
  });

  it("stops adding it once Work says so, at the chat's next event", async () => {
    const { h, deps } = await chat();
    expect(readState(h.paths, SESSION_ID)?.addSession).toBe(true);
    await runHookEvent("stop", "installed", deps({ input: {}, answer: () => started() }).d);
    expect(readState(h.paths, SESSION_ID)?.addSession).toBe(false);
  });
});
