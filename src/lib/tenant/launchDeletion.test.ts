import { describe, it, expect, vi } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { FakeBuiltPageStore } from "./testing/fakeBuiltPageStore";
import { deleteLaunch } from "./launchDeletion";
import { TenantIsolationError } from "./errors";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import type { AuditObjectSink } from "./auditSink";
import type { TenantContext, FirestoreLike, CollectionLike } from "./types";
import { appendEvents } from "./ontologyEvents";
import { proposeAgentAction, transitionAgentAction } from "./agentActions";
import { fieldChangedEvent } from "@/lib/ontology/eventBuilders";
import { systemFieldId } from "@/lib/ontology/events";
import { agentDedupeKey } from "@/lib/types/agentAction";

const ctxAdmin: TenantContext = {
  tenantId: "ten_A",
  region: "us",
  userId: "user_1",
  role: "admin",
  email: "admin@brand.com",
  source: "idtoken",
};

/** Captures every WORM write so tests can assert what would be persisted. */
class FakeAuditSink implements AuditObjectSink {
  readonly puts: { path: string; body: string }[] = [];
  async put(path: string, body: string): Promise<void> {
    this.puts.push({ path, body });
  }
}

function seedLaunch(db: FakeFirestore, tenantId: string, campaignId: string) {
  db.seed("campaigns", campaignId, { tenantId, waitlistName: "Camp One" });
  db.seed("signups", `${campaignId}-su1`, {
    tenantId,
    campaignId,
    email: "member@example.com",
    createdAt: "2026-06-15T16:00:00Z",
  });
  db.seed("signups", `${campaignId}-su2`, {
    tenantId,
    campaignId,
    email: "member2@example.com",
    createdAt: "2026-06-15T16:01:00Z",
  });
  db.seed("broadcasts", `${campaignId}-b1`, { tenantId, campaignId });
  db.seed("journeys", `${campaignId}-j1`, { tenantId, campaignId });
  db.seed("email_jobs", `${campaignId}-e1`, { tenantId, campaignId });
}

