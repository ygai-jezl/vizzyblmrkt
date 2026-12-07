import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { decisionKind, LOOPS, type Decision } from "../registry";
import { registryWeek } from "./registry";
import { RetroRegistrySchema, RETRO_LIMITS } from "./types";

/** The weekly retro's reading of the learning registry (learning loops step 6). */

const lines = Object.entries(LOOPS) as Array<[string, Decision]>;
const gaps = lines.filter(([, d]) => "gap" in d) as Array<[string, Decision & { revisit: string }]>;
const house = (w: string) => [...dashesIn(w), ...aiTellsIn(w)];

describe("the registry's week", () => {
  it("counts every line by what it decides, and keeps every gap's key", () => {
    const { registry } = registryWeek("2026-12-04", null);
    expect(RetroRegistrySchema.safeParse(registry).success).toBe(true);
    expect(Object.values(registry.byDecision).reduce((a, b) => a + b, 0)).toBe(lines.length);
    expect(registry.byDecision.gap).toBe(gaps.length);
    expect(registry.gapKeys).toEqual(gaps.map(([k]) => k).sort());
    expect(registry.gapKeys.length).toBeLessThanOrEqual(RETRO_LIMITS.gapKeys);
  });

  it("lists no gap before its date", () => {
    const first = gaps.map(([, d]) => d.revisit).sort()[0]!;
    const { registry, signals } = registryWeek(first, null);
    expect(registry.gapsDue).toBe(0);
    expect(signals).toEqual([]);
  });

  it("lists every gap past its date for whoever maintains the code, the 5 oldest named, counting rather than assuming how many", () => {
    const { registry, signals } = registryWeek("2099-01-01", null);
    expect(registry.gapsDue).toBe(gaps.length);
    const [line] = signals;
    expect(line).toMatchObject({ signal: "gaps_due", family: "registry", key: "gaps_due", fires: false, value: gaps.length });
    expect(line!.words.startsWith(`${gaps.length} learning gaps in the code this copy runs are past their date, for whoever maintains that code: `)).toBe(true);
    expect(line!.words).toMatch(new RegExp(`and ${gaps.length - 5} more\\.$`));
    expect(line!.refs).toHaveLength(5);
    expect(line!.words.length).toBeLessThanOrEqual(RETRO_LIMITS.words);
    expect(house(line!.words)).toEqual([]);
  });

  it("says which lines changed since last week's entry, or none", () => {
    const keys = registryWeek("2026-12-04", null).registry.gapKeys;
    expect(registryWeek("2026-12-04", keys).signals.find((s) => s.signal === "registry_changed")!.words).toBe("Lines that changed since last week: none.");
    const learns = lines.find(([, d]) => decisionKind(d) === "own")![0];
    const changed = registryWeek("2026-12-04", [...keys.slice(1), learns, "a_line_since_removed"]).signals.find((s) => s.signal === "registry_changed")!;
    expect(changed.value).toBe(3);
    expect(changed.words).toMatch(/became a gap/);
    expect(changed.words).toMatch(/now learns its own way/);
    expect(changed.words).toMatch(/a line that was a gap is no longer in the registry/);
    expect(house(changed.words)).toEqual([]);
  });
});
