import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SKILLS_USED_COPY, SkillsUsed } from "./SkillsUsed";
import { withSkills } from "./sourceData";

const used = { skillId: "bs_1", name: "Restock <post>", useId: "bsu_1" };
const html = (skills: Parameters<typeof SkillsUsed>[0]["skills"]) => renderToStaticMarkup(createElement(SkillsUsed, { skills }));

describe("the skills an answer used", () => {
  it("go on the newest answer only", () => {
    const before = [{ role: "agent" }, { role: "user" }, { role: "agent" }];
    expect(withSkills(before, [used])).toEqual([{ role: "agent" }, { role: "user" }, { role: "agent", skills: [used] }]);
    expect(withSkills([{ role: "user" }], [used])).toEqual([{ role: "user" }]);
  });

  it("are named, linked, and offer Not for this only when the use was kept", () => {
    expect(html([used])).toMatch(/Used:.*\/admin\/brand-kit\/skills\/bs_1.*Restock &lt;post&gt;.*Not for this/);
    expect(html([{ ...used, useId: null }])).not.toContain("Not for this");
    expect(html([])).toBe("");
  });

  it("follow the house style", () => {
    for (const text of Object.values(SKILLS_USED_COPY)) expect([...dashesIn(text), ...aiTellsIn(text)]).toEqual([]);
  });
});