describe("deleteLaunch", () => {
  it("removes the launch's site key and its routing, and counts it", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("launch_site_keys", "camp1", { tenantId: "ten_A", campaignId: "camp1", keyId: "ygl_one", status: "active" });
    db.seed("launch_keys", "ygl_one", { keyId: "ygl_one", tenantId: "ten_A", region: "us", campaignId: "camp1" });
    db.seed("launch_site_keys", "camp2", { tenantId: "ten_A", campaignId: "camp2", keyId: "ygl_two", status: "active" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ siteKeys: 1 });
    expect(db.raw("launch_site_keys", "camp1")).toBeUndefined();
    expect(db.raw("launch_keys", "ygl_one")).toBeUndefined();
    expect(db.raw("launch_site_keys", "camp2")).toBeDefined();
  });

  it("removes the launch's page key and its routing, and counts it", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("launch_page_keys", "camp1", { tenantId: "ten_A", campaignId: "camp1", keyId: "ygp_one", createdAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z" });
    db.seed("page_keys", "ygp_one", { keyId: "ygp_one", tenantId: "ten_A", region: "us", campaignId: "camp1" });
    db.seed("launch_page_keys", "camp2", { tenantId: "ten_A", campaignId: "camp2", keyId: "ygp_two", createdAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ pageKeys: 1 });
    expect(db.raw("launch_page_keys", "camp1")).toBeUndefined();
    expect(db.raw("page_keys", "ygp_one")).toBeUndefined();
    expect(db.raw("launch_page_keys", "camp2")).toBeDefined();
  });

  it("removes the pages that carried the launch's waitlist, and counts them", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    const page = { tenantId: "ten_A", url: "https://shop.example/", pageKey: "0123456789abcdef", found: "seen", connected: false, createdAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z" };
    db.seed("launch_pages", "lp:camp1:0123456789abcdef", { ...page, campaignId: "camp1" });
    db.seed("launch_pages", "lp:camp2:0123456789abcdef", { ...page, campaignId: "camp2" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ launchPages: 1 });
    expect(db.raw("launch_pages", "lp:camp1:0123456789abcdef")).toBeUndefined();
    expect(db.raw("launch_pages", "lp:camp2:0123456789abcdef")).toBeDefined();
  });

  it("removes the idea's page built in an editor, its files first, and leaves other ideas' alone", async () => {
    const db = new FakeFirestore();
    const builtPages = new FakeBuiltPageStore();
    const draft = "bp_aaaaaaaaaaaaaaaaaaaa";
    for (const [tenantId, campaignId] of [["ten_A", "camp1"], ["ten_A", "camp2"], ["ten_B", "camp1"]] as const) {
      await builtPages.put({ region: "us", tenantId, campaignId }, draft, new Uint8Array([1]));
    }
    seedLaunch(db, "ten_A", "camp1");
    db.seed("built_pages", "camp1", { tenantId: "ten_A", campaignId: "camp1", draft: { id: draft } });
    db.seed("built_pages", "camp2", { tenantId: "ten_A", campaignId: "camp2", draft: { id: draft } });

    // Storage that can't be reached stops the deletion with the record still there, so a retry finds the files.
    builtPages.failIn.add("us");
    await expect(deleteLaunch(ctxAdmin, "camp1", { builtPages }, db, new FakeAuditSink())).rejects.toThrow(/is down/);
    expect(db.raw("built_pages", "camp1")).toBeDefined();
    expect(db.raw("campaigns", "camp1")).toBeDefined();

    // Nor when this copy no longer says where drafts are kept: its files would be left behind.
    builtPages.failIn.clear();
    const ready = vi.spyOn(builtPages, "ready").mockReturnValue(false);
    await expect(deleteLaunch(ctxAdmin, "camp1", { builtPages }, db, new FakeAuditSink())).rejects.toThrow("built_page_storage_not_set");
    expect(db.raw("built_pages", "camp1")).toBeDefined();
    ready.mockRestore();
    const result = await deleteLaunch(ctxAdmin, "camp1", { builtPages }, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ builtPages: 1 });
    expect(db.raw("built_pages", "camp1")).toBeUndefined();
    expect(db.raw("built_pages", "camp2")).toBeDefined();
    expect([...builtPages.zips.keys()].sort()).toEqual([`us/p/ten_A/camp2/${draft}.zip`, `us/p/ten_B/camp1/${draft}.zip`]);
  });

  it("removes the idea's page made from blocks and its versions, and counts them", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("site_pages", "camp1", { tenantId: "ten_A", campaignId: "camp1", liveVersion: 2 });
    db.seed("site_page_versions", "camp1_v1", { tenantId: "ten_A", campaignId: "camp1", number: 1 });
    db.seed("site_page_versions", "camp1_v2", { tenantId: "ten_A", campaignId: "camp1", number: 2 });
    db.seed("site_pages", "camp2", { tenantId: "ten_A", campaignId: "camp2", liveVersion: 1 });
    db.seed("site_page_versions", "camp2_v1", { tenantId: "ten_A", campaignId: "camp2", number: 1 });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ sitePages: 1, sitePageVersions: 2 });
    expect(db.raw("site_pages", "camp1")).toBeUndefined();
    expect(db.raw("site_page_versions", "camp1_v2")).toBeUndefined();
    expect(db.raw("site_pages", "camp2")).toBeDefined();
    expect(db.raw("site_page_versions", "camp2_v1")).toBeDefined();
  });

  it("also erases what visitors reported about its page, and only its own", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("page_reports", "prp_1", { tenantId: "ten_A", region: "us", campaignId: "camp1", reason: "spam", state: "open", createdAt: "2026-12-14T00:00:00Z" });
    db.seed("page_reports", "prp_2", { tenantId: "ten_A", region: "us", campaignId: "camp1", reason: "scam", state: "restored", createdAt: "2026-12-14T01:00:00Z" });
    db.seed("page_reports", "prp_keep", { tenantId: "ten_A", region: "us", campaignId: "camp2", reason: "spam", state: "open", createdAt: "2026-12-14T00:00:00Z" });
    db.seed("page_reports", "prp_other", { tenantId: "ten_B", region: "us", campaignId: "camp1", reason: "spam", state: "open", createdAt: "2026-12-14T00:00:00Z" });
    db.seed("page_takedowns", "ten_B~camp1", { tenantId: "ten_B", campaignId: "camp1", reason: "scam", reportId: "prp_2", takenDownAt: "2026-12-14T02:00:00Z", takenDownBy: "u1" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ pageReports: 2 });
    expect(db.raw("page_reports", "prp_1")).toBeUndefined();
    expect(db.raw("page_reports", "prp_2")).toBeUndefined();
    expect(db.raw("page_reports", "prp_keep")).toBeDefined();
    expect(db.raw("page_reports", "prp_other")).toBeDefined();
    expect(db.raw("page_takedowns", "ten_B~camp1")).toBeDefined();
  });

  it("leaves a page down, with a report to restore it from, when the deletion fails half way", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("page_reports", "prp_1", { tenantId: "ten_A", region: "us", campaignId: "camp1", reason: "scam", state: "taken_down", createdAt: "2026-12-14T01:00:00Z" });
    db.seed("page_takedowns", "ten_A~camp1", { tenantId: "ten_A", campaignId: "camp1", reason: "scam", reportId: "prp_1", takenDownAt: "2026-12-14T02:00:00Z", takenDownBy: "u1" });
    // Even at the last step before the idea is gone.
    await expect(deleteLaunch(ctxAdmin, "camp1", {}, dbThatFailsDeletingFrom(db, "campaigns"), new FakeAuditSink())).rejects.toThrow(/forced delete failure/);
    expect([db.raw("campaigns", "camp1"), db.raw("page_takedowns", "ten_A~camp1"), db.raw("page_reports", "prp_1")]).toEqual([expect.anything(), expect.anything(), expect.anything()]);
  });

  it("leaves a take down standing once the idea is gone, with the one report it came down for", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    for (const [id, state] of [["prp_1", "dismissed"], ["prp_2", "taken_down"], ["prp_3", "taken_down"]]) {
      db.seed("page_reports", id!, { tenantId: "ten_A", region: "us", campaignId: "camp1", reason: "scam", state, createdAt: "2026-12-14T00:00:00Z" });
    }
    db.seed("page_takedowns", "ten_A~camp1", { tenantId: "ten_A", campaignId: "camp1", reason: "scam", reportId: "prp_2", takenDownAt: "2026-12-14T02:00:00Z", takenDownBy: "u1" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ campaigns: 1, pageReports: 2 });
    expect(db.raw("page_takedowns", "ten_A~camp1")).toMatchObject({ reportId: "prp_2" });
    expect(db.raw("page_reports", "prp_2")).toMatchObject({ state: "taken_down" });
    expect(db.raw("page_reports", "prp_1")).toBeUndefined();
    expect(db.raw("page_reports", "prp_3")).toBeUndefined();
  });

  it("also purges the launch's invites and invite waves, and counts them", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("invites", "inv_1", { tenantId: "ten_A", campaignId: "camp1", signupId: "camp1-su1" });
    db.seed("invite_waves", "wav_1", { tenantId: "ten_A", campaignId: "camp1" });
    db.seed("invites", "inv_keep", { tenantId: "ten_A", campaignId: "camp2", signupId: "x" });
    const result = await deleteLaunch(ctxAdmin, "camp1", { reason: "cleanup" }, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ invites: 1, inviteWaves: 1 });
    expect(db.raw("invites", "inv_1")).toBeUndefined();
    expect(db.raw("invite_waves", "wav_1")).toBeUndefined();
    expect(db.raw("invites", "inv_keep")).toBeDefined();
  });

  it("also purges the launch's waitlist journey on the lifecycle engine, its versions, counters and enrolments", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    const jid = waitlistJourneyId("camp1");
    db.seed("lifecycle_journeys", jid, { tenantId: "ten_A", audience: { kind: "waitlist", campaignId: "camp1" } });
    db.seed("lifecycle_versions", `${jid}_v1`, { tenantId: "ten_A", journeyId: jid });
    db.seed("lifecycle_counters", `${jid}_20260921`, { tenantId: "ten_A", journeyId: jid });
    db.seed("waitlist_enrolments", "enr_1", { tenantId: "ten_A", campaignId: "camp1", journeyId: jid, signupId: "camp1-su1" });
    db.seed("waitlist_enrolments", "enr_keep", { tenantId: "ten_A", campaignId: "camp2", journeyId: "other", signupId: "x" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ waitlistJourneys: 1, waitlistEnrolments: 1 });
    expect(db.raw("lifecycle_journeys", jid)).toBeUndefined();
    expect(db.raw("lifecycle_versions", `${jid}_v1`)).toBeUndefined();
    expect(db.raw("lifecycle_counters", `${jid}_20260921`)).toBeUndefined();
    expect(db.raw("waitlist_enrolments", "enr_1")).toBeUndefined();
    expect(db.raw("waitlist_enrolments", "enr_keep")).toBeDefined();
  });

  it("also purges the AI drafts of the launch's emails, on either engine, whatever any switch says, and counts them (Work task 56)", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    db.seed("ai_drafts", "ad_launch_camp1-j1", { tenantId: "ten_A", campaignId: "camp1", kind: "canvas.journey" });
    db.seed("ai_drafts", `ad_lj_${waitlistJourneyId("camp1")}`, { tenantId: "ten_A", campaignId: "camp1", kind: "canvas.journey" });
    db.seed("ai_drafts", "ad_launch_camp2-j1", { tenantId: "ten_A", campaignId: "camp2", kind: "canvas.journey" });
    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ aiDrafts: 2 });
    expect(db.raw("ai_drafts", "ad_launch_camp1-j1")).toBeUndefined();
    expect(db.raw("ai_drafts", "ad_launch_camp2-j1")).toBeDefined();
  });

  it("purges all of the launch's collections and leaves an audit trail", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    // Bystanders that MUST survive: another campaign, and another tenant.
    db.seed("signups", "other-su", {
      tenantId: "ten_A",
      campaignId: "camp2",
      email: "keep@example.com",
      createdAt: "2026-06-15T16:00:00Z",
    });
    db.seed("signups", "tenantB-su", {
      tenantId: "ten_B",
      campaignId: "camp1",
      email: "b@example.com",
      createdAt: "2026-06-15T16:00:00Z",
    });

    const sink = new FakeAuditSink();
    const result = await deleteLaunch(ctxAdmin, "camp1", { reason: "cleanup" }, db, sink);

    expect(result.deleted).toEqual({
      campaigns: 1,
      signups: 2,
      broadcasts: 1,
      journeys: 1,
      emailJobs: 1,
    });
    expect(result.auditComplete).toBe(true); // WORM outcome record persisted

    // Two immutable WORM objects: an "initiated" intent record (written before
    // the purge, zero counts) then the "completed" outcome (final counts).
    expect(sink.puts).toHaveLength(2);
    expect(sink.puts[0]!.path).toMatch(
      /^audit\/launch-delete\/ten_A_camp1_.+_initiated\.json$/,
    );
    expect(sink.puts[1]!.path).toMatch(
      /^audit\/launch-delete\/ten_A_camp1_.+_completed\.json$/,
    );
    const initiated = JSON.parse(sink.puts[0]!.body);
    const completed = JSON.parse(sink.puts[1]!.body);
    expect(initiated.status).toBe("initiated");
    expect(initiated.deleted).toEqual({
      campaigns: 0, signups: 0, broadcasts: 0, journeys: 0, emailJobs: 0,
    });
    expect(completed.status).toBe("completed");
    expect(completed.deleted).toEqual({
      campaigns: 1, signups: 2, broadcasts: 1, journeys: 1, emailJobs: 1,
    });
    // The WORM body is PII-free too — operator identity yes, member PII never.
    for (const { body } of sink.puts) {
      expect(body).toContain("admin@brand.com");
      expect(body).not.toContain("member@example.com");
      expect(body).not.toContain("member2@example.com");
    }

    // Everything for camp1 in ten_A is gone.
    expect(db.raw("campaigns", "camp1")).toBeUndefined();
    expect(db.raw("signups", "camp1-su1")).toBeUndefined();
    expect(db.raw("signups", "camp1-su2")).toBeUndefined();
    expect(db.raw("broadcasts", "camp1-b1")).toBeUndefined();
    expect(db.raw("journeys", "camp1-j1")).toBeUndefined();
    expect(db.raw("email_jobs", "camp1-e1")).toBeUndefined();

    // Bystanders untouched.
    expect(db.raw("signups", "other-su")).toBeDefined();
    expect(db.raw("signups", "tenantB-su")).toBeDefined();

    // Exactly one immutable audit row, recording who/when/what/how-many.
    const audit = db.dump("audit_events");
    expect(audit).toHaveLength(1);
    const row = audit[0]!;
    expect(row).toMatchObject({
      action: "launch.delete",
      status: "completed",
      actorUid: "user_1",
      actorEmail: "admin@brand.com",
      actorRole: "admin",
      tenantId: "ten_A",
      region: "us",
      campaignId: "camp1",
      campaignName: "Camp One",
      reason: "cleanup",
      deleted: { campaigns: 1, signups: 2, broadcasts: 1, journeys: 1, emailJobs: 1 },
    });
    expect(typeof row.createdAt).toBe("string");

    // SOC 2 / GDPR: the audit row records counts + the OPERATOR's identity, but
    // never the erased waitlist-member PII.
    const serialized = JSON.stringify(row);
    expect(serialized).toContain("admin@brand.com");
    expect(serialized).not.toContain("member@example.com");
    expect(serialized).not.toContain("member2@example.com");
  });

  it("refuses to delete a launch in another tenant and writes no audit row", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_B", "camp_b");

    await expect(deleteLaunch(ctxAdmin, "camp_b", {}, db)).rejects.toBeInstanceOf(
      TenantIsolationError,
    );

    // Foreign launch fully intact; nothing logged for a non-event.
    expect(db.raw("campaigns", "camp_b")).toBeDefined();
    expect(db.raw("signups", "camp_b-su1")).toBeDefined();
    expect(db.dump("audit_events")).toHaveLength(0);
  });

  it("ABORTS the purge if the immutable intent record can't be written", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    // WORM store is down → the "initiated" write throws before any delete.
    const downSink: AuditObjectSink = {
      put: async () => {
        throw new Error("worm store unavailable");
      },
    };

    await expect(
      deleteLaunch(ctxAdmin, "camp1", {}, db, downSink),
    ).rejects.toThrow(/worm store unavailable/);

    // No data was purged without a durable trail, and no outcome was recorded.
    expect(db.raw("campaigns", "camp1")).toBeDefined();
    expect(db.raw("signups", "camp1-su1")).toBeDefined();
    expect(db.raw("broadcasts", "camp1-b1")).toBeDefined();
    expect(db.dump("audit_events")).toHaveLength(0);
  });

  it("does NOT fail the deletion if only the OUTCOME WORM write fails (data already purged)", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_A", "camp1");
    // Intent record succeeds; every outcome write attempt fails. The purge has
    // happened by then, so the call must still resolve (the failure is logged, not
    // thrown) and the Firestore index copy is still written.
    let call = 0;
    const flakySink: AuditObjectSink = {
      put: async () => {
        call += 1;
        if (call === 1) return; // "initiated" succeeds
        throw new Error("worm outcome write failed");
      },
    };

    const result = await deleteLaunch(ctxAdmin, "camp1", {}, db, flakySink);

    expect(result.deleted.campaigns).toBe(1);
    // The purge completed but the authoritative WORM outcome record did not —
    // the caller is told (not a silent 200) so it can reconcile.
    expect(result.auditComplete).toBe(false);
    expect(db.raw("campaigns", "camp1")).toBeUndefined(); // purge completed
    // Firestore index still carries the completed outcome row.
    const audit = db.dump("audit_events");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ status: "completed" });
  });

  it("records a 'failed' audit row (with partial counts) and rethrows when a purge step fails", async () => {
    const real = new FakeFirestore();
    seedLaunch(real, "ten_A", "camp1");
    // Wrap so deleting the CAMPAIGN doc (the last step) throws — children already
    // purged, so the failed row should carry their counts and campaigns: 0.
    const db = dbThatFailsDeletingFrom(real, "campaigns");

    await expect(deleteLaunch(ctxAdmin, "camp1", { reason: "oops" }, db)).rejects.toThrow(
      /forced delete failure/,
    );

    // Children were purged before the failure...
    expect(real.raw("signups", "camp1-su1")).toBeUndefined();
    expect(real.raw("broadcasts", "camp1-b1")).toBeUndefined();
    // ...but the campaign doc survives (delete threw), so the launch is still visible.
    expect(real.raw("campaigns", "camp1")).toBeDefined();

    const audit = real.dump("audit_events");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "launch.delete",
      status: "failed",
      campaignId: "camp1",
      reason: "oops",
      deleted: { campaigns: 0, signups: 2, broadcasts: 1, journeys: 1, emailJobs: 1 },
      errorCode: "PERMISSION_DENIED", // structured code captured for forensic triage
    });
    expect(String(audit[0]!.error)).toMatch(/forced delete failure/);
  });
});

