import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PieceSkillsSchema, type PieceSkills } from "@/lib/types/brandSkill";
import { DraftSkills } from "./DraftSkills";
import { DRAFT_SKILLS_COPY, withoutFiles } from "./draftSkillsWords";

const RESTOCK = { skillId: "bs_1", version: 2, name: "Restock post", useId: "bsu_1" };
const piece = { workspaceId: "ws_1", planId: "plan_1", nodeId: "n1" };
/** The words a person sees, without the markup. */
const shown = (skills: Partial<PieceSkills> | null) =>
  renderToStaticMarkup(createElement(DraftSkills, { skills: skills && PieceSkillsSchema.parse(skills), piece, onNoted: () => {} }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/ (?=[,.])/g, "")
    .trim();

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
    expect(shown({ used: [RESTOCK], not: ["bs_1"] })).toBe(`Used: Restock post ${DRAFT_SKILLS_COPY.noted}`);
  });

  it("say what the draft was written without", () => {
    expect(shown({ used: [RESTOCK], files: [{ skillId: "bs_1", path: "refs/prices.md", why: "too_long" }] })).toBe("Used: Restock post, without prices.md, which was too long to include. Not for this");
    expect(shown({ used: [RESTOCK], leftOut: { skillId: "bs_2", name: "Plant care tips" } })).toBe("Used: Restock post Not for this Plant care tips also fits, but both together were too long.");
    expect(shown({ unread: true })).toBe(DRAFT_SKILLS_COPY.unread);
    const file = (path: string, why: "too_long" | "unread", skillId = "bs_1") => ({ skillId, path, why });
    expect(withoutFiles([file("a.md", "too_long"), file("b.md", "too_long"), file("c.md", "unread"), file("d.md", "unread", "bs_2")], "bs_1")).toBe(", without a.md and b.md, which were too long to include, and without c.md, which couldn't be read.");
  });

  it("follow the house style", () => {
    const words = [DRAFT_SKILLS_COPY.noted, DRAFT_SKILLS_COPY.unread, DRAFT_SKILLS_COPY.leftOut("X"), withoutFiles([{ skillId: "s", path: "a.md", why: "unread" }], "s")];
    for (const text of words) expect([...dashesIn(text), ...aiTellsIn(text)]).toEqual([]);
  });
});
