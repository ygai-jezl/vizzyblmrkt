import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { nextUpDocId } from "@/lib/types/autopilot";
import { writeLiveMark } from "./foundLive";
import { samplePlan } from "./testing/samplePlan";

/**
 * Next up keeps up through Found live and It's live: an article written from a pick says live
 * under Done lately once it is marked live, whether the mark approves it or not. Made-up brand.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const URL = "https://acme.example/blog/visibility";
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];

async function setup() {
  const db = new FakeFirestore();
  const plan = samplePlan();
  db.seed("workspaces/ws1/content_plans", plan.id, plan);
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Acme blog" } as never);
  // Written from the pick earlier: it is under Done lately as writing.
  await forTenant(A, db).nextUp.create(nextUpDocId("ten_A"), {
    picks: [],
    notOnMap: [],
    missing: [],
    candidates: 3,
    at: "2026-11-27T01:38:00.000Z",
    by: "schedule",
    done: [{ questionId: "q_aaaaaaaa", question: "What is AI visibility?", planId: "plan_1", workspaceId: "ws1", state: "writing", url: null, at: "2026-11-28T20:24:00.000Z" }],
  } as never);
  return { db, plan };
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("an article from a pick marked live", () => {
  for (const approve of [true, false]) {
    it(`says live under Done lately, with its address (approving: ${approve})`, async () => {
      const { db, plan } = await setup();
      const at = "2026-11-28T20:35:00.000Z";
      expect(await writeLiveMark(A, { workspaceId: "ws1", plan, nodeId: "hub", mark: () => ({ url: URL, at, by: "check", titleMatched: true }) as never, approve }, { db })).not.toBeNull();
      expect((await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A")))!.done).toEqual([
        { questionId: "q_aaaaaaaa", question: "What is AI visibility?", planId: "plan_1", workspaceId: "ws1", state: "live", url: URL, at: "2026-11-28T20:24:00.000Z", liveAt: at },
      ]);
    });
  }
});
