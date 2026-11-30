import { describe, it, expect, afterEach } from "vitest";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import * as appLines from "../../../src/lib/work/sessions/lines";
import { lockFile, newSessionState, readState, takeLock, takeNotice, updateState } from "../src/workHook/state.js";
import { withAnswer } from "../src/workHook/run.js";
import {
  buildPart,
  completeLines,
  emptyScanState,
  HOOK_OLD_LINE,
  partDue,
  RAW_LINE_MAX,
  readTranscriptLine,
  sendableLine,
  sendTranscript,
  TRANSCRIPT_LINE_MAX,
  type HttpAnswer,
  type PartSender,
} from "../src/workHook/transcript.js";
import { LINE_VECTORS, MADE_UP, SESSION_ID } from "./scan-vectors";
import { answer, tempHome, WORK_SESSION, type TempHome } from "./workHook.helpers";

/**
 * The transcript from the computer (decision S10): the hook keeps what Work keeps, as Work keeps it,
 * after the scan, and sends new complete lines in parts that pick up where the last one stopped.
 */

const hookFile = fileURLToPath(new URL("../src/workHook/transcript.ts", import.meta.url));
const appFile = fileURLToPath(new URL("../../../src/lib/work/sessions/lines.ts", import.meta.url));

/** The line reader's code: from the line cap to the next section. */
function readerOf(file: string, end: string): string {
  const text = readFileSync(file, "utf8");
  const from = text.indexOf("/** The longest line Work keeps");
  const to = text.indexOf(end);
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to);
}

const line = (o: Record<string, unknown>) => JSON.stringify({ sessionId: SESSION_ID, timestamp: "2026-11-28T10:00:00.000Z", cwd: "/home/tom/orders-site", version: "2.1.0", ...o });
const said = (uuid: string, text: string) => line({ type: "user", uuid, message: { role: "user", content: text } });

let home: TempHome | null = null;
afterEach(() => {
  home?.done();
  home = null;
});

/** A chat with its transcript file, its Work session and the transcript on. */
function chat(lines: string[]): { h: TempHome; file: string } {
  const h = tempHome();
  home = h;
  const file = join(h.home, "transcript.jsonl");
  writeFileSync(file, lines.map((l) => `${l}\n`).join(""));
  updateState(h.paths, SESSION_ID, 1_000, (s) => ({ ...s, session: WORK_SESSION, transcriptPath: file, transcript: { on: true, nextPart: 1, offset: 0, minScan: 1 } }));
  return { h, file };
}

/** A fake part route: answers from the list in turn, and keeps each part's lines. */
function parts(answers: Array<(p: { part: number; offset: number }) => HttpAnswer>) {
  const got: Array<{ part: number; offset: number; scan: number; lines: string[] }> = [];
  let i = 0;
  const put: PartSender = async (p) => {
    got.push({ part: p.part, offset: p.offset, scan: p.scan, lines: gunzipSync(p.body).toString("utf8").trim().split("\n") });
    const a = answers[Math.min(i, answers.length - 1)]!;
    i += 1;
    return a(p);
  };
  return { put, got };
}

const kept = (p: { part: number; offset: number }) => answer(201, { part: p.part, kept: true, nextPart: p.part + 1, offset: p.offset });
const send = (h: TempHome, put: PartSender, maxParts = 4) => sendTranscript({ paths: h.paths, agentSessionId: SESSION_ID, put, now: () => 2_000, maxParts, deadline: Number.MAX_SAFE_INTEGER });

