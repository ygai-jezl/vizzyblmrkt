import { describe, expect, it } from "vitest";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { versionDocId } from "@/lib/lifecycle/enrol";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { weeklyStepOf } from "./weeklyStep";

const ctx = { tenantId: "ten_A", region: "us", source: "idtoken" } as TenantContext;
const ID = waitlistJourneyId("spring");
const end = (data: Record<string, unknown>) => ({ nodes: [{ id: "end", type: "exit", data }], edges: [] });
const weekly = end({ exitTarget: "weekly" });
const plain = end({});

/** Spring's welcome journey on the lifecycle engine. `live`: the published version's graph. */
function lifecycle(over: Record<string, unknown>, live?: ReturnType<typeof end>) {
  const db = new FakeFirestore();
  db.seed("lifecycle_journeys", ID, { tenantId: "ten_A", status: "active", publishedVersion: live ? 1 : null, draft: { graph: plain }, ...over });
  if (live) db.seed("lifecycle_versions", versionDocId(ID, 1), { tenantId: "ten_A", journeyId: ID, version: 1, graph: live });
  return db;
}
const spring = { id: "spring", waitlistEngine: "lifecycle" as const };

describe("weeklyStepOf", () => {
  it("reads the published version, never an unpublished change", async () => {
    expect(await weeklyStepOf(ctx, spring, lifecycle({}, weekly))).toEqual({ running: true, step: true, href: `/admin/lifecycle/${ID}` });
    expect(await weeklyStepOf(ctx, spring, lifecycle({ draft: { graph: weekly } }, plain))).toMatchObject({ running: true, step: false });
  });

  it("tells a paused journey from one that ends without the weekly step", async () => {
    expect(await weeklyStepOf(ctx, spring, lifecycle({ status: "paused" }, weekly))).toMatchObject({ running: false, step: true });
    expect(await weeklyStepOf(ctx, spring, lifecycle({ status: "paused" }, plain))).toMatchObject({ running: false, step: false });
  });

  it("reads the draft of one nobody has published, which isn't running", async () => {
    expect(await weeklyStepOf(ctx, spring, lifecycle({ status: "draft", draft: { graph: weekly } }))).toMatchObject({ running: false, step: true });
  });

  it("reads the first engine's journey, and says neither when there is none", async () => {
    const db = new FakeFirestore();
    expect(await weeklyStepOf(ctx, { id: "spring" }, db)).toEqual({ running: false, step: false, href: "/admin/launches/spring/journey" });
    db.seed("journeys", "journey_spring", { tenantId: "ten_A", campaignId: "spring", status: "active", graph: end({ exitTargetKind: "weekly" }) });
    expect(await weeklyStepOf(ctx, { id: "spring" }, db)).toMatchObject({ running: true, step: true });
  });
});
