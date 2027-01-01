import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { EDITOR_WORDS } from "@/lib/carousel/words";
import { CarouselSkillsSchema, PieceSkillsSchema, type CarouselSkills, type JourneySkills, type PieceSkills } from "@/lib/types/brandSkill";
import { DraftSkills, ScreenDraftSkills } from "./DraftSkills";
import { DRAFT_SKILLS_COPY, withoutFiles } from "./draftSkillsWords";

const RESTOCK = { skillId: "bs_1", version: 2, name: "Restock post", useId: "bsu_1" };
const piece = { workspaceId: "ws_1", planId: "plan_1", nodeId: "n1" };
/** The words a person sees, without the markup. */
const wordsOf = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/ (?=[,.])/g, "")
    .trim();
const shown = (skills: Partial<PieceSkills> | null) => wordsOf(createElement(DraftSkills, { skills: skills && PieceSkillsSchema.parse(skills), piece, onNoted: () => {} }));
/** The same on a screen that holds its own draft. */
const onScreen = (skills: PieceSkills | JourneySkills | null, not: string[] = [], press = "Draft it again") => wordsOf(createElement(ScreenDraftSkills, { skills, not, press, onNot: () => {} }));

describe("the skills under a draft", () => {
  it("name the one it was written with, and offer Not for this even when its use wasn't kept", () => {
    expect(shown({ used: [RESTOCK] })).toBe("Used: Restock post Not for this");
    expect(shown({ used: [{ ...RESTOCK, useId: null }] })).toBe("Used: Restock post Not for this");
    expect(shown({ used: [RESTOCK, { ...RESTOCK, skillId: "bs_2", name: "Plant care tips" }] })).toBe("Used: Restock post Not for this Plant care tips Not for this");
  });

  it("are no line at all when none fitted", () => {
    expect([shown(null), shown({}), shown({ not: ["bs_1"], from: "abc" })]).toEqual(["", "", ""]);
  });

  it("still say Noted after a reload, until the piece is written again", () => {
    expect(shown({ used: [RESTOCK], not: ["bs_1"] })).toBe(`Used: Restock post ${DRAFT_SKILLS_COPY.noted()}`);
  });

  it("say how to have a carousel written again, which has no Regenerate", () => {
    const under = (skills: object) => wordsOf(createElement(DraftSkills<CarouselSkills>, { skills: CarouselSkillsSchema.parse(skills), piece: { ...piece, part: "carousel" }, said: { noted: EDITOR_WORDS.cardWithout, unread: EDITOR_WORDS.cardUnread }, onNoted: () => {} }));
    expect(under({ used: [RESTOCK] })).toBe("Used: Restock post Not for this");
    expect(under({ used: [RESTOCK], not: ["bs_1"] })).toBe(`Used: Restock post ${EDITOR_WORDS.cardWithout}`);
    expect(under({ unread: true })).toBe(EDITOR_WORDS.cardUnread);
  });

  it("say what the draft was written without", () => {
    expect(shown({ used: [RESTOCK], files: [{ skillId: "bs_1", path: "refs/prices.md", why: "too_long" }] })).toBe("Used: Restock post, without prices.md, which was too long to include. Not for this");
    expect(shown({ used: [RESTOCK], leftOut: { skillId: "bs_2", name: "Plant care tips" } })).toBe("Used: Restock post Not for this Plant care tips also fits, but both together were too long.");
    expect(shown({ unread: true })).toBe(DRAFT_SKILLS_COPY.unread());
    const file = (path: string, why: "too_long" | "unread", skillId = "bs_1") => ({ skillId, path, why });
    expect(withoutFiles([file("a.md", "too_long"), file("b.md", "too_long"), file("c.md", "unread"), file("d.md", "unread", "bs_2")], "bs_1")).toBe(", without a.md and b.md, which were too long to include, and without c.md, which couldn't be read.");
  });

  it("name the button to press on an email, a journey or an intro, and say nothing when no skill fitted", () => {
    const one = PieceSkillsSchema.parse({ used: [RESTOCK] });
    expect(onScreen(one)).toBe("Used: Restock post Not for this");
    expect(onScreen(one, ["bs_1"])).toBe("Used: Restock post Noted. Press Draft it again to write it without this skill.");
    expect(onScreen(PieceSkillsSchema.parse({ unread: true }), [], "Generate")).toBe("YouGrow couldn't check your skills this time, so it wrote this without them. Press Generate to try again.");
    expect([onScreen(null), onScreen(PieceSkillsSchema.parse({}))]).toEqual(["", ""]);
  });

  it("say how many of a journey's emails followed each, and how many couldn't be checked", () => {
    const journey: JourneySkills = { used: [{ ...RESTOCK, name: "Booking reminder", emails: ["a:1", "a:2"] }], of: 7, leftOut: null, files: [], unread: false, unreadIn: 0 };
    expect(onScreen(journey)).toBe("Used: Booking reminder, in 2 of 7 emails. Not for this");
    expect(onScreen({ ...journey, files: [{ skillId: "bs_1", path: "refs/prices.md", why: "unread" }] })).toBe("Used: Booking reminder, in 2 of 7 emails, without prices.md, which couldn't be read. Not for this");
    expect(onScreen({ ...journey, unreadIn: 1 })).toBe("Used: Booking reminder, in 2 of 7 emails. Not for this YouGrow couldn't check your skills for 1 of the 7 emails, so it wrote that one without them.");
    expect(onScreen({ ...journey, used: [], unreadIn: 3 })).toBe("YouGrow couldn't check your skills for 3 of the 7 emails, so it wrote those without them.");
    expect(onScreen({ ...journey, used: [] })).toBe("");
  });

  it("follow the house style", () => {
    const words = [DRAFT_SKILLS_COPY.noted(), DRAFT_SKILLS_COPY.unread(), DRAFT_SKILLS_COPY.leftOut("X"), DRAFT_SKILLS_COPY.inEmails(1, 7), DRAFT_SKILLS_COPY.unreadIn(2, 7), withoutFiles([{ skillId: "s", path: "a.md", why: "unread" }], "s")];
    for (const text of words) expect([...dashesIn(text), ...aiTellsIn(text)]).toEqual([]);
  });
});
