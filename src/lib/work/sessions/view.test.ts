import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { aNote, aSession } from "../testing/sessions";
import { HookEventSchema, type WorkSession } from "./types";
import {
  inFlightSessionLine,
  lastActiveWords,
  NOTE_KIND_LABEL,
  notLinkedView,
  notePartWords,
  notesInParts,
  resumeLineOf,
  SESSION_AGENT_LINES,
  SESSION_COPY,
  sessionAgentLine,
  SESSION_STATUS_WORDS,
  sessionRow,
  sessionsSection,
  sessionStatusOf,
  sessionTitleOf,
  sessionWhoWords,
  transcriptOpenersLine,
  type SessionCan,
} from "./view";

// What coding sessions look like (K's Work slice, plan screens 8, 9 and 11, decisions S13, S16 and
// S17), on made up Hearth Bakery: Priya the owner, Tom a member who builds the order site, Mara an
// admin. The screens only draw what this gives them.

const TOM_KEY = `wk_${"tomstudiomac".padEnd(20, "a")}`;
const PRIYA_KEY = `wk_${"priyalaptop".padEnd(20, "a")}`;
const TZ = "Asia/Singapore";
const NOW = new Date("2026-11-26T10:00:00.000Z");
const names = { uid_tom: "Tom", uid_priya: "Priya", uid_mara: "Mara" };
const ctx = { me: "uid_priya", names, now: NOW, timeZone: TZ, titles: true, status: true };
const CAN: SessionCan = { remove: true, close: true, link: true, unlink: true, openTranscript: true, removeNoteText: true };
const hearth = (over: Partial<WorkSession> & { keyId: string }) => aSession({ organisationId: "org_ten_hearth", brandId: "ten_hearth", region: "asia", repo: { provider: "github", name: "hearth-example/orders-site" }, ...over });

describe("a session's name on rows", () => {
  it("says the app, whose key and its name, or your key, or a former team member's", () => {
    const tom = hearth({ keyId: TOM_KEY, userId: "uid_tom" });
    expect(sessionWhoWords(tom, "Studio Mac", "uid_priya", names)).toBe("Claude Code, with Tom's key Studio Mac");
    expect(sessionWhoWords(tom, "Studio Mac", "uid_tom", names)).toBe("Claude Code, with your key Studio Mac");
    expect(sessionWhoWords(tom, "Studio Mac", "uid_priya", {})).toBe("Claude Code, with a former team member's key");
    expect(sessionWhoWords({ ...tom, where: "cloud" }, "Laptop", "uid_tom", names)).toBe("Claude Code in the cloud, with your key Laptop");
    expect(sessionWhoWords(tom, null, "uid_priya", names)).toBe("Claude Code, with Tom's key");
    expect(sessionWhoWords({ ...tom, app: "antigravity" }, "Studio Mac", "uid_priya", names)).toBe("Antigravity, with Tom's key Studio Mac");
  });

  it("says last active as minutes under an hour, then a time, then a date, in the brand's time zone", () => {
    expect(lastActiveWords("2026-11-26T09:59:40.000Z", NOW, TZ)).toBe("just now");
    expect(lastActiveWords("2026-11-26T09:48:00.000Z", NOW, TZ)).toBe("12 minutes ago");
    expect(lastActiveWords("2026-11-26T02:05:00.000Z", NOW, TZ)).toBe("at 10:05");
    expect(lastActiveWords("2026-11-24T02:05:00.000Z", NOW, TZ)).toBe("on 24 Nov");
  });

  it("gives the line that resumes it: from the same folder, or a cloud session anywhere", () => {
    const s = hearth({ keyId: TOM_KEY });
    expect(resumeLineOf(s)).toBe(`claude --resume ${s.agentSessionId}`);
    expect(resumeLineOf({ ...s, where: "cloud", cloudId: "session_01AbC" })).toBe("claude --teleport session_01AbC");
    // An Antigravity conversation reopens from Antigravity's own list: no line.
    expect(resumeLineOf({ ...s, app: "antigravity" })).toBeNull();
  });

  it("never puts one of Claude Code's flags in the resume line: an id must start with a letter or a digit", () => {
    const flag = ["--dangerously", "skip", "permissions"].join("-");
    expect(HookEventSchema.safeParse({ v: 1, event: "start", source: "startup", agentSessionId: flag }).success).toBe(false);
    expect(HookEventSchema.safeParse({ v: 1, event: "start", source: "startup", agentSessionId: "_abcdefgh" }).success).toBe(false);
    expect(HookEventSchema.safeParse({ v: 1, event: "start", source: "startup", agentSessionId: "0b6f2c1e-6a0f-4c3e-9d2b-7e1f00aa5c11" }).success).toBe(true);
    // A record that holds one anyway (written before this check) gives the plain line.
    expect(resumeLineOf({ app: "claude_code", where: "local", agentSessionId: flag, cloudId: null })).toBe("claude --resume");
  });

  it("says who opens a transcript, with you for its own person and no owners for a brand on its own", () => {
    expect(transcriptOpenersLine({ person: "Tom", mine: false, brandName: "Hearth Bakery", organisationName: "Hearth Bakery" })).toBe("Only Tom, Hearth Bakery's admins and its owners can open this transcript.");
    expect(transcriptOpenersLine({ person: "Tom", mine: true, brandName: "Hearth Bakery", organisationName: "Hearth Bakery" })).toBe("Only you, Hearth Bakery's admins and its owners can open this transcript.");
    expect(transcriptOpenersLine({ person: "Sam", mine: false, brandName: "Lumen Notes", organisationName: "Lumen" })).toBe("Only Sam, Lumen Notes' admins and Lumen's owners can open this transcript.");
    expect(transcriptOpenersLine({ person: "Hal", mine: false, brandName: "Hearth Bakery", organisationName: null })).toBe("Only Hal and Hearth Bakery's admins can open this transcript.");
  });
});

