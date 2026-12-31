import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant")>()),
  setTenantLearnedChannelPatterns: vi.fn(async () => true),
}));
vi.mock("@/lib/tenant/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/registry")>()),
  getTenantById: vi.fn(async () => ({ id: "ten_lumen", learnedPostPatterns: { channelFragments: { linkedin: { activeVersion: 3, latestVersion: 3, sampleCount: 8 } } } })),
}));

import { appendPatternVersion, setTenantLearnedChannelPatterns } from "@/lib/tenant";
import { LEARNED_PATTERN_VERSIONS } from "@/lib/tenant/patternVersions";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { revertToVersion } from "./patterns";

/** A person reverting a channel's learned patterns counts the version they turned away from as undone (learning loops step 5, 4.4). */

const ctx: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_priya", role: "admin" };

async function seeded() {
  const db = new FakeFirestore();
  await appendPatternVersion(
    ctx,
    { channel: "linkedin", version: 1, directive: "Open with a question.", perform: [], avoid: [], judgeRationale: "First.", evidence: [], championScore: null, createdBy: "auto", createdAt: "2026-11-01T10:00:00.000Z" },
    db,
  );
  return db;
}

afterEach(() => vi.unstubAllEnvs());

describe("revertToVersion", () => {
  it("counts undone against the version in use, in its channel", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = await seeded();
    expect(await revertToVersion(ctx, "linkedin", 1, db)).toEqual({ ok: true });
    const week = sumWeek(db, ctx.tenantId, loopWeekOf(new Date())) as { c: Record<string, unknown> };
    expect(week.c).toEqual({ linkedin: { post_feedback: { v3: { learned: { undone: 1 } } } } });
  });

  it("goes back even when a newer version was stored that the brand's record never named", async () => {
    const db = await seeded();
    // The record says 3 is the newest; 4 was stored, and the write that would have said so failed.
    await appendPatternVersion(ctx, { channel: "linkedin", version: 4, directive: "Open with a number.", perform: [], avoid: [], judgeRationale: "Next.", evidence: [], championScore: null, createdBy: "auto", createdAt: "2026-11-02T10:00:00.000Z" }, db);
    expect(await revertToVersion(ctx, "linkedin", 1, db)).toEqual({ ok: true });
    expect(db.dump("learned_pattern_versions").map((v) => [v.version, v.createdBy, v.directive]).sort()).toEqual([
      [1, "auto", "Open with a question."],
      [4, "auto", "Open with a number."],
      [5, "revert", "Open with a question."],
    ]);
    expect(setTenantLearnedChannelPatterns).toHaveBeenLastCalledWith("ten_lumen", "linkedin", expect.objectContaining({ activeVersion: 5, latestVersion: 5, frozen: true }), undefined, db);
  });

  it("says what it is in words that stay true once learning goes on, and counts the posts behind it, not behind the one turned away from", async () => {
    const db = new FakeFirestore();
    const kinds = [4, 3].map((support, i) => ({ clusterId: `kind${i}`, support, meanLift: 0.5, samplePostIds: [] }));
    await appendPatternVersion(ctx, { channel: "linkedin", version: 1, directive: "Open with a question.", perform: [], avoid: [], judgeRationale: "First.", evidence: kinds, championScore: null, createdBy: "auto", createdAt: "2026-11-01T10:00:00.000Z" }, db);
    expect(await revertToVersion(ctx, "linkedin", 1, db)).toEqual({ ok: true });
    const kept = db.dump(LEARNED_PATTERN_VERSIONS).find((v) => v.createdBy === "revert");
    expect(kept).toMatchObject({ judgeRationale: "The same guidance as v1, from when someone went back to it.", evidence: kinds });
    expect(setTenantLearnedChannelPatterns).toHaveBeenLastCalledWith("ten_lumen", "linkedin", expect.objectContaining({ sampleCount: 7 }), undefined, db);
  });

  it("says no, and changes nothing, when what is stored can't be read just now", async () => {
    vi.mocked(setTenantLearnedChannelPatterns).mockClear();
    const db = await seeded();
    // The version itself is read by its id; the newest is found with a query.
    const unread = failingFirestore(db, { ordered: [LEARNED_PATTERN_VERSIONS] });
    expect(await revertToVersion(ctx, "linkedin", 1, unread)).toEqual({ ok: false, reason: "version_conflict" });
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toHaveLength(1);
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
  });

  it("counts nothing for a version that isn't there, or with LOOPS_ENABLED off", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = await seeded();
    expect(await revertToVersion(ctx, "linkedin", 9, db)).toEqual({ ok: false, reason: "version_not_found" });
    vi.stubEnv("LOOPS_ENABLED", "");
    expect(await revertToVersion(ctx, "linkedin", 1, db)).toEqual({ ok: true });
    expect(db.dump("loop_days")).toEqual([]);
  });
});
