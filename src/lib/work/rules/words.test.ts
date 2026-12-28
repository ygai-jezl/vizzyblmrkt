import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { KEY_CALL_MESSAGES, KEY_CAN_RULES } from "../keys/words";
import { WORK_LIMITS } from "../types";
import { WORK_MESSAGES } from "../words";
import { RULE_LIMITS } from "./types";
import { askBeforePush, confirmLine, foldedWords, heldLongEnough, keptInOtherWords, OFFER_SAYS, readWords, RULE_NOTE, ruleAbout, ruleLines, RULES_COPY, RULES_UNREAD_AGENT, rulesWaitingTitle, settledAt, toRepoTask } from "./words";

// The rules for coding agents in words (Work task 68): what an agent reads, and what people do.
describe("what an agent reads", () => {
  it("numbers the rules, and ends with what a rule never does", () => {
    expect(ruleLines(["Write plans on a page.", "Name branches after the task."])).toBe(
      `Your team keeps 2 rules for coding agents in Work:\n1. Write plans on a page.\n2. Name branches after the task.\n${RULE_NOTE}`,
    );
    expect(ruleLines([])).toBe("");
  });

  it("stays in its room with 20 of the longest rules, and says how many more there are and where", () => {
    const all = Array.from({ length: RULE_LIMITS.kept }, (_, i) => `${i + 1} `.padEnd(RULE_LIMITS.chars, "x"));
    const lines = ruleLines(all);
    expect(lines.length).toBeLessThanOrEqual(RULE_LIMITS.firstLinesChars);
    const shown = lines.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(shown.length).toBeGreaterThanOrEqual(5);
    expect(shown).toEqual(all.slice(0, shown.length).map((w, i) => `${i + 1}. ${w}`));
    expect(lines).toContain(`${all.length - shown.length} more don't fit here: call whoami to read them all.`);
    expect(lines.endsWith(RULE_NOTE)).toBe(true);
    // One more character of room changes nothing half way through a rule.
    expect(ruleLines(["a".repeat(200), "b".repeat(200)], 420)).toContain("1 more doesn't fit here");
  });
});

