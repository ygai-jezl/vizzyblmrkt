import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { RetroVizzyHomeSchema } from "./types";
import { vizzyHomeLine, vizzyHomeWeek } from "./vizzyHome";

/** Vizzy in the home brand this week (learning loops step 6): Acme's own `vw:` week, counts only. */

const WEEK = {
  turns: 212,
  out: { done: 209, engine: 3 },
  vz: { "4b90d1": { turns: 212, out: { done: 209, engine: 3 }, core: { aaaaaa: 212 } } },
  tool: { "get_work#abc123": { calls: 40, ok: 38, error: 2 }, "get_task#abc123": { calls: 10, ok: 10 }, "get_work#def456": { calls: 1, ok: 1 } },
  model: { "gemini-x": { turns: 212 } },
};

describe("Vizzy in the home brand", () => {
  it("keeps the turns, the versions and the tools that replied with an error, by name", () => {
    const v = vizzyHomeWeek(WEEK)!;
    expect(v).toEqual({ turns: 212, versions: [{ vz: "4b90d1", turns: 212, engine: 3, broke: 0 }], toolErrors: [{ name: "get_work", calls: 41, errors: 2 }] });
    expect(RetroVizzyHomeSchema.safeParse(v).success).toBe(true);
  });

  it("says the week in words, as the mockup does", () => {
    const line = vizzyHomeLine(vizzyHomeWeek(WEEK)!, "Acme");
    expect(line).toMatchObject({ signal: "vizzy_home", family: "vizzy", key: "vizzy_home", fires: false });
    expect(line.words).toBe("Vizzy in Acme this week: 212 chat turns, all on version 4b90d1. 3 ended in an engine error; get_work replied with an error twice.");
    expect([...dashesIn(line.words), ...aiTellsIn(line.words)]).toEqual([]);
  });

  it("names the top 3 versions, a quiet week, and nothing for no turns", () => {
    const many = vizzyHomeWeek({ turns: 30, vz: { aaaaaa: { turns: 10 }, bbbbbb: { turns: 12 }, cccccc: { turns: 5 }, dddddd: { turns: 3 }, none: { turns: 0 } } })!;
    expect(many.versions.map((v) => v.vz)).toEqual(["bbbbbb", "aaaaaa", "cccccc"]);
    expect(vizzyHomeLine(many, "Acme").words).toBe("Vizzy in Acme this week: 30 chat turns, most on version bbbbbb.");
    expect(vizzyHomeWeek({ turns: 0 })).toBeNull();
    expect(vizzyHomeWeek(null)).toBeNull();
    expect(vizzyHomeWeek({ turns: 5, tool: { "Bad Key": { calls: 1, error: 1 } }, vz: { "not-a-hash": { turns: 5 } } })).toEqual({ turns: 5, versions: [], toolErrors: [] });
  });
});
