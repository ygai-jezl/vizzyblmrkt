import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A brand changes the Mailchimp account it sends from (Settings › Connections): people who asked to
// stop meanwhile get nothing from the new one, and a send that failed in the old one can go again.
const mc = vi.hoisted(() => {
  const names: string[] = [];
  const members: Record<string, string[]> = {};
  const idOf = (name: string) => names.indexOf(name) + 1;
  const make = (name: string) => {
    if (!names.includes(name)) names.push(name);
    members[name] ??= [];
    return idOf(name);
  };
  return {
    names,
    members,
    make,
    audience: "new-list",
    fns: {
      lookupTagSegment: vi.fn(async (_cfg: unknown, name: string) => ({ ok: true as const, id: names.includes(name) ? idOf(name) : null })),
      findTagSegmentId: vi.fn(async (_cfg: unknown, name: string) => (names.includes(name) ? idOf(name) : null)),
      segmentMembers: vi.fn(async (_cfg: unknown, id: number): Promise<{ ok: boolean; data?: string[]; reason?: string }> => ({ ok: true, data: [...members[names[id - 1]!]!] })),
      ensureTagSegment: vi.fn(async (_cfg: unknown, name: string) => ({ ok: true, data: make(name) })),
      changeSegmentMembers: vi.fn(async (_cfg: unknown, id: number, change: { add?: string[]; remove?: string[] }) => {
        const name = names[id - 1]!;
        members[name] = [...new Set([...members[name]!, ...(change.add ?? [])])].filter((e) => !(change.remove ?? []).includes(e));
        return { ok: true };
      }),
      createCampaign: vi.fn(async (_cfg: unknown, _input: Record<string, unknown>) => ({ ok: true, data: { id: "mc_new" } })),
      setCampaignContent: vi.fn(async () => ({ ok: true })),
      getCampaignStatus: vi.fn(async (_cfg: unknown, id: string): Promise<string | null> => (id === "mc_new" ? "save" : null)),
      sendCampaign: vi.fn(async (_cfg: unknown, id: string): Promise<{ ok: boolean; reason?: string; status?: number }> => (id === "mc_new" ? { ok: true } : { ok: false, reason: "Resource Not Found", status: 404 })),
    },
  };
});
vi.mock("@/lib/mailchimp/client", async (orig) => ({ ...(await orig<typeof import("@/lib/mailchimp/client")>()), ...mc.fns }));
vi.mock("@/lib/mailchimp/config", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailchimp/config")>()),
  resolveMailchimpConfig: () => ({ ok: true, config: { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: mc.audience, source: "tenant" } }),
}));
const consent = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/consent/flags", async (orig) => ({ ...(await orig<typeof import("@/lib/consent/flags")>()), isConsentCheckEnabled: () => consent.on }));

import { enqueueBroadcast, processEmailJobs } from "./delivery";
import { suppressionDocId } from "./suppression";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { deterministicSignupId } from "@/lib/waitlist/identifiers";
import { seedNewsletter } from "@/lib/newsletter/testing/seed";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const KEY = "broadcast:bc_1";
const T = "2020-01-01T00:00:00.000Z";
const DUE = "2026-12-28T10:00:00.000Z";
const STOP = "yg-stop-ten_A";

/** Ann and Bo joined and reached the weekly step; Bo then unsubscribed from everything in YouGrow. */
function seeded(over: { due?: string; broadcast?: Record<string, unknown>; job?: Record<string, unknown> } = {}) {
  const db = new FakeFirestore();
  seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_a"] });
  const brand = db.raw("tenants", "ten_A") as Record<string, unknown>;
  db.seed("tenants", "ten_A", { ...brand, mailchimpConfig: { requiresOwnApiKey: false, audienceId: "new-list", ...("due" in over ? (over.due ? { stopsDue: over.due } : {}) : { stopsDue: DUE }) } });
  db.seed("campaigns", "cmp_a", { tenantId: "ten_A", waitlistName: "Beta list" });
  db.seed("signups", deterministicSignupId("cmp_a", "ann@example.com"), { tenantId: "ten_A", campaignId: "cmp_a", email: "ann@example.com", status: "verified_active", createdAt: T });
  db.seed("email_suppressions", suppressionDocId("ten_A", "bo@example.com"), { tenantId: "ten_A", email: "bo@example.com", normalizedEmail: "bo@example.com", reason: "unsubscribe", scope: "all", createdAt: T });
  db.seed("broadcasts", "bc_1", {
    tenantId: "ten_A",
    campaignId: null,
    newsletterId: "ws_nl",
    audienceMode: "newsletter",
    name: "Issue 1",
    subject: "This week at Acme",
    body: "Hello.",
    status: "queued",
    mailchimpCampaignId: null,
    stats: null,
    lastError: null,
    createdAt: T,
    sentAt: null,
    ...over.broadcast,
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
    ...over.job,
  });
  return db;
}
const due = (db: FakeFirestore) => (db.raw("tenants", "ten_A") as { mailchimpConfig: { stopsDue?: string } }).mailchimpConfig.stopsDue;
/** The account in use holds the draft this run made, and knows nothing of the old one. */
const statusOf = async (_cfg: unknown, id: string) => (id === "mc_new" ? "save" : null);
const LAUNCH = { campaignId: "cmp_a", newsletterId: null, audienceMode: "launch" };

