import { describe, expect, it } from "vitest";
import { LINE_VECTORS, MADE_UP, SESSION_ID } from "../../../../sdk/node/test/scan-vectors";
import { cutTranscriptLine, emptyScanState, itemsOfLine, readTranscriptLine, type LineScanState } from "./lines";

// Which transcript lines Work keeps, and how they read (K's Work slice, decision S10). Made up lines.

const read = (line: unknown, state: LineScanState = emptyScanState()) => readTranscriptLine(typeof line === "string" ? line : JSON.stringify(line), { agentSessionId: SESSION_ID, state });
const kept = (line: unknown, state?: LineScanState) => {
  const r = read(line, state);
  if (r.kind !== "kept") throw new Error(`not kept: ${r.kind}`);
  return r;
};

describe("which lines are kept", () => {
  it("keeps messages and tool calls, without Claude Code's bookkeeping or a full path", () => {
    const r = kept({ ...LINE_VECTORS.readEnvCall, cwd: "/home/tom/orders-site", version: "2.0.0", gitBranch: "feat/work-42-cutoff", requestId: "req_1", userType: "external" });
    expect(Object.keys(r.line).sort()).toEqual(["message", "sessionId", "timestamp", "type", "uuid"]);
    expect(r.json).not.toContain("/home/tom/orders-site\"");
    expect(r.json).not.toContain("gitBranch");
  });

  it("leaves out bookkeeping lines, subagents' lines and system lines other than a compaction", () => {
    for (const line of [
      { type: "file-history-snapshot", messageId: "m1", snapshot: {} },
      { type: "queue-operation", operation: "enqueue", sessionId: SESSION_ID },
      { type: "attachment", sessionId: SESSION_ID },
      { type: "user", sessionId: SESSION_ID, isSidechain: true, message: { role: "user", content: "subagent" } },
      { type: "system", subtype: "turn_duration", sessionId: SESSION_ID },
    ]) {
      expect(read(line).kind, line.type).toBe("left_out");
    }
    expect(kept({ type: "system", subtype: "compact_boundary", sessionId: SESSION_ID, compactMetadata: { trigger: "auto", preTokens: 150000 } }).line.subtype).toBe("compact_boundary");
  });

  it("refuses a line that isn't a transcript line, or names another session", () => {
    expect(read("this is not json")).toEqual({ kind: "refused", why: "not_transcript" });
    expect(read({ no: "type" })).toEqual({ kind: "refused", why: "not_transcript" });
    expect(read({ ...LINE_VECTORS.image, sessionId: "7f3c2a10-5b9d-4e1f-8c6a-000000000009" })).toEqual({ kind: "refused", why: "other_session" });
  });

  it("removes a Read of .env.local whole, even in the next part", () => {
    const state = emptyScanState();
    kept(LINE_VECTORS.readEnvCall, state);
    expect(state.secretCalls).toEqual([{ id: "toolu_env", file: ".env.local" }]);
    // The state is what the next part starts with.
    const next = JSON.parse(JSON.stringify(state)) as LineScanState;
    const r = kept(LINE_VECTORS.readEnvResult, next);
    expect(r.json).toContain("[removed: contents of .env.local]");
    expect(r.json).not.toContain(MADE_UP.envSecret);
    expect(r.removed).toEqual({ secret_file: 1 });
    expect(next.secretCalls).toEqual([]);
  });

  it("counts the hook's own label as the hook's, not a second removal", () => {
    const state = emptyScanState();
    kept(LINE_VECTORS.readEnvCall, state);
    const sent = { ...LINE_VECTORS.readEnvResult, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_env", content: "[removed: contents of .env.local]" }] } };
    const r = kept(sent, state);
    expect(r.removed).toEqual({});
    expect(r.hookRemoved).toEqual({ secret_file: 1 });
  });

  it("removes a secret file's contents when Claude Code's own result names the file", () => {
    const r = kept({ ...LINE_VECTORS.readEnvResult, toolUseResult: { type: "text", file: { filePath: "/home/tom/orders-site/.env.local", content: "x" } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_other", content: "SHOP=hearth" }] } });
    expect(r.json).toContain("[removed: contents of .env.local]");
    expect(r.json).not.toContain("toolUseResult");
  });

  it("removes images and thinking signatures, and scans every word", () => {
    const r = kept(LINE_VECTORS.image);
    expect(r.json).toContain("[removed: image]");
    expect(r.removed).toEqual({ image: 1 });
    const t = kept({ type: "assistant", sessionId: SESSION_ID, message: { role: "assistant", content: [{ type: "thinking", thinking: "Check the cut-off.", signature: "c2lnbmF0dXJl".repeat(40) }, { type: "redacted_thinking", data: "abc" }, { type: "text", text: `Set STRIPE_SECRET=${MADE_UP.envSecret}` }] } });
    expect(t.json).not.toContain("signature");
    expect(t.json).not.toContain("redacted");
    expect(t.json).toContain("STRIPE_SECRET=[removed: secret]");
    expect(t.removed).toEqual({ secret: 1 });
  });

  it("cuts a line too long to keep, keeping none of its words", () => {
    const head = JSON.stringify({ type: "user", uuid: "u-9", timestamp: "2026-11-28T10:05:00.000Z", sessionId: SESSION_ID, message: { content: "x" } }).slice(0, 120);
    const r = cutTranscriptLine(head, 2 * 1024 * 1024, SESSION_ID);
    if (r.kind !== "kept") throw new Error("refused");
    expect(r.line).toMatchObject({ type: "cut", cutType: "user", uuid: "u-9", bytes: 2 * 1024 * 1024 });
    expect(r.line.text).toBe("[cut: this line was 2.1 MB, more than the 1.0 MB a line Work keeps]");
    expect(cutTranscriptLine(head.replace(SESSION_ID, "7f3c2a10-5b9d-4e1f-8c6a-000000000009"), 2_000_000, SESSION_ID)).toEqual({ kind: "refused", why: "other_session" });
  });

  it("rebuilds a line the hook cut from its ids and size only, never from words it sent", () => {
    const r = kept({ type: "cut", cutType: "user", uuid: "u-9", timestamp: "2026-11-28T10:05:00.000Z", bytes: 2 * 1024 * 1024, text: `planted ${MADE_UP.stripe}`, message: { content: "planted" } });
    expect(r.line).toEqual({ type: "cut", cutType: "user", uuid: "u-9", timestamp: "2026-11-28T10:05:00.000Z", bytes: 2 * 1024 * 1024, text: "[cut: this line was 2.1 MB, more than the 1.0 MB a line Work keeps]" });
    expect(kept({ type: "cut", cutType: "user one", uuid: { a: 1 }, bytes: 2 * 1024 * 1024 }).line).toMatchObject({ cutType: null, uuid: null, timestamp: null });
    expect(read({ type: "cut", uuid: "u-9", bytes: 100 })).toEqual({ kind: "left_out" });
    expect(read({ type: "cut", uuid: "u-9", bytes: "2000000" })).toEqual({ kind: "left_out" });
    expect(read({ type: "cut", sessionId: "7f3c2a10-5b9d-4e1f-8c6a-000000000009", bytes: 2 * 1024 * 1024 })).toEqual({ kind: "refused", why: "other_session" });
  });
});

describe("how a kept line reads", () => {
  it("as messages, tool calls, tool results and compactions", () => {
    const state = emptyScanState();
    expect(itemsOfLine(kept({ type: "user", sessionId: SESSION_ID, timestamp: "t", message: { role: "user", content: "Add the cut-off." } }).line, 1)).toEqual([{ line: 1, kind: "person", at: "t", text: "Add the cut-off." }]);
    expect(itemsOfLine(kept(LINE_VECTORS.readEnvCall, state).line, 2)).toEqual([{ line: 2, kind: "tool_call", at: LINE_VECTORS.readEnvCall.timestamp, tool: "Read", text: "/home/tom/orders-site/.env.local" }]);
    expect(itemsOfLine(kept(LINE_VECTORS.readEnvResult, state).line, 3)).toMatchObject([{ kind: "tool_result", text: "[removed: contents of .env.local]" }]);
    expect(itemsOfLine(kept({ type: "system", subtype: "compact_boundary", sessionId: SESSION_ID, compactMetadata: { trigger: "manual" } }).line, 4)).toMatchObject([{ kind: "compaction", trigger: "manual", text: "" }]);
    expect(itemsOfLine(kept({ type: "user", isCompactSummary: true, sessionId: SESSION_ID, message: { role: "user", content: "Summary: the cut-off is in." } }).line, 5)).toMatchObject([{ kind: "compaction", text: "Summary: the cut-off is in." }]);
    expect(itemsOfLine(kept({ type: "user", isMeta: true, sessionId: SESSION_ID, message: { role: "user", content: "caveat" } }).line, 6)).toEqual([]);
  });
});