describe("what people read", () => {
  it("names what agents would stop asking about, one or several", () => {
    expect(confirmLine(["push"])).toBe("Your coding agents would stop asking before they push.");
    expect(confirmLine(["push", "publish", "delete anything"])).toBe("Your coding agents would stop asking before they push, publish or delete anything.");
    // What Work's own steps forbid, no rule allows, so the confirm never says it would.
    expect(confirmLine(["merge"])).toBe("Work's steps tell your coding agents never to merge, so this rule doesn't change that.");
    expect(confirmLine(["push", "merge", "deploy"])).toBe("Your coding agents would stop asking before they push. Work's steps still tell them never to merge or deploy, so this rule doesn't change that.");
    expect(confirmLine([])).toBe("Your coding agents would stop asking before they do what it says.");
  });

  it("says where a rule came from and who kept it", () => {
    const key = `wk_${"a".repeat(20)}`;
    const o = { me: "uid_nina", names: { uid_sam: "Sam" }, keys: { [key]: { app: "claude_code" as const, userId: "uid_sam" } }, timeZone: "UTC" };
    const rule = { state: "suggested" as const, from: "agent" as const, seen: null, again: null, keyId: key, offeredAt: "2026-12-27T09:00:00.000Z", kept: null, edited: null };
    expect(ruleAbout(rule, o)).toBe("Offered on 27 Dec by Claude Code, with Sam's key.");
    expect(ruleAbout({ ...rule, state: "kept", kept: { by: "uid_nina", at: "2027-01-04T09:00:00.000Z" } }, o)).toMatch(/^Kept on 4 Jan(?: 2027)? by you\. Offered by Claude Code, with Sam's key\.$/);
  });

  it("says where a learned rule was seen, and how often a kept one was said again while the count is fresh", () => {
    const at = "2026-12-21T09:00:00.000Z";
    const o = { me: "uid_nina", names: {}, keys: {}, timeZone: "UTC", now: new Date("2026-12-22T09:00:00.000Z") };
    const seen = { chats: 7, of: 21, people: 1 };
    const learned = { state: "suggested" as const, from: "learner" as const, seen, again: null, keyId: null, offeredAt: "2026-12-07T09:00:00.000Z", kept: null, edited: null };
    expect(ruleAbout(learned, o)).toBe("Seen in 7 of 21 chats, from 1 person.");
    const count = { chats: 1, of: 6, whole: true, at, clear: at };
    const kept = { ...learned, state: "kept" as const, kept: { by: "uid_nina", at: "2026-12-07T10:00:00.000Z" }, again: count };
    expect(ruleAbout(kept, o)).toBe("Kept on 7 Dec by you. Learned from your coding sessions. Said again in 1 of 6 chats since.");
    expect(ruleAbout({ ...kept, from: "agent" }, o)).toBe("Kept on 7 Dec by you. Offered by a coding agent. Said again in 1 of 6 chats since.");
    // The only other day on the line is the keep's, so a count that starts later says from when.
    expect(ruleAbout({ ...kept, edited: { by: "uid_nina", at: "2026-12-14T10:00:00.000Z" } }, o)).toBe("Kept on 7 Dec by you. Learned from your coding sessions. Said again in 1 of 6 chats since its words changed on 14 Dec.");
    // More chats since than one read takes: it never says "since" of the ones it didn't read.
    expect(ruleAbout({ ...kept, again: { ...count, of: 24, whole: false } }, o)).toBe("Kept on 7 Dec by you. Learned from your coding sessions. Said again in 1 of 24 chats Work read.");
    // Not learned here, a count from too long ago, or none.
    for (const bare of [ruleAbout(kept, { ...o, now: null }), ruleAbout(kept, { ...o, now: new Date("2027-01-19T09:00:00.000Z") }), ruleAbout({ ...kept, again: { ...count, chats: 0, of: 0 } }, o)]) expect(bare).toBe("Kept on 7 Dec by you. Learned from your coding sessions.");
  });

  it("offers the repo only once its counts cover 4 weeks with nobody saying it", () => {
    const at = "2026-12-21T09:00:00.000Z";
    const now = new Date("2026-12-22T09:00:00.000Z");
    const again = { chats: 0, of: 6, whole: false, at, clear: "2026-11-23T09:00:00.000Z" };
    const rule = { state: "kept" as const, again };
    expect(heldLongEnough(rule, now)).toBe(true);
    const not = [
      { ...rule, again: { ...again, chats: 1 } },
      { ...rule, again: { ...again, of: 0 } },
      { ...rule, again: { ...again, clear: "2026-11-23T09:00:01.000Z" } },
      { ...rule, again: null },
      { ...rule, state: "dropped" as const },
    ];
    expect(not.map((r) => heldLongEnough(r, now))).toEqual(not.map(() => false));
    // It is the count that must cover 4 weeks, not today: one made soon after the keep says nothing of the weeks after it.
    expect(heldLongEnough({ ...rule, again: { ...again, at: "2026-11-24T09:00:00.000Z" } }, now)).toBe(false);
    // And one nobody has made again for longer than it covers says nothing of now.
    expect(heldLongEnough(rule, new Date("2027-01-19T09:00:00.000Z"))).toBe(false);
  });

  it("counts from when a rule got the words it has now", () => {
    const kept = { by: "uid_nina", at: "2026-12-07T10:00:00.000Z" };
    expect(settledAt({ kept, edited: null })).toBe(kept.at);
    expect(settledAt({ kept, edited: { by: "uid_nina", at: "2026-12-01T10:00:00.000Z" } })).toBe(kept.at);
    expect(settledAt({ kept, edited: { by: "uid_nina", at: "2026-12-09T10:00:00.000Z" } })).toBe("2026-12-09T10:00:00.000Z");
  });

  it("fills in a task with the rule, inside a title's length, and says it held only when it did", () => {
    const task = toRepoTask("Write plans on a page.", true);
    expect(task.title).toBe("Put a rule in the repo: Write plans on a page.");
    expect(task.description).toContain("\n\nWrite plans on a page.\n\nWork has read 4 weeks of chats since your team kept it, and found nobody saying it again. Once the change is merged,");
    expect(toRepoTask("Write plans on a page.", false).description).toContain("\n\nWrite plans on a page.\n\nOnce the change is merged,");
    expect(toRepoTask("x".repeat(RULE_LIMITS.chars), true).title).toHaveLength(WORK_LIMITS.title);
  });

  it("says what the newest read of the chats came to, and never takes a failed one for nothing to learn", () => {
    const at = "2027-01-04T09:00:00.000Z";
    const read = (s: Parameters<typeof readWords>[0]) => readWords(s, "UTC").replace(/ 2027/g, "");
    expect(read(undefined)).toBe("Work hasn't read your recorded chats yet. It looks once a week, and needs 2 with a summary.");
    expect(read({ triedAt: at })).toBe(read(undefined));
    expect(read({ triedAt: at, countedAt: at, chats: 21, unread: 13 })).toBe("Read 21 chats on 4 Jan. 13 more had no messages Work could read, so they taught nothing.");
    expect(read({ triedAt: at, countedAt: at, chats: 1, unread: 1 })).toBe("Read 1 chat on 4 Jan. 1 more had no messages Work could read, so it taught nothing. It needs 2 it can read before it suggests a rule.");
    const failed = "Work couldn't finish reading your chats on 11 Jan. It tries again the next day, and the rules here stay as they are.";
    const later = "2027-01-11T09:00:00.000Z";
    expect(read({ triedAt: later, failedAt: later })).toBe(failed);
    expect(read({ triedAt: later, failedAt: later, countedAt: at, chats: 21, unread: 0 })).toBe(`${failed} Before that, it read 21 chats on 4 Jan.`);
    // Paused: there is no next look to speak of.
    expect(readWords({ triedAt: later, failedAt: later }, "UTC", true).replace(/ 2027/g, "")).toBe("Work couldn't finish reading your chats on 11 Jan. The rules here stay as they are.");
    expect(readWords(undefined, "UTC", true)).toBe("Work hasn't read your recorded chats yet.");
    // It looked again since, so the failure is over.
    expect(read({ triedAt: later, failedAt: at, countedAt: later, chats: 21 })).toBe("Read 21 chats on 11 Jan.");
  });

  it("counts plainly", () => {
    expect([foldedWords(0, 0), foldedWords(0, 9), foldedWords(2, 0), foldedWords(2, 9)]).toEqual(["none yet", "9 kept", "2 suggested", "2 suggested, 9 kept"]);
    expect([rulesWaitingTitle(1), rulesWaitingTitle(3)]).toEqual(["1 rule for your coding agents waits", "3 rules for your coding agents wait"]);
  });

  it("keeps to the house style everywhere", () => {
    const refusals = Object.entries({ ...WORK_MESSAGES, ...KEY_CALL_MESSAGES }).filter(([k]) => k.startsWith("rule")).map(([, v]) => v);
    expect(refusals.length).toBeGreaterThanOrEqual(13);
    for (const text of [...refusals, ...Object.values(RULES_COPY), ...Object.values(OFFER_SAYS), ...Object.values(KEY_CAN_RULES), RULE_NOTE, RULES_UNREAD_AGENT, confirmLine(["push", "merge"]), askBeforePush(true), keptInOtherWords("Ask first."), readWords(undefined, "UTC"), toRepoTask("Ask first.", true).title, toRepoTask("Ask first.", true).description]) {
      expect([...dashesIn(text), ...aiTellsIn(text)], text).toEqual([]);
    }
  });
});
