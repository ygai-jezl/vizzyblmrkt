import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { leaderboardRows } from "./leaderboardRows";

// The Leaderboard block's rows: the idea's own leaderboard, masked as today's sign-up page shows it.

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };

const campaign = (over: Partial<Campaign> = {}): Campaign =>
  ({ id: "camp1", tenantId: "ten_A", waitlistName: "Sensor", usesLeaderboard: true, leaderboardLength: 2, configurationStyleJson: {}, ...over }) as Campaign;

function world(): FakeFirestore {
  const db = new FakeFirestore();
  const person = (id: string, firstName: string | null, lastName: string, amountReferred: number, createdAt: string, tenantId = "ten_A") =>
    db.seed("signups", id, { tenantId, campaignId: "camp1", firstName, lastName, email: `${id}@example.com`, phone: "+15555550100", status: "verified_active", amountReferred, score: amountReferred, createdAt });
  person("s1", "Ana", "Smith", 4, "2026-12-01T10:00:00Z");
  person("s2", "Bo", "Jones", 1, "2026-12-01T11:00:00Z");
  person("s3", null, "Lee", 2, "2026-12-01T12:00:00Z");
  person("s4", "Cy", "Moss", 0, "2026-12-01T09:00:00Z");
  person("other", "Zed", "Other", 9, "2026-12-01T08:00:00Z", "ten_B");
  return db;
}
const fdb = (db: FakeFirestore) => db as unknown as FirestoreLike;

describe("leaderboardRows", () => {
  it("lists the idea's own length of referrers, with a first name and an initial only", async () => {
    const rows = await leaderboardRows(A, campaign(), "en", fdb(world()));
    expect(rows).toEqual([
      { rank: 1, name: "Ana S.", referrals: "4 referrals" },
      { rank: 2, name: "Someone L.", referrals: "2 referrals" },
    ]);
    const text = JSON.stringify(rows);
    for (const hidden of ["Smith", "Lee", "@example.com", "5555550100", "Zed"]) expect(text).not.toContain(hidden);
  });

  it("is null when the idea has no leaderboard, and empty while nobody has referred anyone", async () => {
    expect(await leaderboardRows(A, campaign({ usesLeaderboard: false }), "en", fdb(world()))).toBeNull();
    expect(await leaderboardRows(A, campaign({ leaderboardLength: 0 }), "en", fdb(world()))).toBeNull();
    expect(await leaderboardRows(A, campaign(), "en", fdb(new FakeFirestore()))).toEqual([]);
  });

  it("words the referrals in the page's language", async () => {
    const rows = await leaderboardRows(A, campaign({ leaderboardLength: 5 }), "de", fdb(world()));
    expect(rows?.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(rows?.[2]?.referrals).not.toBe("1 referral");
  });

  it("never reads another brand's people", async () => {
    const rows = await leaderboardRows(B, campaign({ tenantId: "ten_B", leaderboardLength: 5 }), "en", fdb(world()));
    expect(rows).toEqual([{ rank: 1, name: "Zed O.", referrals: "9 referrals" }]);
  });
});
