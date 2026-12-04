import { describe, expect, it } from "vitest";
import { ARTICLES, GROUPS, measure, reportLines, SUBJECTS, type Embedder } from "./questionDupes";

// scripts/measure-question-dupes.ts: each side embedded as its reader embeds it on brand search (ADR-0025).

describe("the calibration groups", () => {
  it("titles each side as brand search's indexer does", () => {
    const [proposal, onMap] = SUBJECTS.repeats[0]!;
    expect(proposal.as).toEqual({ task: "document", title: "Repotting figs" });
    expect(onMap.as).toEqual({ task: "document", title: "Repotting a fiddle leaf fig" });
    expect(onMap.body).toBe("Repotting a fiddle leaf fig\n\nWhen should I repot a fiddle leaf fig?\n\nWhat size pot does a fiddle leaf fig need?");
    for (const g of GROUPS) expect(g.repeats.length && g.apart.length, g.name).toBeTruthy();
    const [question, article] = ARTICLES.repeats[0]!;
    expect(question.as).toEqual({ task: "query" });
    expect(article.as).toEqual({ task: "document", title: "Leafy Shop: How to repot a fiddle leaf fig" });
    expect(article.body?.startsWith("Repot in spring")).toBe(true);
  });

  it("embeds queries as queries and documents with their titles, and reports each group", async () => {
    const seen: Array<{ task: string; title?: string; content: string }> = [];
    // Close pairs share their first word; others don't.
    const embed: Embedder = async (items, task) =>
      items.map((i) => {
        seen.push({ task, title: i.title, content: i.content });
        const w = i.content.toLowerCase().split(/\W+/).filter(Boolean)[0] ?? "";
        return [w.length % 3, w.length % 5, 1];
      });
    const lines = await measure(GROUPS.slice(0, 1), embed);
    expect(lines[1]).toBe("Subject against subject: LOOKS_LIKE (src/lib/brandMap/embed.ts)");
    expect(seen.every((s) => s.task === "document" && s.title && s.content.startsWith(s.title))).toBe(true);
  });

  it("says where a cut-off separates the groups, or that none does", () => {
    const group = { name: "G", cutOff: "X" };
    expect(reportLines(group, [0.9, 0.95], [0.5, 0.7])[3]).toBe("  separated: any cut-off between 0.700 and 0.900 (midpoint 0.800)");
    expect(reportLines(group, [0.6, 0.95], [0.5, 0.7])[3]).toBe("  OVERLAP: no cut-off separates them (lowest close 0.600, highest different 0.700)");
  });

  it("refuses to report when the model gives no vector", async () => {
    await expect(measure(GROUPS.slice(0, 1), async (items) => items.map(() => null))).rejects.toThrow("embedding failed");
  });
});
