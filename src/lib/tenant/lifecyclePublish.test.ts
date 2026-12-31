import { describe, expect, it } from "vitest";
import type { LifecycleVersion } from "@/lib/types/lifecycle";
import { TenantIsolationError } from "./errors";
import { publishLifecycleVersion } from "./lifecyclePublish";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TenantContext } from "./types";

const ctx: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_ana" };
const T = "2026-06-01T09:00:00.000Z";
const LATER = "2026-06-01T09:05:00.000Z";

function world(over: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  db.seed("lifecycle_journeys", "lcj_1", { tenantId: "ten_acme", name: "Welcome", status: "draft", publishedVersion: null, updatedAt: T, ...over });
  const journey = () => db.raw("lifecycle_journeys", "lcj_1")!;
  const publish = (n: number, o: { from?: number | null; at?: string; by?: string; subject?: string; as?: TenantContext } = {}) =>
    publishLifecycleVersion(
      o.as ?? ctx,
      {
        journey: { id: "lcj_1", publishedVersion: o.from === undefined ? (n > 1 ? n - 1 : null) : o.from },
        id: `lcj_1_v${n}`,
        version: { journeyId: "lcj_1", version: n, publishedAt: o.at ?? LATER, publishedBy: o.by ?? "usr_ana", graph: {}, pools: [{ subject: o.subject ?? "Hello" }], settings: {} } as unknown as Omit<LifecycleVersion, "id" | "tenantId">,
        patch: { publishedVersion: n, updatedAt: o.at ?? LATER },
      },
      db,
    );
  return { db, journey, publish };
}

describe("publishing a journey's next version, in one step", () => {
  it("writes the version and the journey that runs it, and a draft goes live", async () => {
    const w = world();
    const made = await w.publish(1);
    expect(made?.journey).toMatchObject({ id: "lcj_1", name: "Welcome", status: "active", publishedVersion: 1, updatedAt: LATER });
    expect(made?.version).toMatchObject({ id: "lcj_1_v1", tenantId: "ten_acme", version: 1, publishedBy: "usr_ana" });
    expect(w.journey()).toMatchObject({ status: "active", publishedVersion: 1 });
    expect(w.db.raw("lifecycle_versions", "lcj_1_v1")).toMatchObject({ tenantId: "ten_acme", pools: [{ subject: "Hello" }] });
  });

  it("writes neither when the database turns it down, and goes through when it is tried again", async () => {
    const w = world();
    w.db.writeFails = () => true;
    await expect(w.publish(1)).rejects.toThrow("UNAVAILABLE");
    expect([w.journey().publishedVersion, w.db.dump("lifecycle_versions")]).toEqual([null, []]);
    w.db.writeFails = undefined;
    expect(await w.publish(1)).not.toBeNull();
  });

  it("writes over a version no journey ever ran, left by a publish that got half way", async () => {
    const w = world();
    w.db.seed("lifecycle_versions", "lcj_1_v1", { tenantId: "ten_acme", version: 1, publishedAt: T, publishedBy: "usr_ana", restoredFrom: 4, pools: [{ subject: "Half way" }] });
    expect(await w.publish(1, { subject: "What it says now" })).not.toBeNull();
    const stored = w.db.raw("lifecycle_versions", "lcj_1_v1")!;
    expect([stored.pools, stored.restoredFrom]).toEqual([[{ subject: "What it says now" }], undefined]);
  });

  it("refuses the second of two at once, and keeps the first one's emails", async () => {
    const w = world();
    w.db.onBeforeCommit = async () => void (await w.publish(1, { by: "usr_ben", subject: "Ben's" }));
    expect(await w.publish(1, { subject: "Ana's" })).toBeNull();
    expect(w.db.raw("lifecycle_versions", "lcj_1_v1")).toMatchObject({ publishedBy: "usr_ben", pools: [{ subject: "Ben's" }] });
    // Nor over a version published since the page was read.
    expect(await w.publish(2, { from: null })).toBeNull();
    expect(w.db.raw("lifecycle_versions", "lcj_1_v2")).toBeUndefined();
  });

  it("knows its own write when the answer to it was lost", async () => {
    const w = world();
    w.db.answerLost = () => {};
    expect((await w.publish(1))?.journey).toMatchObject({ status: "active", publishedVersion: 1 });
    expect(w.db.writeCountFor("lifecycle_versions", "lcj_1_v1")).toBe(1);
  });

  it("leaves one paused that somebody paused just now", async () => {
    const w = world({ status: "active", publishedVersion: 1 });
    w.db.onBeforeCommit = () => w.db.collection("lifecycle_journeys").doc("lcj_1").update({ status: "paused" }) as Promise<void>;
    expect((await w.publish(2))?.journey.status).toBe("paused");
    expect(w.journey()).toMatchObject({ status: "paused", publishedVersion: 2 });
  });

  it("says nothing of another brand's journey, never writes over another brand's version, and answers null for one that is gone", async () => {
    const w = world();
    const other: TenantContext = { ...ctx, tenantId: "ten_other" };
    expect(await w.publish(1, { as: other })).toBeNull();
    w.db.seed("lifecycle_versions", "lcj_1_v1", { tenantId: "ten_other", version: 1 });
    await expect(w.publish(1)).rejects.toThrow(TenantIsolationError);
    expect([w.journey().publishedVersion, w.db.raw("lifecycle_versions", "lcj_1_v1")]).toEqual([null, { tenantId: "ten_other", version: 1 }]);
    await w.db.collection("lifecycle_journeys").doc("lcj_1").delete();
    expect(await w.publish(2)).toBeNull();
    expect(w.db.raw("lifecycle_versions", "lcj_1_v2")).toBeUndefined();
  });
});