describe("a session's row on a task (screen 8)", () => {
  const taskId = `wt_${"a".repeat(19)}b`;
  const stream = { taskId, brandId: "ten_hearth", region: "asia" as const, workstream: "#42 Order cut-off time on the website" };
  const tom = hearth({
    keyId: TOM_KEY,
    userId: "uid_tom",
    branch: "feat/work-42-order-cutoff",
    lastAt: "2026-11-26T09:48:00.000Z",
    taskIds: [taskId],
    streams: [stream],
    linked: { how: "branch", at: "2026-11-26T09:00:00.000Z", by: { kind: "coding_agent", id: TOM_KEY } },
    linkedAny: true,
    prs: [{ provider: "github", repo: "hearth-example/orders-site", number: 18 }],
  });
  const notes = [
    aNote(tom, { n: 1, kind: "compaction", trigger: "auto", text: "## Summary\nThe cut-off reads from the shop's settings." }),
    aNote(tom, { n: 2, kind: "compaction", trigger: "manual", text: "Second summary." }),
    aNote(tom, { n: 3, text: "Tests pass for 14:00 and midnight.", at: "2026-11-26T09:40:00.000Z" }),
  ];

  it("shows its line, notes oldest first with the newest open, the resume line, and what the reader may do", () => {
    const row = sessionRow({ session: tom, keyName: "Studio Mac", notes: [notes[2]!, notes[0]!, notes[1]!], tasks: [{ id: taskId, ref: 42 }], can: CAN, transcriptLine: "" }, ctx);
    expect(row).toMatchObject({
      who: "Claude Code, with Tom's key Studio Mac",
      branch: "feat/work-42-order-cutoff",
      prs: ["PR 18"],
      lastActive: "last active 12 minutes ago",
      stateLabel: "Active",
      tasks: ["#42"],
      resume: { line: `claude --resume ${tom.agentSessionId}`, label: SESSION_COPY.copyResume },
      cloud: null,
      closedLine: null,
      transcript: null,
      transcriptLine: SESSION_COPY.noTranscript,
      href: `/admin/work/sessions/${tom.id}`,
    });
    expect(row.notes.map((n) => [n.n, n.label, n.open])).toEqual([
      [1, NOTE_KIND_LABEL.compaction, false],
      [2, NOTE_KIND_LABEL.compaction, false],
      [3, NOTE_KIND_LABEL.progress, true],
    ]);
    expect(row.notes[0]!.firstLine).toBe("Summary");
  });

  it("says a removed note's text is gone and who removed it, and offers Open in claude.ai for a cloud session", () => {
    const removed = { ...notes[0]!, text: "", textRemoved: { by: "uid_priya", at: "2026-11-26T09:50:00.000Z" } };
    const cloud = { ...tom, where: "cloud" as const, cloudId: "session_01AbC", state: "closed" as const, closed: { by: { kind: "coding_agent" as const, id: TOM_KEY }, at: "2026-11-25T09:20:00.000Z", why: "closing_note" as const } };
    const row = sessionRow({ session: cloud, keyName: "Laptop", notes: [removed], tasks: [], can: { ...CAN, close: false }, transcriptLine: "" }, ctx);
    expect(row.notes[0]).toMatchObject({ text: null, removed: "Text removed by you on 26 Nov.", canRemoveText: false });
    expect(row.cloud).toEqual({ href: "https://claude.ai/code/session_01AbC", label: "Open in claude.ai" });
    expect(row.resume?.line).toBe("claude --teleport session_01AbC");
    expect(row.closedLine).toBe("Closed yesterday at 17:20");
    expect(row.tasks).toEqual([]);
  });

  it("names a row after its chat while names are on, with who ran it kept for the line under it", () => {
    const named = { ...tom, title: "Order cut-off time" };
    const row = sessionRow({ session: named, keyName: "Studio Mac", notes: [], tasks: [], can: CAN, transcriptLine: "" }, ctx);
    expect(row).toMatchObject({ title: "Order cut-off time", who: "Claude Code, with Tom's key Studio Mac" });
    expect(sessionRow({ session: named, keyName: "Studio Mac", notes: [], tasks: [], can: CAN, transcriptLine: "" }, { ...ctx, titles: false }).title).toBeNull();
    expect(sessionRow({ session: tom, keyName: "Studio Mac", notes: [], tasks: [], can: CAN, transcriptLine: "" }, ctx).title).toBeNull();
    expect(sessionTitleOf(named, { titles: true })).toBe("Order cut-off time");
    expect(sessionTitleOf(named, { titles: false })).toBeNull();
  });

  it("shows on a task only where a session exists, open ones first", () => {
    expect(sessionsSection([])).toBeNull();
    const a = sessionRow({ session: { ...tom, state: "closed", closed: { by: { kind: "person", id: "uid_priya" }, at: NOW.toISOString(), why: "person" } }, keyName: null, notes: [], tasks: [], can: CAN, transcriptLine: "" }, ctx);
    const b = sessionRow({ session: { ...tom, id: `ws_${"b".repeat(20)}` }, keyName: null, notes: [], tasks: [], can: CAN, transcriptLine: "" }, ctx);
    expect(sessionsSection([a, b])!.rows.map((r) => r.state)).toEqual(["active", "closed"]);
    expect(sessionsSection([a])!.title).toBe("Sessions");
  });
});

