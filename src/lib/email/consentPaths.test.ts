import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sends the delivery worker makes, with the consent check's switches off, in shadow and on
// (piece F2): the legacy journey, offboarding and invites. The send is the output under test.
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});

import { sendEmail } from "@/lib/email";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ConsentEntryChange, ConsentStopChange } from "@/lib/ontology/consent";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { processEmailJobs } from "./delivery";
import { suppressEmail } from "./suppression";
import { SHADOW_PREFIX } from "./consentGate";
import { createWaveDraft, sendInviteWave } from "@/lib/invites/waves";
import { inviteDocId } from "@/lib/invites/ids";
import { seedConnection, seedLaunch, seedSignup } from "@/lib/invites/testing/fixtures";

const send = sendEmail as unknown as ReturnType<typeof vi.fn>;
const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
const T0 = "2026-09-01T10:00:00.000Z";
const T1 = "2026-10-01T10:00:00.000Z";
const DAY = 86_400_000;

function mode(m: "off" | "shadow" | "check") {
  if (m === "off") return;
  for (const s of RECORD) vi.stubEnv(s, "true");
  vi.stubEnv(m === "check" ? "CONSENT_CHECK_ENABLED" : "CONSENT_CHECK_SHADOW_ENABLED", "true");
}

let info: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ sent: true, provider: "mandrill", id: "msg_1" });
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://app.example.com");
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  info.mockRestore();
});
const shadowLines = () => info.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.startsWith(SHADOW_PREFIX));

/** A person record for an address, and changes to it through the one writer. */
function personOf(db: FakeFirestore, tenantId: string, email: string) {
  const ctx: TenantContext = { tenantId, region: "us", source: "system" };
  const personId = personIdForAddress(tenantId, email)!;
  db.seed("contacts", personId, { tenantId, contactKey: email, email, status: "active", campaigns: [], createdAt: T0, updatedAt: T0 });
  return {
    grant: (scope: ConsentEntryChange["scope"], at = T0) =>
      recordConsent(ctx, { personId, purpose: "marketing_email", scope, state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at }, { db }),
    stop: (stop: ConsentStopChange["stop"], at = T1) =>
      recordConsent(ctx, { personId, stop, how: stop === "marketing" ? "withdrawn" : "unsubscribed", source: stop === "marketing" ? "hand" : "one_click", at, ...(stop === "marketing" ? { recordedBy: "u_admin" } : {}) }, { db }),
  };
}

// --- The legacy waitlist journey ------------------------------------------------------------------

