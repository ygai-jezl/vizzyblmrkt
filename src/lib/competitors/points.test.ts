import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { articleParts, COVERED, coveredIn, groupByMeaning, IN_TIME_FLOOR_MS, inTime, PART_TASK, PART_TITLE, POINT_TASK, SAME_POINT } from "./points";

/** Made up: a bakery's article, and points its competitors' articles on the same question make. */
const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };

const ARTICLE = [
  "# Can I freeze a decorated cake?",
  "",
  "Yes, most decorated cakes freeze well for a few weeks if you wrap them well.",
  "",
  "## How to wrap it",
  "",
  "Chill the cake until the icing is firm, then wrap it twice in cling film.",
  "",
  "## Which icings freeze",
  "",
  "Buttercream freezes well. Whipped cream and fresh fruit do not.",
  "",
  "## FAQ",
  "",
  "**Can I refreeze it?** No, eat it once it has thawed.",
].join("\n");

describe("the parts of our article a point may be covered in", () => {
  it("are its opening, each section with its heading, and each question with its answer", () => {
    expect(articleParts(ARTICLE)).toEqual([
      "Yes, most decorated cakes freeze well for a few weeks if you wrap them well.",
      "How to wrap it\nChill the cake until the icing is firm, then wrap it twice in cling film.",
      "Which icings freeze\nButtercream freezes well. Whipped cream and fresh fruit do not.",
      "Can I refreeze it?\nNo, eat it once it has thawed.",
    ]);
  });
});

describe("which of their points our article covers", () => {
  /** Each text points one way: a covered point the same way as the part that makes it. */
  const WAY: Record<string, number[]> = {
    "Chill the icing before you wrap the cake": [1, 0, 0],
    "How to wrap it\nChill the cake until the icing is firm, then wrap it twice in cling film.": [0.9, Math.sqrt(1 - 0.81), 0],
    "Thaw it in the fridge overnight": [0, 0, 1],
  };
  const embed = vi.fn(async (items: Array<{ content: string; title?: string }>) => items.map((i) => WAY[i.content] ?? [0, 1, 0]));

  it("matches each point, as a question, against every part, as a titled document, at the COVERED cut-off", async () => {
    embed.mockClear();
    expect(COVERED).toBeLessThan(0.9);
    const got = await coveredIn(ctx, ["Chill the icing before you wrap the cake", "Thaw it in the fridge overnight"], ARTICLE, { embed });
    expect(got).toEqual({ covered: ["Chill the icing before you wrap the cake"], missing: ["Thaw it in the fridge overnight"] });
    // The points as questions with no title, the parts as documents titled PART_TITLE.
    expect(POINT_TASK).toBe("RETRIEVAL_QUERY");
    expect(PART_TASK).toBe("RETRIEVAL_DOCUMENT");
    const calls = embed.mock.calls as unknown as Array<[Array<{ content: string; title?: string }>, string, string]>;
    expect(calls.map(([items, region, task]) => [task, region, items.map((i) => ("title" in i ? i.title : "(none)"))])).toEqual([
      ["RETRIEVAL_QUERY", "us", ["(none)", "(none)"]],
      ["RETRIEVAL_DOCUMENT", "us", [PART_TITLE, PART_TITLE, PART_TITLE, PART_TITLE]],
    ]);
  });

  it("counts a part at exactly COVERED as covering the point, and one just under as not", async () => {
    const at = (sim: number) => async (items: Array<{ content: string }>, _r: string, task: string) =>
      items.map(() => (task === POINT_TASK ? [1, 0] : [sim, Math.sqrt(1 - sim * sim)]));
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], ARTICLE, { embed: at(COVERED + 0.001) as never })).toEqual({ covered: ["Thaw it in the fridge overnight"], missing: [] });
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], ARTICLE, { embed: at(COVERED - 0.001) as never })).toEqual({ covered: [], missing: ["Thaw it in the fridge overnight"] });
  });

  it("says nothing when one part couldn't be read, as that part may hold the only match", async () => {
    const lostOne = async (items: Array<{ content: string }>, _r: string, task: string) =>
      items.map((i, n) => (task === POINT_TASK ? [1, 0, 0] : n === 1 ? null : (WAY[i.content] ?? [0, 1, 0])));
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], ARTICLE, { embed: lostOne as never })).toBeNull();
  });

  it("says nothing when meaning can't be read, or there is nothing to match", async () => {
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], ARTICLE, { embed: async (items) => items.map(() => null) })).toBeNull();
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], ARTICLE, { embed: async () => Promise.reject(new Error("down")) })).toBeNull();
    expect(await coveredIn(ctx, [], ARTICLE, { embed })).toBeNull();
    expect(await coveredIn(ctx, ["Thaw it in the fridge overnight"], "", { embed })).toBeNull();
  });
});

describe("grouping their points", () => {
  it("embeds each point as a question with no title, in one batch, and groups at SAME_POINT", async () => {
    const embed = vi.fn(async (items: Array<{ content: string }>) => items.map((i) => (i.content.startsWith("Chill") ? [1, 0] : [SAME_POINT + 0.001, Math.sqrt(1 - (SAME_POINT + 0.001) ** 2)])));
    const got = await groupByMeaning(
      ctx,
      [
        { text: "Chill the icing before you wrap the cake", by: "Crumb Co" },
        { text: "Let the frosting firm up in the fridge before wrapping", by: "Rise Bakery" },
      ],
      { embed },
    );
    expect(got).toEqual([{ text: "Chill the icing before you wrap the cake", by: ["Crumb Co", "Rise Bakery"] }]);
    expect(embed).toHaveBeenCalledTimes(1);
    const [items, , task] = embed.mock.calls[0] as unknown as [Array<Record<string, unknown>>, string, string];
    expect(task).toBe("RETRIEVAL_QUERY");
    expect(items.every((i) => !("title" in i))).toBe(true);
  });

  it("never embeds or keeps a point holding a number", async () => {
    const embed = vi.fn(async (items: Array<{ content: string }>) => items.map(() => [1, 0]));
    expect(await groupByMeaning(ctx, [{ text: "Freeze it for up to 3 months", by: "Crumb Co" }], { embed })).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
  });
});

describe("inTime", () => {
  it("gives the answer in time, null when late or failed", async () => {
    expect(await inTime(async () => 3, 100, 0)).toBe(3);
    expect(await inTime(() => new Promise((r) => setTimeout(() => r(3), 200)), 20, 0)).toBeNull();
    expect(await inTime(() => Promise.reject(new Error("down")), 100, 0)).toBeNull();
    expect(await inTime(() => {
      throw new Error("down");
    }, 100, 0)).toBeNull();
  });

  it("never starts the work with less time than its floor: no embedding batch is spent and thrown away", async () => {
    const embed = vi.fn(async (items: Array<{ content: string }>) => items.map(() => [1, 0]));
    const work = () => coveredIn(ctx, ["Chill the icing before you wrap the cake"], ARTICLE, { embed });
    expect(await inTime(work, IN_TIME_FLOOR_MS - 1)).toBeNull();
    expect(await inTime(work, 0)).toBeNull();
    expect(embed).not.toHaveBeenCalled();
    expect(await inTime(work, IN_TIME_FLOOR_MS)).not.toBeNull();
    expect(embed).toHaveBeenCalled();
  });
});
