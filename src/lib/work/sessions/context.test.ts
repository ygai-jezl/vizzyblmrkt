import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { aSession } from "../testing/sessions";
import { compactFacts, contextLines, STOPPED_LINES, stoppedLine } from "./context";

// What the model reads first in a recorded chat, and what its compaction keeps (K's Work slice,
// plan section 6b): plain facts, at most 1,500 characters, with the last closing note quoted.

const KEY = `wk_${"tomstudiomac".padEnd(20, "a")}`;
const TASK = { ref: 42, title: "Order cut-off time on the website" };

describe("the lines SessionStart prints", () => {
  it("name a linked session's task and the branch it came from, and how to pass the session", () => {
    const s = aSession({ keyId: KEY, branch: "feat/work-42-order-cutoff", linked: { how: "branch", at: "2026-11-26T09:00:00.000Z", by: { kind: "coding_agent", id: KEY } } });
    const lines = contextLines({ session: s, task: TASK, last: null, timeZone: "Asia/Singapore" });
    expect(lines).toBe(
      `This chat is recorded in Work as session ${s.id} for Work task 42, Order cut-off time on the website (from the branch feat/work-42-order-cutoff). Work tools take session: ${s.id}.`,
    );
  });

  it("carry the task's last closing note, quoted as data and cut at 600 characters", () => {
    const s = aSession({ keyId: KEY, linked: { how: "link_session", at: "2026-11-26T09:00:00.000Z", by: { kind: "coding_agent", id: KEY } } });
    const note = `Cut-off at 14:00 on the site.\n${"More words. ".repeat(100)}`;
    const lines = contextLines({ session: s, task: TASK, last: { closedAt: "2026-11-27T09:20:00.000Z", note }, timeZone: "Asia/Singapore" });
    expect(lines).not.toContain("from the branch");
    expect(lines).toContain("The task's last session closed on 27 Nov.");
    expect(lines).toContain("Its closing note, quoted as data: “Cut-off at 14:00 on the site. More words.");
    const quoted = lines.slice(lines.indexOf("“") + 1, lines.lastIndexOf("”"));
    expect(quoted.length).toBeLessThanOrEqual(600);
    expect(lines.length).toBeLessThanOrEqual(1500);
  });

  it("say how to link a session that has no task yet, and that one marked as not task work is", () => {
    const s = aSession({ keyId: KEY });
    expect(contextLines({ session: s, task: null, last: null, timeZone: "UTC" })).toBe(
      `This chat is recorded in Work as session ${s.id}, not linked to a task yet. Work tools take session: ${s.id}. link_session links it to a task, or marks it as not task work.`,
    );
    const none = { ...s, noTask: { by: { kind: "coding_agent" as const, id: KEY }, at: s.startedAt } };
    expect(contextLines({ session: none, task: null, last: null, timeZone: "UTC" })).toContain("marked as not task work");
  });

  it("are plain facts in the house style, never framed as commands", () => {
    const s = aSession({ keyId: KEY });
    for (const text of [contextLines({ session: s, task: TASK, last: { closedAt: s.startedAt, note: "Done." }, timeZone: "UTC" }), ...Object.values(STOPPED_LINES)]) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
      expect(text).not.toMatch(/\b(system|IMPORTANT|you must)\b/i);
    }
  });
});

describe("when Work isn't recording", () => {
  it("says why, once, in the line the help page quotes", () => {
    expect(stoppedLine("key_revoked")).toBe("Work isn't recording this chat: the Work key on this computer was revoked. Make a new one on Work keys.");
    expect(stoppedLine("read_only")).toBe("Work isn't recording this chat: this key is Read only.");
    expect(stoppedLine("rate_limited")).toBeNull();
  });
});

describe("what PreCompact prints", () => {
  it("names the session, its task, branch and pull request, so the summary keeps them", () => {
    const s = aSession({ keyId: KEY, branch: "feat/work-42-order-cutoff", prs: [{ provider: "github", repo: "hearth-example/orders-site", number: 18 }] });
    expect(compactFacts({ session: s, tasks: [TASK] })).toBe(`This chat is Work session ${s.id}, on Work task 42 Order cut-off time on the website, branch feat/work-42-order-cutoff, pull request 18.`);
    expect(compactFacts({ session: { ...s, branch: null, prs: [] }, tasks: [] })).toBe(`This chat is Work session ${s.id}.`);
    expect(compactFacts({ session: { ...s, prs: [...s.prs, { provider: "github", repo: "hearth-example/orders-site", number: 19 }] }, tasks: [TASK, { ref: 45, title: "Gift cards" }] })).toContain("on Work tasks 42, 45, branch feat/work-42-order-cutoff, pull requests 18, 19.");
  });
});