describe("the legacy journey step", () => {
  const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
  const job = "journey:journey_camp1:email1:s1";
  const ADA = "ada@example.com";

  function world() {
    const db = new FakeFirestore();
    db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Example Beta" });
    db.seed("signups", "s1", { tenantId: "ten_A", campaignId: "camp1", status: "verified_active", verified: true, email: ADA, firstName: "Ada" });
    db.seed("journeys", "journey_camp1", {
      tenantId: "ten_A",
      campaignId: "camp1",
      status: "active",
      graph: {
        nodes: [
          { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
          { id: "email1", type: "email", position: { x: 0, y: 0 }, data: { subject: "Hello", body: "Hi" } },
        ],
        edges: [{ id: "e0", source: "trigger", target: "email1", sourceHandle: null }],
      },
      createdAt: T0,
      updatedAt: T0,
    });
    db.seed("email_jobs", job, {
      tenantId: "ten_A",
      campaignId: "camp1",
      type: "journey_step",
      status: "pending",
      dedupeKey: job,
      scheduledAt: "2020-01-01T00:00:00.000Z",
      attempts: 0,
      claimedAt: null,
      emailSentAt: null,
      payload: { journeyId: "journey_camp1", nodeId: "email1", signupId: "s1" },
      lastError: null,
      createdAt: "2020-01-01T00:00:00.000Z",
      processedAt: null,
    });
    return { db, ada: personOf(db, "ten_A", ADA) };
  }

  it("off: today's check alone, the record unread; an unsubscribe drops the step", async () => {
    const { db } = world();
    await processEmailJobs(ctx, 25, db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.getAllCalls).toEqual([]);
    const again = world();
    await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, again.db);
    await processEmailJobs(ctx, 25, again.db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(again.db.raw("email_jobs", job)).toBeUndefined();
  });

  it("shadow: sends exactly as today and counts only the disagreement, with nothing personal", async () => {
    mode("shadow");
    const { db } = world();
    await processEmailJobs(ctx, 25, db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.raw("email_jobs", job)).toMatchObject({ status: "done" });
    expect(shadowLines()).toEqual([`${SHADOW_PREFIX} {"tenant":"ten_A","path":"legacy_journey","way":"check_skips","why":"never_agreed","n":1}`]);
    expect(shadowLines().join("")).not.toContain("example.com");
    // Agreeing records: no disagreement, nothing logged.
    info.mockClear();
    const agreed = world();
    await agreed.ada.grant("idea:camp1");
    await processEmailJobs(ctx, 25, agreed.db);
    expect(send).toHaveBeenCalledTimes(2);
    expect(shadowLines()).toEqual([]);
  });

  it("check: a confirmed sign-up the record says nothing about is written again from the sign-up, or waits; never ended", async () => {
    mode("check");
    const never = world();
    await processEmailJobs(ctx, 25, never.db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(never.db.dump("ontology_events").filter((e) => e.kind === "consent.recorded")).toHaveLength(1);
    // No person record to write it on yet: the step waits, its dedupe key kept, and goes once the record has it.
    const waiting = world();
    waiting.db.cols.get("contacts")?.clear();
    await processEmailJobs(ctx, 25, waiting.db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(waiting.db.raw("email_jobs", job)).toMatchObject({ status: "pending", attempts: 0 });
    expect(waiting.db.raw("email_jobs", job)?.endedReason).toBeUndefined();
  });

  it("check: the wait is 7 days from the first hold, kept on the job once, then the step ends with why", async () => {
    mode("check");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.parse(T1);
      vi.setSystemTime(start);
      const waiting = world();
      waiting.db.cols.get("contacts")?.clear();
      await processEmailJobs(ctx, 25, waiting.db);
      expect(waiting.db.raw("email_jobs", job)).toMatchObject({ status: "pending", consentHeldSince: T1 });
      // Later holds keep the first hold's time.
      for (const day of [1, 6]) {
        vi.setSystemTime(start + day * DAY);
        await processEmailJobs(ctx, 25, waiting.db);
        expect(waiting.db.raw("email_jobs", job)).toMatchObject({ status: "pending", attempts: 0, consentHeldSince: T1 });
      }
      // Day 7: ended the normal way for a consent skip, with the record's reason.
      vi.setSystemTime(start + 7 * DAY);
      await processEmailJobs(ctx, 25, waiting.db);
      expect(waiting.db.raw("email_jobs", job)).toMatchObject({ status: "done", endedReason: "consent", consentSkip: "never_agreed", consentHeldSince: T1 });
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("check: the record decides, and a skip is kept with why instead of deleting the job", async () => {
    mode("check");
    const agreed = world();
    await agreed.ada.grant("idea:camp1");
    await processEmailJobs(ctx, 25, agreed.db);
    expect(send).toHaveBeenCalledTimes(1);

    const unsubscribed = world();
    await unsubscribed.ada.grant("idea:camp1");
    await unsubscribed.ada.stop("brand");
    await processEmailJobs(ctx, 25, unsubscribed.db);
    expect(unsubscribed.db.raw("email_jobs", job)).toMatchObject({ endedReason: "consent", consentSkip: "unsubscribed" });

    const withdrawn = world();
    await withdrawn.ada.grant("idea:camp1");
    await withdrawn.ada.stop("marketing");
    await processEmailJobs(ctx, 25, withdrawn.db);
    expect(withdrawn.db.raw("email_jobs", job)).toMatchObject({ endedReason: "consent", consentSkip: "withdrew" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

// --- Offboarding (transactional) ------------------------------------------------------------------

describe("the offboarding email", () => {
  const ctx: TenantContext = { tenantId: "ten_L", region: "us", source: "system" };
  const MAYA = "maya@example.com";

  function world() {
    const db = new FakeFirestore();
    db.seed("campaigns", "camp1", { tenantId: "ten_L", waitlistName: "Example Beta", offboardingEmail: { enabled: true } });
    db.seed("signups", "s1", { tenantId: "ten_L", campaignId: "camp1", status: "offboarded", verified: true, email: MAYA, firstName: "Maya" });
    db.seed("email_jobs", "offboard:s1", {
      tenantId: "ten_L",
      campaignId: "camp1",
      type: "lifecycle",
      status: "pending",
      dedupeKey: "offboard:s1",
      scheduledAt: "2020-01-01T00:00:00.000Z",
      attempts: 0,
      claimedAt: null,
      emailSentAt: null,
      payload: { signupId: "s1" },
      lastError: null,
      createdAt: "2020-01-01T00:00:00.000Z",
      processedAt: null,
    });
    return { db, maya: personOf(db, "ten_L", MAYA) };
  }

  it("off: goes to someone who unsubscribed, as today with the style switch off", async () => {
    const { db } = world();
    await suppressEmail(ctx, { email: MAYA, reason: "unsubscribe", source: "footer" }, db);
    await processEmailJobs(ctx, 25, db);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("check: keeps today's unsubscribe check, which the style switch turns on, as it is", async () => {
    mode("check");
    const off = world();
    await suppressEmail(ctx, { email: MAYA, reason: "unsubscribe", source: "footer" }, off.db);
    await processEmailJobs(ctx, 25, off.db);
    expect(send).toHaveBeenCalledTimes(1);
    vi.stubEnv("EMAIL_STYLE_ENABLED", "true");
    vi.stubEnv("EMAIL_STYLE_TRANSACTIONAL_ENABLED", "true");
    const on = world();
    await suppressEmail(ctx, { email: MAYA, reason: "unsubscribe", source: "footer" }, on.db);
    await processEmailJobs(ctx, 25, on.db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(on.db.raw("email_jobs", "offboard:s1")).toMatchObject({ status: "done", consentSkip: "unsubscribed" });
  });

  it("check: a bounced or complaining address gets none, with the style switch off too, and the job keeps why", async () => {
    mode("check");
    for (const [reason, why] of [
      ["hard_bounce", "bounced"],
      ["spam", "spam"],
    ] as const) {
      const { db } = world();
      await suppressEmail(ctx, { email: MAYA, reason, source: "mandrill-hard_bounce" }, db);
      await processEmailJobs(ctx, 25, db);
      expect(db.raw("email_jobs", "offboard:s1")).toMatchObject({ status: "done", consentSkip: why });
    }
    expect(send).not.toHaveBeenCalled();
  });
});

// --- Invites --------------------------------------------------------------------------------------

describe("an invite", () => {
  const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system", userId: "u_admin", role: "admin" };

  async function queued() {
    vi.stubEnv("INVITES_ENABLED", "true");
    const db = new FakeFirestore();
    seedLaunch(db);
    seedConnection(db);
    seedSignup(db, "s1", { amountReferred: 2 });
    const draft = await createWaveDraft(ctx, "beta", { size: 1 }, { authoredBy: "human", made: { unstamped: "person_wrote" } }, db);
    if (!draft.ok) throw new Error("draft failed");
    await sendInviteWave(ctx, draft.value.id, {}, { db, kick: async () => undefined });
    return { db, inviteId: inviteDocId("beta", "s1"), s1: personOf(db, "ten_A", "s1@example.test") };
  }

  it("shadow: still sent, the disagreement counted", async () => {
    mode("shadow");
    const { db } = await queued();
    await processEmailJobs(ctx, 25, db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(shadowLines()).toEqual([`${SHADOW_PREFIX} {"tenant":"ten_A","path":"invite","way":"check_skips","why":"never_agreed","n":1}`]);
  });

  it("check: skipped with the record's reason, and sent once they agreed", async () => {
    mode("check");
    const stopped = await queued();
    await stopped.s1.grant("idea:beta");
    await stopped.s1.stop("brand");
    await processEmailJobs(ctx, 25, stopped.db);
    expect(send).not.toHaveBeenCalled();
    expect(stopped.db.raw("invites", stopped.inviteId)).toMatchObject({ status: "skipped", skipReason: "consent: unsubscribed", invited: false });
    expect(stopped.db.raw("signups", "s1")).toMatchObject({ status: "verified_active" });

    const agreed = await queued();
    await agreed.s1.grant("idea:beta");
    await processEmailJobs(ctx, 25, agreed.db);
    expect(send).toHaveBeenCalledTimes(1);
    expect(agreed.db.raw("invites", agreed.inviteId)).toMatchObject({ status: "invited" });
  });

  it("check: a confirmed sign-up the record says nothing about waits 7 days from the first hold, then is skipped with why", async () => {
    mode("check");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.parse(T1);
      vi.setSystemTime(start);
      const w = await queued();
      w.db.cols.get("contacts")?.clear();
      const jobOf = () => w.db.dump("email_jobs").find((j) => j.type === "invite")!;
      await processEmailJobs(ctx, 25, w.db);
      expect(jobOf()).toMatchObject({ status: "pending", consentHeldSince: T1 });
      vi.setSystemTime(start + 6 * DAY);
      await processEmailJobs(ctx, 25, w.db);
      expect(jobOf()).toMatchObject({ status: "pending", consentHeldSince: T1 });
      expect(w.db.raw("invites", w.inviteId)).toMatchObject({ status: "queued" });
      vi.setSystemTime(start + 7 * DAY);
      await processEmailJobs(ctx, 25, w.db);
      expect(send).not.toHaveBeenCalled();
      expect(w.db.raw("invites", w.inviteId)).toMatchObject({ status: "skipped", skipReason: "consent: never_agreed", invited: false });
      expect(w.db.raw("signups", "s1")).toMatchObject({ status: "verified_active" });
    } finally {
      vi.useRealTimers();
    }
  });
});