describe("the hook's line reader", () => {
  it("is the app's line reader, line for line", () => {
    expect(readerOf(hookFile, "// --- Reading new lines")).toBe(readerOf(appFile, "// --- How a kept line reads"));
  });

  it("replaces a Read of .env.local whole, and an image with its label, as the app does", () => {
    const hookState = emptyScanState();
    const appState = appLines.emptyScanState();
    for (const v of [LINE_VECTORS.readEnvCall, LINE_VECTORS.readEnvResult, LINE_VECTORS.image]) {
      const text = JSON.stringify({ ...v, cwd: "/home/tom/orders-site" });
      const mine = readTranscriptLine(text, { agentSessionId: SESSION_ID, state: hookState });
      expect(mine).toEqual(appLines.readTranscriptLine(text, { agentSessionId: SESSION_ID, state: appState }));
      expect(mine.kind).toBe("kept");
      // Claude Code's own bookkeeping on each line, the folder among it, never leaves the computer.
      if (mine.kind === "kept") expect(mine.json).not.toMatch(/"cwd"|"version"/);
    }
    const result = readTranscriptLine(JSON.stringify(LINE_VECTORS.readEnvResult), { agentSessionId: SESSION_ID, state: { secretCalls: [{ id: "toolu_env", file: ".env.local" }] } });
    expect(result.kind === "kept" && result.json).toContain("[removed: contents of .env.local]");
    expect(result.kind === "kept" && result.json).not.toContain(MADE_UP.envSecret);
    const image = readTranscriptLine(JSON.stringify(LINE_VECTORS.image), { agentSessionId: SESSION_ID, state: emptyScanState() });
    expect(image.kind === "kept" && image.json).toContain("[removed: image]");
  });

  it("leaves bookkeeping and another session's lines out, so Work never refuses a part for them", () => {
    const state = emptyScanState();
    const raw = (text: string) => ({ text, head: text.slice(0, 4096), bytes: Buffer.byteLength(text), end: 0 });
    expect(sendableLine(raw(line({ type: "file-history-snapshot", snapshot: { files: ["a"] } })), SESSION_ID, state)).toBeNull();
    expect(sendableLine(raw(said("u-1", "hi").replace(SESSION_ID, "7f3c2a10-5b9d-4e1f-8c6a-000000000002")), SESSION_ID, state)).toBeNull();
    expect(sendableLine(raw("not json"), SESSION_ID, state)).toBeNull();
    expect(sendableLine(raw(said("u-2", "Read the shop's settings")), SESSION_ID, state)).toContain("Read the shop's settings");
  });

  it("cuts a line longer than Work keeps to its ids and size, and Work takes that label", () => {
    const long = said("u-long", "x".repeat(TRANSCRIPT_LINE_MAX + 10));
    const out = sendableLine({ text: long, head: long.slice(0, 4096), bytes: Buffer.byteLength(long), end: 0 }, SESSION_ID, emptyScanState());
    const label = JSON.parse(out!) as Record<string, unknown>;
    expect(label).toMatchObject({ type: "cut", cutType: "user", uuid: "u-long" });
    expect(out).not.toContain("xxxx");
    const server = appLines.readTranscriptLine(out!, { agentSessionId: SESSION_ID, state: appLines.emptyScanState() });
    expect(server).toMatchObject({ kind: "kept", line: { type: "cut", cutType: "user", uuid: "u-long" } });
  });
});

describe("reading new lines", () => {
  it("waits for a last line Claude Code is still writing", () => {
    const { file } = chat([said("u-1", "one")]);
    appendFileSync(file, said("u-2", "two").slice(0, 30));
    const got = [...completeLines(file, 0)];
    expect(got).toHaveLength(1);
    expect(got[0]!.end).toBe(Buffer.byteLength(said("u-1", "one")) + 1);
  });

  it("reads a line too long to hold from its first bytes only", () => {
    const h = tempHome();
    home = h;
    const file = join(h.home, "long.jsonl");
    const big = said("u-big", "y".repeat(RAW_LINE_MAX + 100));
    writeFileSync(file, `${big}\n${said("u-after", "after")}\n`);
    const got = [...completeLines(file, 0)];
    expect(got.map((g) => g.text === null)).toEqual([true, false]);
    expect(got[0]!.head.length).toBeLessThanOrEqual(4096);
    expect(got[0]!.bytes).toBe(Buffer.byteLength(big));
    const part = buildPart(file, 0, emptyScanState(), { agentSessionId: SESSION_ID })!;
    const sent = gunzipSync(part.body).toString("utf8");
    expect(sent).toContain('"type":"cut"');
    expect(sent).toContain("after");
    expect(sent).not.toContain("yyyy");
  });
});