beforeEach(() => {
  vi.clearAllMocks();
  mc.fns.getCampaignStatus.mockReset();
  mc.fns.getCampaignStatus.mockImplementation(statusOf);
  vi.stubEnv("EMAIL_REPLY_TO", "hello@example.com");
  consent.on = true;
  mc.audience = "new-list";
  mc.names.length = 0;
  for (const k of Object.keys(mc.members)) delete mc.members[k];
  for (const tag of ["weekly-cmp_a", "waitlist-cmp_a"]) {
    mc.make(tag);
    mc.members[tag] = ["ann@example.com", "bo@example.com"];
  }
});
afterEach(() => vi.unstubAllEnvs());

describe("the first send after a change of account", () => {
  for (const [what, broadcast] of [["the newsletter", {}], ["a launch's email", LAUNCH]] as const) {
    it(`tags everyone who asked to stop meanwhile before ${what} goes, once`, async () => {
      const db = seeded({ broadcast });
      await processEmailJobs(ctx, 25, db);
      expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: null });
      expect(mc.members[STOP]).toEqual(["bo@example.com"]);
      const sent = mc.fns.createCampaign.mock.calls[0]![1];
      expect(sent.excludeSegmentId).toBe(mc.names.indexOf(STOP) + 1);
      expect(mc.fns.changeSegmentMembers.mock.invocationCallOrder[0]!).toBeLessThan(mc.fns.sendCampaign.mock.invocationCallOrder[0]!);
      expect(due(db)).toBeUndefined();
      expect(db.raw("tenants", "ten_A")).toMatchObject({ mailchimpConfig: { audienceId: "new-list" } });
    });
  }

  it("sends nothing when Mailchimp couldn't be read, and stays due for the next try", async () => {
    mc.fns.segmentMembers.mockResolvedValueOnce({ ok: false, reason: "timeout" });
    const db = seeded();
    await processEmailJobs(ctx, 25, db);
    expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: "stop_catch_up:unreadable" });
    expect(mc.fns.sendCampaign).not.toHaveBeenCalled();
    expect(due(db)).toBe(DUE);
  });

  it("waits for the next try when the account changes again, or another stop is missed, while it runs", async () => {
    const db = seeded();
    mc.fns.changeSegmentMembers.mockImplementationOnce(async () => {
      const t = db.raw("tenants", "ten_A") as Record<string, unknown>;
      db.seed("tenants", "ten_A", { ...t, mailchimpConfig: { requiresOwnApiKey: false, stopsDue: "2026-12-28T11:00:00.000Z" } });
      return { ok: true };
    });
    await processEmailJobs(ctx, 25, db);
    expect(due(db)).toBe("2026-12-28T11:00:00.000Z");
    expect(mc.fns.sendCampaign).not.toHaveBeenCalled();
    await processEmailJobs(ctx, 25, db);
    expect(due(db)).toBeUndefined();
    expect(mc.fns.sendCampaign).toHaveBeenCalledTimes(1);
  });

  it("sends on a fresh claim when catching up used most of this one, so two workers never send it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const db = seeded();
      mc.fns.changeSegmentMembers.mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 4 * 60_000);
        return { ok: true };
      });
      await processEmailJobs(ctx, 25, db);
      expect(mc.fns.sendCampaign).not.toHaveBeenCalled();
      expect(db.raw("email_jobs", KEY)).toMatchObject({ status: "pending", attempts: 0, claimedAt: null });
      expect(due(db)).toBeUndefined();
      await processEmailJobs(ctx, 25, db);
      expect(mc.fns.sendCampaign).toHaveBeenCalledTimes(1);
      expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing extra when nothing is due", async () => {
    const db = seeded({ due: undefined });
    await processEmailJobs(ctx, 25, db);
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent" });
    expect(mc.members[STOP]).toEqual([]);
  });
});

