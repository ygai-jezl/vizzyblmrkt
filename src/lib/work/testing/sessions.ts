import { workSessionId, workSessionNoteId } from "../sessions/ids";
import type { WorkSession, WorkSessionNote } from "../sessions/types";

/**
 * Made up coding sessions for tests (K's Work slice): Claude Code chats on Lumen's notes app or
 * Hearth Bakery's order site. Claude Code's ids are made up UUIDs; no real person, repo or key.
 */

export const T_SESSION = "2026-11-26T09:00:00.000Z";
/** A made up Claude Code session id, a different one for each n. */
export const agentId = (n = 1) => `7f3c2a10-5b9d-4e1f-8c6a-${String(n).padStart(12, "0")}`;

/** A stored session, as the store keeps it, for a key's coding agent. */
export function aSession(over: Partial<WorkSession> & { keyId: string } = { keyId: `wk_${"ninalaptop".padEnd(20, "a")}` }): WorkSession {
  const agentSessionId = over.agentSessionId ?? agentId();
  const id = over.id ?? workSessionId(over.keyId, agentSessionId);
  return {
    id,
    organisationId: "org_ten_lumen",
    brandId: "ten_lumen",
    region: "us",
    userId: "uid_nina",
    app: "claude_code",
    agentSessionId,
    where: "local",
    cloudId: null,
    title: null,
    model: null,
    repo: { provider: "github", name: "Lumen-Example/notes-app" },
    branch: null,
    folder: "notes-app",
    startHead: null,
    head: null,
    startedAt: T_SESSION,
    lastAt: T_SESSION,
    startDay: "2026-11-26",
    lastDay: "2026-11-26",
    endedAt: null,
    turns: 0,
    compactions: 0,
    state: "active",
    closed: null,
    taskIds: [],
    streams: [],
    linked: null,
    noTask: null,
    linkedAny: false,
    prs: [],
    commits: { n: 0, list: [] },
    notes: { n: 0, lastAt: null, closingId: null, summaryId: null },
    transcript: null,
    createdAt: T_SESSION,
    updatedAt: T_SESSION,
    source: { who: { kind: "coding_agent", id: over.keyId }, tool: "work_hook", session: id },
    ...over,
  };
}

/** A note on a session, as the store keeps it. */
export function aNote(session: Pick<WorkSession, "id" | "keyId" | "organisationId" | "brandId" | "region" | "taskIds">, over: Partial<WorkSessionNote> & { n: number }): WorkSessionNote {
  const text = over.text ?? "Wrote the export and its test.";
  return {
    id: workSessionNoteId(session.id, over.n),
    organisationId: session.organisationId,
    brandId: session.brandId,
    region: session.region,
    sessionId: session.id,
    taskIds: session.taskIds,
    kind: "progress",
    trigger: null,
    text,
    hash: "0".repeat(64),
    chars: text.length || 1,
    removed: {},
    by: { kind: "coding_agent", id: session.keyId },
    tool: "save_session_note",
    textRemoved: null,
    at: T_SESSION,
    ...over,
  };
}