describe("Today (screen 11)", () => {
  it("gives a session in flight its live line, and Paused once it paused", () => {
    const s = hearth({ keyId: TOM_KEY, userId: "uid_tom", branch: "feat/work-42-order-cutoff", lastAt: "2026-11-26T09:48:00.000Z", prs: [{ provider: "github", repo: "hearth-example/orders-site", number: 18 }] });
    const summary = aNote(s, { n: 1, kind: "compaction", trigger: "auto", text: "The cut-off reads from the shop's settings.\nMore below." });
    expect(inFlightSessionLine({ session: s, keyName: "Studio Mac", summary }, ctx)).toEqual({
      line: "Claude Code, with Tom's key Studio Mac · feat/work-42-order-cutoff · PR 18 · last active 12 minutes ago",
      summary: "The cut-off reads from the shop's settings.",
    });
    const paused = { ...s, state: "paused" as const, endedAt: "2026-11-26T09:20:00.000Z" };
    expect(inFlightSessionLine({ session: paused, keyName: "Studio Mac", summary: null }, ctx).line).toMatch(/· Paused 40 minutes ago$/);
  });

  it("starts a session's live line with its chat's name, only while names are on", () => {
    const s = hearth({ keyId: TOM_KEY, userId: "uid_tom", branch: "feat/work-42-order-cutoff", lastAt: "2026-11-26T09:48:00.000Z", title: "Order cut-off time" });
    expect(inFlightSessionLine({ session: s, keyName: "Studio Mac", summary: null }, ctx).line).toBe("Order cut-off time · Claude Code, with Tom's key Studio Mac · feat/work-42-order-cutoff · last active 12 minutes ago");
    expect(inFlightSessionLine({ session: s, keyName: "Studio Mac", summary: null }, { ...ctx, titles: false }).line).toBe("Claude Code, with Tom's key Studio Mac · feat/work-42-order-cutoff · last active 12 minutes ago");
  });

  it("lists the newest 10 sessions with no task under Not linked to a task yet, and nothing with none", () => {
    expect(notLinkedView([], ctx)).toBeNull();
    const many = Array.from({ length: 12 }, (_, i) => ({ session: hearth({ keyId: PRIYA_KEY, userId: "uid_priya", agentSessionId: `7f3c2a10-0000-4000-8000-${String(i).padStart(12, "0")}`, lastAt: new Date(NOW.getTime() - i * 60_000).toISOString() }), keyName: "Laptop", can: { link: true, close: true } }));
    const view = notLinkedView(many, ctx)!;
    expect(view.title).toBe("Not linked to a task yet");
    expect(view.rows).toHaveLength(10);
    expect(view.rows[0]).toMatchObject({ name: "Claude Code, with your key Laptop", who: "Claude Code, with your key Laptop", line: "last active just now", link: "Link to a task", close: "Close" });
  });

  it("names a row not linked yet after its chat, with who ran it first on the line under it", () => {
    const s = hearth({ keyId: PRIYA_KEY, userId: "uid_priya", branch: "dev", lastAt: NOW.toISOString(), title: "Self-learning pattern for the shop" });
    const item = { session: s, keyName: "Laptop", can: { link: true, close: true } };
    expect(notLinkedView([item], ctx)!.rows[0]).toMatchObject({ name: "Self-learning pattern for the shop", who: "Claude Code, with your key Laptop", line: "Claude Code, with your key Laptop · dev · last active just now" });
    // Names off, or a chat with none yet (an older hook, or Claude Code hasn't named it): as before.
    expect(notLinkedView([item], { ...ctx, titles: false })!.rows[0]).toMatchObject({ name: "Claude Code, with your key Laptop", line: "dev · last active just now" });
    expect(notLinkedView([{ ...item, session: { ...s, title: null } }], ctx)!.rows[0]).toMatchObject({ name: "Claude Code, with your key Laptop", line: "dev · last active just now" });
  });
});