/**
 * A FirestoreLike that delegates to `real` but makes `delete()` on the target
 * collection throw — to exercise deleteLaunch's failure/audit path without a real
 * database. Reads + writes to every other collection (incl. `audit_events`) pass
 * straight through to the underlying fake.
 */
function dbThatFailsDeletingFrom(
  real: FakeFirestore,
  target: string,
): FirestoreLike {
  return {
    runTransaction: (fn) => real.runTransaction(fn),
    collection(name: string): CollectionLike {
      const col = real.collection(name);
      if (name !== target) return col;
      return {
        where: (...a) => col.where(...a),
        orderBy: (...a) => col.orderBy(...a),
        limit: (n) => col.limit(n),
        startAfter: (...a) => col.startAfter(...a),
        get: () => col.get(),
        count: () => col.count(),
        doc: (id?: string) => {
          const ref = col.doc(id);
          return {
            id: ref.id,
            get: () => ref.get(),
            create: (d) => ref.create(d),
            set: (d) => ref.set(d),
            update: (d) => ref.update(d),
            delete: async () => {
              // Carry a structured code, like a real Firestore gRPC error, so the
              // audit row's errorCode capture is exercised.
              throw Object.assign(new Error(`forced delete failure in ${target}`), {
                code: "PERMISSION_DENIED",
              });
            },
          };
        },
      };
    },
  };
}

