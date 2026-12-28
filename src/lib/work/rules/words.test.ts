import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { KEY_CALL_MESSAGES, KEY_CAN_RULES } from "../keys/words";
import { WORK_MESSAGES } from "../words";
import { RULE_LIMITS } from "./types";
import { askBeforePush, confirmLine, foldedWords, keptInOtherWords, OFFER_SAYS, RULE_NOTE, ruleAbout, ruleLines, RULES_COPY, RULES_UNREAD_AGENT, rulesWaitingTitle } from "./words";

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
    const rule = { state: "suggested" as const, keyId: key, offeredAt: "2026-12-27T09:00:00.000Z", kept: null };
    expect(ruleAbout(rule, o)).toBe("Offered on 27 Dec by Claude Code, with Sam's key.");
    expect(ruleAbout({ ...rule, state: "kept", kept: { by: "uid_nina", at: "2027-01-04T09:00:00.000Z" } }, o)).toMatch(/^Kept on 4 Jan(?: 2027)? by you\. Offered by Claude Code, with Sam's key\.$/);
  });

  it("counts plainly", () => {
    expect([foldedWords(0, 0), foldedWords(0, 9), foldedWords(2, 0), foldedWords(2, 9)]).toEqual(["none yet", "9 kept", "2 suggested", "2 suggested, 9 kept"]);
    expect([rulesWaitingTitle(1), rulesWaitingTitle(3)]).toEqual(["1 rule for your coding agents waits", "3 rules for your coding agents wait"]);
  });

  it("keeps to the house style everywhere", () => {
    const refusals = Object.entries({ ...WORK_MESSAGES, ...KEY_CALL_MESSAGES }).filter(([k]) => k.startsWith("rule")).map(([, v]) => v);
    expect(refusals.length).toBeGreaterThanOrEqual(13);
    for (const text of [...refusals, ...Object.values(RULES_COPY), ...Object.values(OFFER_SAYS), ...Object.values(KEY_CAN_RULES), RULE_NOTE, RULES_UNREAD_AGENT, confirmLine(["push", "merge"]), askBeforePush(true), keptInOtherWords("Ask first.")]) {
      expect([...dashesIn(text), ...aiTellsIn(text)], text).toEqual([]);
    }
  });
});
