import { describe, expect, it } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import { BlogArticleFreshnessSchema, type BlogArticleFreshness, type FreshnessNewerSource } from "@/lib/types/contentPlan";
import { newerSourceDetail, newerSourceReason } from "./newerSourceReason";
import { freshnessReasons, storedReasons } from "./theirNewPoints";

/** The newer_source reason (PUBLISHER_REFRESH_ENABLED), worked out when read, never stored. Made-up publications. */

const raised: NonNullable<FreshnessNewerSource["raised"]> = {
  articleId: "pa_pub_aaaaaaaaaaaa_0123456789abcdef",
  source: {
    url: "https://research.example.org/knees-2026",
    title: "Knee sounds study",
    publisher: "Example Research",
    year: 2026,
    fact: "Of them, 62% of people with clicking knees reported no pain at all.",
    figure: "62%",
    kind: "named",
    via: { publisher: "Runners' Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" },
  },
  figureYear: null,
  than: "sources",
  at: "2026-12-01T09:00:00.000Z",
};

const record = (over: Partial<BlogArticleFreshness> = {}): BlogArticleFreshness =>
  BlogArticleFreshnessSchema.parse({
    clockDays: 30,
    arm: "test",
    assignedAt: "2026-11-02T08:00:00.000Z",
    state: "due",
    reasons: [{ kind: "dead_link", detail: "1 link no longer opens", hard: true }],
    dueAt: "2026-12-02T00:00:00.000Z",
    sweptAt: "2026-12-03T09:00:00.000Z",
    newerSource: { raised },
    ...over,
  });

describe("the newer_source reason", () => {
  it("says who reported it, the year, the original, and its own sentence", () => {
    expect(newerSourceDetail(raised)).toBe(`Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "Of them, 62% of people with clicking knees reported no pain at all."`);
    expect(newerSourceDetail({ ...raised, source: { ...raised.source, kind: "their_own", publisher: "Runners' Weekly" }, than: "article" })).toBe(
      `Runners' Weekly reported a 2026 figure from its own research, newer than your article: "Of them, 62% of people with clicking knees reported no pain at all."`,
    );
    expect(newerSourceReason({ raised })).toEqual({ kind: "newer_source", detail: newerSourceDetail(raised), hard: true });
    expect(newerSourceReason({ raised: null })).toBeNull();
    expect(newerSourceReason(undefined)).toBeNull();
    expect(newerSourceReason({ raised: { ...raised, source: { ...raised.source, year: null } } })).toBeNull();
  });

  it("is 200 characters at most, its quote cut at a whole word", () => {
    const long = "Across the twelve month follow up, 62% of the people with clicking knees reported no pain at all, and most of them kept running every week without any change to their training or their shoes.";
    const detail = newerSourceDetail({ ...raised, source: { ...raised.source, fact: long } });
    expect(detail.length).toBeLessThanOrEqual(200);
    expect(detail).toMatch(/^Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "Across the twelve month follow up, 62% of the people/);
    expect(detail.endsWith("…\"")).toBe(true);
    // Cut between words, never inside one.
    const quoted = detail.slice(detail.indexOf('"') + 1, -2);
    expect(long.startsWith(quoted)).toBe(true);
    expect(long[quoted.length]).toBe(" ");
    expect(dashesIn(detail)).toEqual([]);
  });

  it("shows only while newer sources are on for the brand, after the stored reasons", () => {
    const f = record();
    expect(freshnessReasons(f, { press: true }).map((r) => r.kind)).toEqual(["dead_link", "newer_source"]);
    expect(freshnessReasons(f, { press: false }).map((r) => r.kind)).toEqual(["dead_link"]);
    expect(freshnessReasons(f, {}).map((r) => r.kind)).toEqual(["dead_link"]);
    // Keeping up with them is its own: one on never shows the other.
    expect(freshnessReasons(f, { theirs: true }).map((r) => r.kind)).toEqual(["dead_link"]);
    expect(freshnessReasons(record({ newerSource: undefined }), { press: true }).map((r) => r.kind)).toEqual(["dead_link"]);
  });

  it("is never stored: taken off before a write, and dropped when a record carrying it is read", () => {
    const f = record();
    expect(storedReasons(freshnessReasons(f, { press: true })).map((r) => r.kind)).toEqual(["dead_link"]);
    const written = { ...f, reasons: freshnessReasons(f, { press: true }) };
    expect(BlogArticleFreshnessSchema.parse(written).reasons.map((r) => r.kind)).toEqual(["dead_link"]);
  });
});
