import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An issue of the brand's newsletter (Work task 57): the worker rebuilds the newsletter tag from
// the ticked launches' weekly lists, then sends one campaign to it minus the stop tag.
const mc = vi.hoisted(() => {
  const members: Record<number, string[]> = { 1: ["ann@example.com", "bo@example.com"], 2: ["bo@example.com", "cy@example.com"], 9: [] };
  return {
    members,
    lookupTagSegment: vi.fn(async (_cfg: unknown, name: string) => ({ ok: true as const, id: ({ "weekly-cmp_a": 1, "weekly-cmp_b": 2 } as Record<string, number>)[name] ?? null })),
    segmentMembers: vi.fn(async (_cfg: unknown, id: number) => ({ ok: true, data: [...(members[id] ?? [])] })),
    ensureTagSegment: vi.fn(async (_cfg: unknown, name: string) => ({ ok: true, data: name.startsWith("yg-stop-") ? 7 : 9 })),
    changeSegmentMembers: vi.fn(async (_cfg: unknown, id: number, change: { add?: string[]; remove?: string[] }) => {
      members[id] = [...new Set([...(members[id] ?? []), ...(change.add ?? [])])].filter((e) => !(change.remove ?? []).includes(e));
      return { ok: true };
    }),
    createCampaign: vi.fn(async (_cfg: unknown, _input: Record<string, unknown>) => ({ ok: true, data: { id: "mc_1" } })),
    setCampaignContent: vi.fn(async () => ({ ok: true })),
    getCampaignStatus: vi.fn(async () => "save"),
    sendCampaign: vi.fn(async () => ({ ok: true })),
  };
});
vi.mock("@/lib/mailchimp/client", async (orig) => {
  const real = await orig<typeof import("@/lib/mailchimp/client")>();
  const { members: _m, ...fns } = mc;
  return { ...real, ...fns };
});
const consent = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/consent/flags", async (orig) => ({
  ...(await orig<typeof import("@/lib/consent/flags")>()),
  isConsentCheckEnabled: () => consent.on,
}));
vi.mock("@/lib/mailchimp/config", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailchimp/config")>()),
  resolveMailchimpConfig: () => ({ ok: true, config: { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "shared" } }),
}));

import { processEmailJobs } from "./delivery";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { seedNewsletter } from "@/lib/newsletter/testing/seed";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const KEY = "broadcast:bc_1";
const T = "2020-01-01T00:00:00.000Z";

