import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PieceSkillsSchema, type JourneySkills } from "@/lib/types/brandSkill";
import { journeySkillsSaid, pieceSkillsSaid, skillsSaid } from "./said";

const used = (...names: string[]) => PieceSkillsSchema.parse({ used: names.map((name, i) => ({ skillId: `bs_${name}_${i}`, version: 1, name })) });
const unread = PieceSkillsSchema.parse({ unread: true });
const none = PieceSkillsSchema.parse({});
const journey = (more: Partial<JourneySkills> = {}): JourneySkills => ({ used: [], of: 7, leftOut: null, files: [], unread: false, unreadIn: 0, ...more });
const inIt = (name: string, n: number) => ({ skillId: name, version: 1, name, useId: null, emails: Array.from({ length: n }, (_, i) => `p:${i}`) });

describe("what Vizzy is told a draft followed", () => {
  it("names a skill only when our record does, and says when they couldn't be checked", () => {
    expect(skillsSaid(used("Restock post"))).toBe(` It follows the brand's skill "Restock post".`);
    expect(skillsSaid(used("Restock post", 'The "short" one'))).toBe(` It follows the brand's skills "Restock post" and "The 'short' one".`);
    expect(skillsSaid(unread)).toBe(" The brand's skills couldn't be checked this time, so it was written without them.");
    expect([skillsSaid(none), skillsSaid(null), journeySkillsSaid(null), journeySkillsSaid(journey()), pieceSkillsSaid([]), pieceSkillsSaid([none, null])]).toEqual(["", "", "", "", "", ""]);
  });

  it("counts a journey's emails and a workflow's pieces", () => {
    expect(journeySkillsSaid(journey({ used: [inIt("Reminder", 2), inIt("Welcome", 1)] }))).toBe(` Skills followed: "Reminder" in 2 of 7 emails and "Welcome" in 1 of 7 emails.`);
    expect(journeySkillsSaid(journey({ used: [inIt("Reminder", 2)], unreadIn: 1 }))).toBe(` Skills followed: "Reminder" in 2 of 7 emails. The brand's skills couldn't be checked this time for 1 of 7 emails.`);
    expect(journeySkillsSaid(journey({ unread: true }))).toBe(" The brand's skills couldn't be checked this time, so they were written without them.");
    const restock = used("Restock post");
    expect(pieceSkillsSaid([restock])).toBe(` It follows the brand's skill "Restock post".`);
    expect(pieceSkillsSaid([restock, restock, none])).toBe(` Skills followed: "Restock post" in 2 of 3 pieces.`);
  });

  it("follows the house style", () => {
    for (const text of [skillsSaid(used("A", "B")), skillsSaid(unread), journeySkillsSaid(journey({ used: [inIt("A", 1)], unreadIn: 2 })), pieceSkillsSaid([unread, unread])]) expect([...dashesIn(text), ...aiTellsIn(text)], text).toEqual([]);
  });
});