describe("deleteLaunch and the event history", () => {
  const demo: TenantContext = { ...ctxAdmin, tenantId: "ten_demo" };
  const MEMBER = { type: "member" as const, id: "user_1" };
  const AT = "2026-11-20T10:00:00.000Z";

  async function ideaHistory(db: FakeFirestore, campaignId: string) {
    const status = (n: string) =>
      fieldChangedEvent({ subject: { type: "idea", id: campaignId }, personId: null, fieldId: systemFieldId("idea", "status"), object: "idea", before: "draft", after: "live", source: "editor", actor: MEMBER, at: AT, nonce: () => `${campaignId}_${n}` });
    await appendEvents(demo, [status("1"), status("2")], { db });
    const { action } = await proposeAgentAction(
      demo,
      {
        dedupeKey: agentDedupeKey("idea.suggest", campaignId),
        agent: "autopilot",
        action: "idea.suggest",
        target: { type: "idea", id: campaignId },
        personId: null,
        proposal: null,
        basis: null,
        signals: [],
        review: null,
        requestedBy: MEMBER,
        expiresAt: "2026-12-20T10:00:00.000Z",
        at: AT,
      },
      { db },
    );
    await transitionAgentAction(demo, action.id, { to: "approved", by: MEMBER, at: "2026-11-21T10:00:00.000Z" }, { db });
    return action.id;
  }

  it("removes the idea's events and the actions about it with their rows, counts them, and keeps another launch's", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_demo", "camp1");
    seedLaunch(db, "ten_demo", "camp2");
    const mine = await ideaHistory(db, "camp1");
    const kept = await ideaHistory(db, "camp2");
    const result = await deleteLaunch(demo, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted).toMatchObject({ events: 4, agentActions: 1 });
    expect(db.raw("agent_actions", mine)).toBeUndefined();
    expect(db.dump("ontology_events").filter((r) => r.subjectKey === "idea:camp1" || r.agentActionId === mine)).toEqual([]);
    expect(db.raw("agent_actions", kept)).toBeDefined();
    expect(db.dump("ontology_events").filter((r) => r.subjectKey === "idea:camp2" || r.agentActionId === kept)).toHaveLength(4);
  });

  it("records no history counts when there was none", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, "ten_demo", "camp1");
    const result = await deleteLaunch(demo, "camp1", {}, db, new FakeAuditSink());
    expect(result.deleted.events).toBeUndefined();
    expect(result.deleted.agentActions).toBeUndefined();
  });
});
