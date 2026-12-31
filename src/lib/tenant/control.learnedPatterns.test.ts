import { describe, expect, it } from "vitest";
import type { LearnedChannelPatterns, Tenant } from "@/lib/types/tenant";
import { setTenantLearnedChannelPatterns } from "./control";
import { FakeFirestore } from "./testing/fakeFirestore";

/** What a brand's record says it learned on a channel is written after the version it was read with, or not at all. */

const learned = (latestVersion: number, over: Partial<LearnedChannelPatterns> = {}): LearnedChannelPatterns => ({
  directive: `Version ${latestVersion}`,
  perform: [],
  avoid: [],
  sampleCount: 5,
  championScore: null,
  activeVersion: latestVersion,
  latestVersion,
  pinnedVersion: null,
  frozen: false,
  ...over,
});
const world = (channelFragments?: Record<string, LearnedChannelPatterns>) => {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_hearth", { tenantName: "Hearth Bakery", ...(channelFragments ? { learnedPostPatterns: { channelFragments } } : {}) });
  return db;
};
const kept = (db: FakeFirestore) => (db.raw("tenants", "ten_hearth") as unknown as Tenant).learnedPostPatterns?.channelFragments;

describe("setTenantLearnedChannelPatterns", () => {
  it("writes the first one, and the next after it, each on its own channel", async () => {
    const db = world();
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(1), 0, db)).toBe(true);
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "x", learned(1), 0, db)).toBe(true);
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(2), 1, db)).toBe(true);
    expect(kept(db)).toMatchObject({ linkedin: { latestVersion: 2 }, x: { latestVersion: 1 } });
    expect(db.raw("tenants", "ten_hearth")).toMatchObject({ tenantName: "Hearth Bakery" });
  });

  it("writes nothing over one its writer didn't know of", async () => {
    const reverted = learned(3, { frozen: true, pinnedVersion: 3 });
    const db = world({ linkedin: reverted });
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(3), 2, db)).toBe(false);
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(1), 0, db)).toBe(false);
    expect(kept(db)).toEqual({ linkedin: reverted });
  });

  it("tells it from one that lands while it is being written", async () => {
    const db = world({ linkedin: learned(1) });
    db.onBeforeCommit = async () => {
      await db.collection("tenants").doc("ten_hearth").update({ "learnedPostPatterns.channelFragments.linkedin": learned(2, { frozen: true }) });
    };
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(2), 1, db)).toBe(false);
    expect(kept(db)?.linkedin).toMatchObject({ frozen: true });
  });

  it("always writes what a person asks for, whatever is there", async () => {
    const db = world({ linkedin: learned(4) });
    expect(await setTenantLearnedChannelPatterns("ten_hearth", "linkedin", learned(5, { frozen: true }), undefined, db)).toBe(true);
    expect(kept(db)?.linkedin).toMatchObject({ latestVersion: 5, frozen: true });
  });
});