function seeded(settings: Record<string, unknown> = { lists: ["cmp_a", "cmp_b", "cmp_gone"] }, over: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  seedNewsletter(db, "ten_A", "ws_nl", settings, over);
  db.seed("campaigns", "cmp_a", { tenantId: "ten_A", waitlistName: "Beta list" });
  db.seed("campaigns", "cmp_b", { tenantId: "ten_A", waitlistName: "App launch" });
  db.seed("broadcasts", "bc_1", {
    tenantId: "ten_A",
    campaignId: null,
    newsletterId: "ws_nl",
    audienceMode: "newsletter",
    name: "Issue 1",
    subject: "This week at Acme",
    body: "# This week at Acme\n\nHello.",
    status: "queued",
    mailchimpCampaignId: null,
    stats: null,
    lastError: null,
    createdAt: T,
    sentAt: null,
  });
  db.seed("email_jobs", KEY, {
    tenantId: "ten_A",
    campaignId: "ws_nl",
    type: "broadcast",
    status: "pending",
    dedupeKey: KEY,
    scheduledAt: T,
    attempts: 0,
    claimedAt: null,
    emailSentAt: null,
    payload: { broadcastId: "bc_1" },
    lastError: null,
    createdAt: T,
    processedAt: null,
  });
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("EMAIL_REPLY_TO", "hello@example.com");
  mc.members[1] = ["ann@example.com", "bo@example.com"];
  mc.members[2] = ["bo@example.com", "cy@example.com"];
  mc.members[9] = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("sending an issue of the brand's newsletter", () => {
  it("goes once to everyone on the ticked lists, through the brand's newsletter tag", async () => {
    const db = seeded();
    const r = await processEmailJobs(ctx, 25, db);
    expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: null });
    expect(r).toMatchObject({ processed: 1, done: 1, failed: 0 });
    expect(mc.members[9]!.sort()).toEqual(["ann@example.com", "bo@example.com", "cy@example.com"]);
    expect(mc.createCampaign).toHaveBeenCalledTimes(1);
    expect(mc.createCampaign.mock.calls[0]![1]).toMatchObject({ subject: "This week at Acme", title: "Acme weekly: Issue 1", fromName: "ten_A Co", segmentId: 9 });
    expect(mc.createCampaign.mock.calls[0]![1]).not.toHaveProperty("excludeSegmentId");
    expect(mc.sendCampaign).toHaveBeenCalledWith(expect.anything(), "mc_1");
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_1", campaignIds: ["cmp_a", "cmp_b"], lastError: null });
  });

  it("leaves out the people the consent record stops, with the check on", async () => {
    consent.on = true;
    await processEmailJobs(ctx, 25, seeded());
    consent.on = false;
    expect(mc.createCampaign.mock.calls[0]![1]).toMatchObject({ segmentId: 9, excludeSegmentId: 7 });
  });

  it("refuses with nothing ticked or nobody on the lists, and never sends wider", async () => {
    for (const [settings, code] of [
      [{ lists: [] }, "newsletter_no_lists"],
      [{ lists: ["cmp_gone"] }, "newsletter_no_lists"],
    ] as const) {
      const db = seeded(settings);
      await processEmailJobs(ctx, 25, db);
      expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: code });
    }
    mc.members[1] = [];
    mc.members[2] = [];
    const db = seeded();
    await processEmailJobs(ctx, 25, db);
    expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: "newsletter_nobody" });
    expect(mc.createCampaign).not.toHaveBeenCalled();
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "queued" });
  });

  it("fails without retries when the newsletter is archived", async () => {
    const db = seeded({ lists: ["cmp_a"] }, { archivedAt: "2026-12-01T00:00:00.000Z" });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "failed", lastError: "newsletter_missing" });
    expect(mc.createCampaign).not.toHaveBeenCalled();
  });

  it("sends again with the issue's words as they are now, never a stale draft campaign", async () => {
    const db = seeded({ lists: ["cmp_a"] });
    db.seed("broadcasts", "bc_1", { ...(db.raw("broadcasts", "bc_1") as object), mailchimpCampaignId: "mc_old", subject: "Fixed subject" });
    await processEmailJobs(ctx, 25, db);
    expect(mc.createCampaign).toHaveBeenCalledTimes(1);
    expect(mc.createCampaign.mock.calls[0]![1]).toMatchObject({ subject: "Fixed subject" });
    expect(mc.sendCampaign).toHaveBeenCalledWith(expect.anything(), "mc_1");
    expect(mc.sendCampaign).not.toHaveBeenCalledWith(expect.anything(), "mc_old");
  });

  it("never sends twice: a campaign Mailchimp already sent, or can't say, is kept", async () => {
    for (const status of ["sent", null] as const) {
      vi.clearAllMocks();
      mc.getCampaignStatus.mockImplementation(async () => status as unknown as string);
      const db = seeded({ lists: ["cmp_a"] });
      db.seed("broadcasts", "bc_1", { ...(db.raw("broadcasts", "bc_1") as object), mailchimpCampaignId: "mc_old" });
      await processEmailJobs(ctx, 25, db);
      expect(mc.createCampaign).not.toHaveBeenCalled();
      if (status === "sent") expect(mc.sendCampaign).not.toHaveBeenCalled();
      else expect(mc.sendCampaign).toHaveBeenCalledWith(expect.anything(), "mc_old");
    }
    mc.getCampaignStatus.mockImplementation(async () => "save");
  });
});