describe("a brand's record that can't be read", () => {
  for (const [what, broadcast] of [["the newsletter", {}], ["a launch's email", LAUNCH]] as const) {
    it(`sends ${what} nowhere, never from the shared account`, async () => {
      const db = seeded({ broadcast });
      const t = db.raw("tenants", "ten_A") as Record<string, unknown>;
      db.seed("tenants", "ten_A", { ...t, mailchimpConfig: "unreadable" });
      await processEmailJobs(ctx, 25, db);
      expect(db.raw("email_jobs", KEY)).toMatchObject({ status: "pending", attempts: 1 });
      expect(mc.fns.createCampaign).not.toHaveBeenCalled();
      expect(mc.fns.sendCampaign).not.toHaveBeenCalled();
    });
  }
});

describe("a send that failed, sent again from the same account", () => {
  for (const [what, broadcast] of [["the newsletter", {}], ["a launch's email", LAUNCH]] as const) {
    const again = async (says: string | null) => {
      vi.clearAllMocks();
      mc.audience = "old-list";
      mc.fns.getCampaignStatus.mockImplementation(async (_cfg, id) => (id === "mc_old" ? says : "save"));
      const db = seeded({ broadcast: { ...broadcast, status: "failed", mailchimpCampaignId: "mc_old", mailchimpAudienceId: "old-list", subject: "Fixed subject" }, job: { status: "failed", attempts: 5, lastError: "set_content:timeout" } });
      await enqueueBroadcast(ctx, "bc_1", "ws_nl", T, db);
      await processEmailJobs(ctx, 25, db);
      return { made: mc.fns.createCampaign.mock.calls.map((c) => c[1].subject), sent: mc.fns.sendCampaign.mock.calls.map((c) => c[1]) };
    };

    it(`${what} goes with its words as they are now, while Mailchimp holds the old one as a draft`, async () => {
      expect(await again("save")).toEqual({ made: ["Fixed subject"], sent: ["mc_new"] });
    });

    it(`${what} never goes twice: the old one is kept when Mailchimp says anything else`, async () => {
      for (const says of ["sent", "sending", "schedule"]) expect(await again(says), says).toEqual({ made: [], sent: [] });
      for (const says of [null, "paused"]) expect(await again(says), String(says)).toEqual({ made: [], sent: ["mc_old"] });
    });
  }
});

