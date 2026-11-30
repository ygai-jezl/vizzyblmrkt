import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { safeHref } from "@/lib/content/blog/markdown";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { typedLinkHref } from "./form";
import { decidedLine, linkHost, PLAN_PAGE_COPY, planHref, planPageHref, priorChoiceLine, removedLine, stepParam, versionParam, writtenLine } from "./planView";

// The plan page's pure parts (K's Work slice): a plan keeps https links only and shows their
// host, its address, and its words. Made up hosts only.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/76/plans/plan" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { PlanText, RemoveTextBody } = await import("@/components/admin/work/PlanView");

describe("planHref", () => {
  it("keeps https links only, where an article also keeps site links, anchors and http", () => {
    expect(planHref("https://github.com/lumen-example/notes/issues/12")).toBe("https://github.com/lumen-example/notes/issues/12");
    expect(planHref("  https://docs.lumen.example/export  ")).toBe("https://docs.lumen.example/export");
    for (const bad of ["/admin/work/76", "#steps", "http://docs.lumen.example", "javascript:alert(1)", "data:text/html,hi", "//evil.test/x", "https://", "https://user:pass@docs.lumen.example", "https://docs.lumen.example\\@evil.test", "mailto:nina@example.com"]) {
      expect(planHref(bad), bad).toBeNull();
    }
    // An article keeps these, a plan doesn't: it could link a person into the admin.
    expect(safeHref("/admin/work/76")).toBe("/admin/work/76");
    expect(safeHref("http://docs.lumen.example")).toBe("http://docs.lumen.example");
  });

  it("names a link's host without www", () => {
    expect(linkHost("https://www.github.com/lumen-example")).toBe("github.com");
    expect(linkHost("https://docs.lumen.example/export")).toBe("docs.lumen.example");
    expect(linkHost("not a url")).toBe("");
  });
});

describe("the plan in its page", () => {
  const html = (md: string) => renderToStaticMarkup(createElement(PlanText, { markdown: md }));

  it("draws headings, lists, a table and code, and each link with its host beside it", () => {
    const out = html(
      "# Export notes\n\n## Steps\n1. Add an Export button.\n2. Write each note as a .md file.\n\n| Format | Opens in |\n| --- | --- |\n| GitHub tables | most editors |\n\n```\nnpm test\n```\n\nSee the [export spec](https://github.com/lumen-example/notes/issues/12).",
    );
    expect(out).toContain("<h2");
    expect(out).toContain("<ol");
    expect(out).toContain("<table");
    expect(out).toContain("<pre");
    expect(out).toContain('href="https://github.com/lumen-example/notes/issues/12"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain("export spec</a>");
    expect(out).toContain("(github.com)");
  });

  it("keeps the words of a link it won't follow, and raw HTML as text", () => {
    const out = html("Open [the task](/admin/work/76) or [this](javascript:alert(1)).\n\n<script>alert(1)</script> <img src=x onerror=alert(1)>");
    expect(out).not.toContain("href=");
    expect(out).toContain("the task");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
  });
});

describe("the plan page's address", () => {
  it("is the task, the step and the version, and reads them back", () => {
    expect(planPageHref(76, "plan")).toBe("/admin/work/76/plans/plan");
    expect(planPageHref(76, "build", 2)).toBe("/admin/work/76/plans/build?v=2");
    expect(stepParam("plan")).toBe("plan");
    expect(stepParam("build")).toBe("build");
    expect(stepParam("Plan")).toBeNull();
    expect(versionParam(undefined)).toBeNull();
    expect(versionParam("2")).toBe(2);
    for (const bad of ["0", "02", "x", "1.5", "1000"]) expect(versionParam(bad), bad).toBe("bad");
    expect(versionParam(["1", "2"])).toBe("bad");
  });

  it("is where a kept plan's link opens, given the task's ref; an outside page opens itself", () => {
    const kept = { kind: "plan" as const, planId: `wp_${"a".repeat(20)}`, title: "Export notes plan", version: "2", step: "plan" as const };
    expect(typedLinkHref(kept, "ten_lumen", 76)).toBe("/admin/work/76/plans/plan?v=2");
    expect(typedLinkHref(kept, "ten_lumen")).toBeNull();
    expect(typedLinkHref({ kind: "plan", url: "https://docs.lumen.example/export", title: "Export spec", version: "3" }, "ten_lumen", 76)).toBe("https://docs.lumen.example/export");
  });
});

describe("the plan page's words", () => {
  it("say who wrote it, who chose what, and who removed its text, as the plan draws them", () => {
    expect(writtenLine({ by: "Claude Code, with your key", day: "26 Nov", time: "09:58", lines: 38, where: "Kept in Work" })).toBe("Written by Claude Code, with your key, 26 Nov 09:58 · 38 lines · Kept in Work");
    expect(writtenLine({ by: "you", day: "26 Nov", time: "09:58", lines: 1, where: "Kept in Work" })).toBe("Written by you, 26 Nov 09:58 · 1 line · Kept in Work");
    expect(decidedLine({ option: "a", who: "you", whoStart: "You", day: "26 Nov", time: "10:42", why: null })).toBe("Approved by you on 26 Nov, 10:42.");
    expect(decidedLine({ option: "c", who: "Nina", whoStart: "Nina", day: "26 Nov", time: "10:42", why: "Next quarter." })).toBe("Nina chose Not now on 26 Nov, 10:42: “Next quarter.”");
    expect(priorChoiceLine({ version: 1, option: "b", who: "you", why: "Keep each export under 5 MB, and leave out images for now." })).toBe(
      "On v1 you chose Change it: “Keep each export under 5 MB, and leave out images for now.”",
    );
    expect(removedLine("you", "3 Dec")).toBe("Text removed by you on 3 Dec.");
  });

  it("ask before removing a version's text, saying what stays, in house style", () => {
    expect(PLAN_PAGE_COPY.removeTitle).toBe("Remove this version's text?");
    expect(PLAN_PAGE_COPY.removeAbout).toBe("Use it when a plan holds a key, a password or someone's personal details. The version, who wrote it and its decisions stay.");
    const body = renderToStaticMarkup(createElement(RemoveTextBody, { which: "Plan v1: Export notes plan", error: null }));
    expect(body).toContain("Plan v1: Export notes plan");
    for (const line of Object.values(PLAN_PAGE_COPY)) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