describe("what a session's chat is doing now (WORK_SESSION_STATUS_ENABLED)", () => {
  const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
  const tom = hearth({ keyId: TOM_KEY, userId: "uid_tom", branch: "feat/work-42-order-cutoff", lastAt: at(2), activity: { status: "waiting", why: null, at: at(2) } });

  it("says it in words, for the session's own person and for anyone else", () => {
    const of = (status: "working" | "waiting" | "needs_you" | "failed", why: "idle" | "permission" | "question" | null, me = "uid_tom") => sessionStatusOf({ ...tom, activity: { status, why, at: at(1) } }, { ...ctx, me });
    expect(of("working", null)).toBe("Working now");
    expect(of("waiting", null)).toBe("Waiting for you");
    expect(of("waiting", "idle")).toBe("Waiting for you");
    expect(of("needs_you", "permission")).toBe("Needs you: permission");
    expect(of("needs_you", "question")).toBe("Needs you: a question");
    expect(of("needs_you", null)).toBe("Needs you");
    expect(of("failed", null)).toBe("Stopped on an error");
    expect(of("waiting", null, "uid_priya")).toBe("Waiting for Tom");
    expect(of("needs_you", "permission", "uid_priya")).toBe("Needs Tom: permission");
    expect(sessionStatusOf({ ...tom, userId: "uid_gone" }, ctx)).toBe("Waiting for its person");
  });

  it("shows in place of last active while fresh, then last active again; never while switched off, paused or closed, or with none", () => {
    expect(sessionRow({ session: tom, keyName: "Studio Mac", notes: [], tasks: [], can: CAN, transcriptLine: "" }, ctx)).toMatchObject({ status: "Waiting for Tom", lastActive: "last active 2 minutes ago" });
    const stale = { ...tom, activity: { status: "working" as const, why: null, at: at(31) } };
    expect(sessionStatusOf(stale, ctx)).toBeNull();
    expect(sessionStatusOf({ ...tom, activity: { status: "working", why: null, at: at(29) } }, ctx)).toBe("Working now");
    expect(sessionStatusOf(tom, { ...ctx, status: false })).toBeNull();
    expect(sessionStatusOf({ ...tom, state: "paused" }, ctx)).toBeNull();
    expect(sessionStatusOf({ ...tom, state: "closed" }, ctx)).toBeNull();
    expect(sessionStatusOf({ ...tom, activity: undefined }, ctx)).toBeNull();
    expect(sessionStatusOf({ ...tom, activity: null }, ctx)).toBeNull();
  });

  it("ends Today's live line and the Not linked line with it, and keeps Paused once the chat ended", () => {
    expect(inFlightSessionLine({ session: tom, keyName: "Studio Mac", summary: null }, ctx).line).toBe("Claude Code, with Tom's key Studio Mac · feat/work-42-order-cutoff · Waiting for Tom");
    expect(inFlightSessionLine({ session: tom, keyName: "Studio Mac", summary: null }, { ...ctx, status: false }).line).toBe("Claude Code, with Tom's key Studio Mac · feat/work-42-order-cutoff · last active 2 minutes ago");
    const paused = { ...tom, state: "paused" as const, endedAt: at(1) };
    expect(inFlightSessionLine({ session: paused, keyName: "Studio Mac", summary: null }, ctx).line).toMatch(/· Paused 1 minute ago$/);
    const mine = { ...tom, userId: "uid_priya", keyId: PRIYA_KEY, activity: { status: "needs_you" as const, why: "question" as const, at: at(1) } };
    expect(notLinkedView([{ session: mine, keyName: "Laptop", can: { link: true, close: true } }], ctx)!.rows[0]!.line).toBe("feat/work-42-order-cutoff · Needs you: a question");
    expect(notLinkedView([{ session: { ...mine, state: "paused", endedAt: at(1) }, keyName: "Laptop", can: { link: true, close: true } }], ctx)!.rows[0]!.line).toBe("feat/work-42-order-cutoff · paused 1 minute ago");
  });

  it("gives agents the status and when it was set, and nothing with none", () => {
    const by = { kind: "coding_agent" as const, keyId: TOM_KEY, name: "Claude Code, with Tom's key" };
    const line = sessionAgentLine({ session: { ...tom, activity: { status: "needs_you", why: "permission", at: "2026-11-26T09:58:00.000Z" } }, summary: null, closing: null, refs: [] }, { timeZone: TZ, today: "2026-11-26", by, person: "Tom" });
    expect(line.status).toEqual({ kind: "needs_you", why: "permission", since: "Today, 17:58" });
    expect(sessionAgentLine({ session: { ...tom, activity: undefined }, summary: null, closing: null, refs: [] }, { timeZone: TZ, today: "2026-11-26", by, person: "Tom" })).not.toHaveProperty("status");
  });

  it("keeps to the house style", () => {
    const words = [SESSION_STATUS_WORDS.working(), SESSION_STATUS_WORDS.waiting("you"), SESSION_STATUS_WORDS.needsYou("you"), SESSION_STATUS_WORDS.permission("Tom"), SESSION_STATUS_WORDS.question("you"), SESSION_STATUS_WORDS.failed()];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});

describe("what an agent reads", () => {
  const by = { kind: "coding_agent" as const, keyId: TOM_KEY, name: "Claude Code, with Tom's key" };
  const s = hearth({ keyId: TOM_KEY, userId: "uid_tom", branch: "feat/work-42-order-cutoff", title: "Cut-off time", notes: { n: 2, lastAt: null, closingId: null, summaryId: null } });

  it("lists a session with its words quoted, the summary cut at 600 characters", () => {
    const summary = aNote(s, { n: 1, kind: "compaction", trigger: "auto", text: "x".repeat(900) });
    const closing = aNote(s, { n: 2, kind: "closing", text: "Done: the cut-off. Left: the email. Next: the email's words." });
    const line = sessionAgentLine({ session: s, summary, closing, refs: ["#42"] }, { timeZone: TZ, today: "2026-11-26", by, person: "Tom" });
    expect(line).toMatchObject({ id: s.id, app: "Claude Code", person: "Tom", branch: "feat/work-42-order-cutoff", tasks: ["#42"], state: "Active", title: { quoted: "Cut-off time", by }, closingNote: { quoted: closing.text, by } });
    expect((line.latestSummary as { quoted: string }).quoted.length).toBeLessThanOrEqual(600);
  });

  it("cuts a session's notes into parts, a long summary running on, and a removed one taking no room", () => {
    const notes = [
      aNote(s, { n: 1, kind: "compaction", trigger: "auto", text: "a".repeat(15_000) }),
      aNote(s, { n: 2, kind: "compaction", trigger: "auto", text: "b".repeat(30_000) }),
      aNote(s, { n: 3, text: "", textRemoved: { by: "uid_priya", at: NOW.toISOString() } }),
      aNote(s, { n: 4, kind: "closing", text: "Closing words." }),
    ];
    const parts = notesInParts(notes, { size: 20_000, timeZone: TZ, today: "2026-11-26", names, me: "uid_tom" });
    expect(parts.length).toBe(3);
    for (const p of parts) expect(p.reduce((a, x) => a + (x.text?.length ?? 0), 0)).toBeLessThanOrEqual(20_000);
    expect(parts[0]!.map((x) => [x.n, x.continues ?? false])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(parts[1]![0]).toMatchObject({ n: 2, continued: true });
    const all = parts.flat();
    expect(all.filter((x) => x.n === 2).reduce((a, x) => a + x.text!.length, 0)).toBe(30_000);
    expect(all.find((x) => x.n === 3)).toMatchObject({ text: null, removed: "Text removed by Priya on 26 Nov." });
    expect(notePartWords(1, 3)).toEqual({ part: "Part 1 of 3", more: "2 more parts: call get_session with part 2." });
    expect(notePartWords(1, 1)).toEqual({ part: "The whole text", more: null });
    // What each note found takes room too: 30 short notes with 1,000 characters each don't fit in one part.
    const found = notes.slice(0, 1).flatMap((x) => Array.from({ length: 30 }, (_, i) => ({ ...x, n: i + 1, text: "Short.", found: Array.from({ length: 5 }, () => "f".repeat(200)) })));
    const cut = notesInParts(found, { size: 20_000, timeZone: TZ, today: "2026-11-26", names, me: "uid_tom" });
    expect(cut.length).toBe(2);
    expect(cut.flat().filter((x) => x.found).length).toBe(30);
    expect(notesInParts([], { size: 20_000, timeZone: TZ, today: "2026-11-26", names, me: "uid_tom" })).toEqual([[]]);
  });
});

describe("the words", () => {
  it("keep to the house style", () => {
    const words = [...Object.values(SESSION_COPY), ...Object.values(NOTE_KIND_LABEL), SESSION_AGENT_LINES.notLinked(76), SESSION_AGENT_LINES.passSession, SESSION_AGENT_LINES.guessed("ws_abcdefghijklmnopqrst"), SESSION_AGENT_LINES.unknown, SESSION_AGENT_LINES.quietCall];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
    expect(SESSION_AGENT_LINES.notLinked(76)).toBe("This session isn't linked to a task yet. If it works on #76, call link_session.");
  });
});