describe("sending parts", () => {
  it("carries the offset over: the next send starts where the last part stopped", async () => {
    const { h, file } = chat([said("u-1", "one"), said("u-2", "two")]);
    const first = parts([kept]);
    expect(await send(h, first.put)).toBe("sent");
    expect(first.got).toHaveLength(1);
    expect(first.got[0]).toMatchObject({ part: 1, offset: readFileSync(file).length, scan: 1 });
    expect(first.got[0]!.lines).toHaveLength(2);
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ offset: readFileSync(file).length, nextPart: 2 });

    appendFileSync(file, `${said("u-3", "three")}\n`);
    const second = parts([kept]);
    expect(await send(h, second.put)).toBe("sent");
    expect(second.got).toHaveLength(1);
    expect(second.got[0]!.part).toBe(2);
    expect(second.got[0]!.lines).toHaveLength(1);
    expect(second.got[0]!.lines[0]).toContain("three");
    expect(await send(h, parts([kept]).put)).toBe("nothing");
  });

  it("carries a secret file's call to its result in the next part", async () => {
    const { h, file } = chat([JSON.stringify(LINE_VECTORS.readEnvCall)]);
    await send(h, parts([kept]).put);
    expect(readState(h.paths, SESSION_ID)!.scan.secretCalls).toEqual([{ id: "toolu_env", file: ".env.local" }]);
    appendFileSync(file, `${JSON.stringify(LINE_VECTORS.readEnvResult)}\n`);
    const next = parts([kept]);
    await send(h, next.put);
    expect(next.got[0]!.lines[0]).toContain("[removed: contents of .env.local]");
    expect(next.got[0]!.lines[0]).not.toContain(MADE_UP.envSecret);
  });

  it("sends nothing while another hook holds the chat's lock", async () => {
    const { h } = chat([said("u-1", "one")]);
    const release = takeLock(lockFile(h.paths, SESSION_ID), 1_500)!;
    const p = parts([kept]);
    expect(await send(h, p.put)).toBe("busy");
    expect(p.got).toHaveLength(0);
    release();
    expect(await send(h, p.put)).toBe("sent");
  });

  it("takes Work's place when a part comes out of order, and sends again", async () => {
    const { h } = chat([said("u-1", "one")]);
    updateState(h.paths, SESSION_ID, 1_000, (s) => ({ ...s, nextPart: 1 }));
    const p = parts([() => answer(409, { error: "part_order", nextPart: 3, offset: 0 }), kept]);
    expect(await send(h, p.put)).toBe("sent");
    expect(p.got.map((g) => g.part)).toEqual([1, 3]);
    expect(readState(h.paths, SESSION_ID)!.nextPart).toBe(4);
  });

  it("keeps its place when Work is busy or doesn't answer, to send again later", async () => {
    const { h } = chat([said("u-1", "one")]);
    expect(await send(h, parts([() => answer(429, { error: "uploads_busy" })]).put)).toBe("failed");
    expect(await send(h, parts([() => answer(0, null)]).put)).toBe("failed");
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ offset: 0, nextPart: 1 });
  });

  it("stops for an out of date hook, says so at the next start, and an answer doesn't turn it back on", async () => {
    const { h } = chat([said("u-1", "one")]);
    const message = "Update the hook: run npx -y @yougrowai/node@0.6.1 work-hook install https://app.hearth.example";
    expect(await send(h, parts([() => answer(409, { error: "hook_old", message })]).put)).toBe("off");
    const s = readState(h.paths, SESSION_ID)!;
    expect(s.transcript).toEqual({ on: false, why: "hook_old", message });
    expect(takeNotice(h.paths)).toBe(`${HOOK_OLD_LINE} ${message}`);
    expect(takeNotice(h.paths)).toBeNull();
    expect(withAnswer(s, { session: WORK_SESSION, transcript: { on: true, nextPart: 1, offset: 0, minScan: 2 } }).transcript).toEqual(s.transcript);
    expect(withAnswer(s, { session: WORK_SESSION, transcript: { on: true, nextPart: 1, offset: 0, minScan: 1 } }).transcript).toMatchObject({ on: true });
  });

  it("moves past lines Work won't take, and stops when transcripts are off", async () => {
    const { h, file } = chat([said("u-1", "one")]);
    expect(await send(h, parts([() => answer(400, { error: "not_transcript" })]).put)).toBe("nothing");
    expect(readState(h.paths, SESSION_ID)).toMatchObject({ offset: readFileSync(file).length, refusedParts: 1 });
    appendFileSync(file, `${said("u-2", "two")}\n`);
    expect(await send(h, parts([() => answer(403, { error: "transcripts_off", message: "Hearth Bakery doesn't keep full transcripts of coding sessions." })]).put)).toBe("off");
    expect(readState(h.paths, SESSION_ID)!.transcript).toMatchObject({ on: false, why: "transcripts_off" });
  });

  it("is due at half a megabyte waiting, or after ten quiet minutes", () => {
    const { file } = chat([said("u-1", "one")]);
    const s = { ...newSessionState(SESSION_ID, 0), transcriptPath: file, transcript: { on: true as const, nextPart: 1, offset: 0, minScan: 1 }, lastPartAt: 0 };
    expect(partDue(s, 60_000)).toBe(false);
    expect(partDue(s, 10 * 60_000)).toBe(true);
    expect(partDue({ ...s, transcript: { on: false, why: "copy", message: "" } }, 10 * 60_000)).toBe(false);
  });
});
