import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { shipPath } from "@/lib/work/shipPath/path";
import type { RepoShips } from "@/lib/work/shipPath/read";
import { at, logged, notesApp, task } from "@/lib/work/testing/shipPath";
import { ShipPathCard } from "./ShipPathCard";

/** The How you ship card as it draws, for the made-up notes app (src/lib/work/testing/shipPath.ts). */

const notes: RepoShips = {
  provider: "github",
  repo: "Lumen-Example/notes-app",
  path: shipPath(notesApp().tasks, [{ branch: "main", names: ["Release build", "Deploy pages"] }])!,
  at: at(120),
  followed: true,
  github: { readAt: at(120), from: null, why: null, triedAt: at(120) },
};
const site: RepoShips = {
  ...notes,
  repo: "Lumen-Example/site",
  path: shipPath([1, 2].map((n) => task(n, [logged({ kind: "published", where: "npm", at: at(n) })])))!,
  followed: false,
};
const draw = (repos: RepoShips[], more = 0, agents = true) => renderToStaticMarkup(createElement(ShipPathCard, { card: { repos, more, agents }, timeZone: "Europe/London" }));
/** The words a person reads, one space between. */
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("the How you ship card", () => {
  it("says each step, who usually takes it, how many tasks did, the wait before it, and the checks seen on its branch's merges alone", () => {
    expect(text(draw([notes]))).toBe(
      [
        "How you ship Work learned this from your team's last tasks, and your coding agents read it too. It never does or approves a step.",
        "Lumen-Example/notes-app · from the last 11 tasks · median 2 hours from merge to users",
        "1 Pull request an agent 11 of 11 tasks",
        "2 Merge into dev a person 11 of 11 tasks · usually under an hour later",
        "3 Promotion from dev to main a person 10 of 10 tasks · usually 7 hours later Checks seen only on these merges : Release build, Deploy pages",
        "4 Code in this copy of YouGrow seen by Work 10 of 10 tasks · usually under an hour later",
        "5 Deploy to vizzy an agent 3 of 8 tasks · usually under an hour later",
        "6 Switch on in this copy of YouGrow a person 3 of 3 tasks with a switch · usually 24 hours later",
        "Worked out on 7 Nov, from GitHub and the Log.",
      ]
        .join(" ")
        .replace("merges :", "merges:"),
    );
  });

  it("opens the first repo and folds the rest, each saying what it rests on", () => {
    const html = draw([notes, site], 2);
    expect(html.match(/<details open="">/g)).toHaveLength(1);
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html.indexOf("<details open")).toBeLessThan(html.indexOf("Lumen-Example/site"));
    const said = text(html);
    expect(said).toContain("Lumen-Example/site · from the last 2 tasks 1 Publishing to npm not said 2 of 2 tasks This copy doesn't follow pull requests, so this comes from the Log's steps alone.");
    expect(said.endsWith("2 more repos aren't shown here.")).toBe(true);
    expect(text(draw([notes], 1))).toContain("1 more repo isn't shown here.");
  });

  it("says coding agents read it only where they work from Work", () => {
    expect(text(draw([notes], 0, false))).toContain("How you ship Work learned this from your team's last tasks. It never does or approves a step.");
  });

  it("draws a long branch or place as text, never as markup", () => {
    const odd = "fix/<b>bold</b>";
    const html = draw([{ ...notes, path: { ...notes.path, steps: [{ ...notes.path.steps[1]!, where: odd }] } }]);
    expect(html).toContain("Merge into fix/&lt;b&gt;bold&lt;/b&gt;");
  });
});
