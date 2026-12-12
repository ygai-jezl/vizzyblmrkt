import { describe, expect, it } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import { countProductEvents, countWidgetView, EVENT_NAMES_MAX, VIEW_PAGES_MAX } from "./dailyCounts";

const A = { tenantId: "ten_fernleaf", region: "us" as const };
const B = { tenantId: "ten_other", region: "us" as const };
const NOW = Date.parse("2026-11-18T10:00:00Z");

describe("daily counts", () => {
  it("adds up a launch's widget views per day and shard, and never another brand's", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 3 });
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 3 });
    await countWidgetView(B, "spring", { db, nowMs: NOW, shard: 3 }).catch(() => undefined);
    const a = await forTenant({ ...A, source: "system" }, db).widgetViewDays.getById("wvd:spring:2026-11-18:3");
    expect(a).toMatchObject({ tenantId: "ten_fernleaf", campaignId: "spring", day: "2026-11-18", views: 2 });
    expect(await forTenant({ ...B, source: "system" }, db).widgetViewDays.getById("wvd:spring:2026-11-18:3")).toBeNull();
  });

  it("keeps a visit's page and source beside the day's views, with a cap on pages", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 1, page: "hosted", source: "search" });
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 1, page: "hosted", source: "ai" });
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 1, page: "0123456789abcdef", source: "ai" });
    await countWidgetView(A, "spring", { db, nowMs: NOW, shard: 1 });
    const day = await forTenant({ ...A, source: "system" }, db).widgetViewDays.getById("wvd:spring:2026-11-18:1");
    expect(day).toMatchObject({ views: 4, pages: { hosted: 2, "0123456789abcdef": 1 }, sources: { search: 1, ai: 2 } });
    for (let i = 0; i < VIEW_PAGES_MAX + 2; i += 1) {
      await countWidgetView(A, "busy", { db, nowMs: NOW, shard: 0, page: `p${i}`, source: "direct" });
    }
    const busy = await forTenant({ ...A, source: "system" }, db).widgetViewDays.getById("wvd:busy:2026-11-18:0");
    expect(Object.keys(busy!.pages!)).toHaveLength(VIEW_PAGES_MAX + 1);
    expect(busy!.pages!.other).toBe(2);
    expect(busy!.sources).toEqual({ direct: VIEW_PAGES_MAX + 2 });
  });

  it("adds up a connection's product events by name, with a cap on names", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await countProductEvents(A, "pcn_1", { signed_up: 2, upgraded: 1 }, { db, nowMs: NOW, shard: 0 });
    await countProductEvents(A, "pcn_1", { signed_up: 1, zero: 0 }, { db, nowMs: NOW, shard: 0 });
    const day = await forTenant({ ...A, source: "system" }, db).productEventDays.getById("ped:pcn_1:2026-11-18:0");
    expect(day?.counts).toEqual({ signed_up: 3, upgraded: 1 });
    const many = Object.fromEntries(Array.from({ length: EVENT_NAMES_MAX + 3 }, (_, i) => [`e${i}`, 1]));
    await countProductEvents(A, "pcn_2", many, { db, nowMs: NOW, shard: 0 });
    const capped = await forTenant({ ...A, source: "system" }, db).productEventDays.getById("ped:pcn_2:2026-11-18:0");
    expect(Object.keys(capped!.counts)).toHaveLength(EVENT_NAMES_MAX + 1);
    expect(capped!.counts.other).toBe(3);
  });
});