describe("a send that failed in the old account", () => {
  const OLD = { mailchimpCampaignId: "mc_old", mailchimpAudienceId: "old-list" };
  const FAILED = { status: "failed", ...OLD };
  const again = async (db: FakeFirestore) => {
    await enqueueBroadcast(ctx, "bc_1", "ws_nl", T, db);
    await processEmailJobs(ctx, 25, db);
  };
  const sent = () => mc.fns.sendCampaign.mock.calls.map((c) => c[1]);

  for (const [what, broadcast] of [["the newsletter", {}], ["a launch's email", LAUNCH]] as const) {
    it(`${what}, scheduled before the change, goes from the new one on its day`, async () => {
      const db = seeded({ broadcast: { ...broadcast, ...OLD, status: "scheduled" } });
      await processEmailJobs(ctx, 25, db);
      expect(sent()).toEqual(["mc_new"]);
      expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_new", mailchimpAudienceId: "new-list" });
    });

    it(`${what} never goes to the audience it left, though the new key can reach the old draft`, async () => {
      for (const status of ["save", null, "paused"]) {
        mc.fns.sendCampaign.mockClear();
        mc.fns.getCampaignStatus.mockResolvedValueOnce(status);
        await processEmailJobs(ctx, 25, seeded({ broadcast: { ...broadcast, ...OLD } }));
        expect(sent(), String(status)).toEqual(["mc_new"]);
        mc.fns.getCampaignStatus.mockReset();
        mc.fns.getCampaignStatus.mockImplementation(statusOf);
      }
    });

    it(`${what} is never made again while Mailchimp hasn't said whether it went out, however often it is sent`, async () => {
      const db = seeded({ broadcast: { ...broadcast, ...FAILED, sendUnanswered: true }, job: { status: "failed", attempts: 3, lastError: "send:timeout" } });
      for (let press = 0; press < 3; press++) {
        await again(db);
        await processEmailJobs(ctx, 25, db);
        await processEmailJobs(ctx, 25, db);
        expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "failed", lastError: "send_unconfirmed", ...OLD });
      }
      expect(mc.fns.createCampaign).not.toHaveBeenCalled();
      expect(sent()).toEqual([]);
    });
  }

  it("isn't sent twice when the account changes between a try Mailchimp never answered and the next", async () => {
    mc.audience = "old-list";
    mc.fns.sendCampaign.mockResolvedValueOnce({ ok: false, reason: "timeout" });
    const db = seeded();
    await processEmailJobs(ctx, 25, db);
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ mailchimpCampaignId: "mc_new", mailchimpAudienceId: "old-list", sendUnanswered: true });
    mc.audience = "new-list";
    mc.fns.getCampaignStatus.mockResolvedValue(null);
    await processEmailJobs(ctx, 25, db);
    await processEmailJobs(ctx, 25, db);
    await again(db);
    expect(mc.fns.createCampaign).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(["mc_new"]);
    expect(db.raw("email_jobs", KEY)).toMatchObject({ lastError: "send_unconfirmed" });
  });

  it("is marked sent, or made again, once Mailchimp says which it was", async () => {
    mc.fns.getCampaignStatus.mockResolvedValue("sent");
    const went = seeded({ broadcast: { ...FAILED, sendUnanswered: true } });
    await processEmailJobs(ctx, 25, went);
    expect(went.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_old", sendUnanswered: false });
    expect(sent()).toEqual([]);
    mc.fns.getCampaignStatus.mockResolvedValue("save");
    const draft = seeded({ broadcast: { ...FAILED, sendUnanswered: true } });
    await processEmailJobs(ctx, 25, draft);
    expect(sent()).toEqual(["mc_new"]);
    expect(draft.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", sendUnanswered: false });
  });

  it("notes a send with no clear answer, and takes the note back only on a clear no", async () => {
    const answers: Array<[{ ok: boolean; reason: string; status?: number }, boolean]> = [
      [{ ok: false, reason: "request_error" }, true],
      [{ ok: false, reason: "Internal Server Error", status: 500 }, true],
      [{ ok: false, reason: "Bad Request", status: 400 }, false],
    ];
    for (const [answer, noted] of answers) {
      mc.fns.sendCampaign.mockResolvedValueOnce(answer);
      const db = seeded();
      await processEmailJobs(ctx, 25, db);
      expect(db.raw("broadcasts", "bc_1"), answer.reason).toMatchObject({ sendUnanswered: noted });
    }
    // A no to a later try says nothing of the earlier one that was never answered.
    mc.audience = "old-list";
    mc.fns.getCampaignStatus.mockResolvedValue(null);
    mc.fns.sendCampaign.mockResolvedValueOnce({ ok: false, reason: "Bad Request", status: 400 });
    const db = seeded({ broadcast: { ...OLD, sendUnanswered: true } });
    await processEmailJobs(ctx, 25, db);
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ sendUnanswered: true });
  });

  it("goes from the new one when a person sends it again", async () => {
    const db = seeded({ broadcast: FAILED, job: { status: "failed", attempts: 5, lastError: "send:Resource Not Found" } });
    await again(db);
    expect(mc.fns.sendCampaign.mock.calls.map((c) => c[1])).toEqual(["mc_new"]);
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_new", mailchimpAudienceId: "new-list" });
  });

  it("keeps its campaign while the account is the same", async () => {
    mc.audience = "old-list";
    mc.fns.getCampaignStatus.mockResolvedValue("sent");
    const db = seeded({ broadcast: FAILED, job: { status: "failed", attempts: 5, lastError: "send:Resource Not Found" } });
    await again(db);
    expect(mc.fns.createCampaign).not.toHaveBeenCalled();
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_old" });
  });
});
