import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BRAND_SKILL_JOBS } from "@/lib/types/brandSkill";
import { BrandSkillCheck } from "./BrandSkillCheck";
import { BrandSkillJobs, whoFollows } from "./BrandSkillJobs";

const html = (writersOn: boolean) => renderToStaticMarkup(createElement(BrandSkillJobs, { legend: "Jobs it is for (optional)", jobs: ["emails"], writersOn, onChange: () => {} }));

describe("who follows a skill", () => {
  it("is said under the ticks, only with the writers on", () => {
    expect(html(true)).toContain("Writers follow it only for the jobs ticked here: your email writer will.");
    expect(html(false)).not.toContain("<p");
    expect(html(false)).not.toContain("aria-describedby");
  });

  it("names each writer, and none for a job no writer does", () => {
    expect(whoFollows(["emails", "posts", "articles"])).toBe("Vizzy can use it for anything. Writers follow it only for the jobs ticked here: your article, post and email writers will.");
    expect(whoFollows(["posts", "pages"])).toContain("your post writer will.");
    expect(whoFollows(["emails", "investors"])).toContain("your email and investor intro writers will.");
    expect(whoFollows(["pages"])).toContain("no writer follows skills");
    expect(whoFollows([])).toContain("until a job is ticked");
    for (const text of [whoFollows([...BRAND_SKILL_JOBS]), whoFollows(["pages"]), whoFollows([])]) expect([...dashesIn(text), ...aiTellsIn(text)]).toEqual([]);
  });

  it("the check says writers skip a line that needs a tool, only with the writers on", () => {
    const check = (writersOn?: boolean) => renderToStaticMarkup(createElement(BrandSkillCheck, { look: "needs_look", whole: true, findings: [{ kind: "tool", file: "", line: 3, text: "Search the web" }], writersOn }));
    expect(check(true)).toContain("“Search the web”. Writers skip this line.");
    expect(check()).not.toContain("Writers");
  });
});
