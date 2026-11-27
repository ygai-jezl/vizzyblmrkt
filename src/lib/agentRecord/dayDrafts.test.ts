import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { shapeRecordingFirestore } from "@/lib/tenant/testing/queryShape";
import type { TenantContext } from "@/lib/tenant/types";
import { REVIEW_IDS } from "@/lib/review/ids";
import type { AgentAction } from "@/lib/types/agentAction";
import { DAY_PAGE, draftsMadeBetween, LATER_READS } from "./dayDrafts";
import { actAsSystem, closeAsSystem, closeDraft, openRecordsFor, recordDraft, styleKeyPart, type RecordDraftInput } from "./record";

// Made-up brand and people: Fernhill Plants, Nina an admin, Sam a member.
const admin: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "uid_nina", role: "admin" };
const sam: TenantContext = { ...admin, userId: "uid_sam", role: "member" };
const other: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "uid_bo", role: "admin" };
const NINA = { type: "member" as const, id: "uid_nina" };
const TUE = { from: "2026-11-24T00:00:00.000Z", to: "2026-11-25T00:00:00.000Z" };
const at = (iso: string) => Date.parse(iso);
const NOW = at("2026-11-27T12:00:00.000Z");

const journey = (ref: string, label: string, fp = "aaaaaaaaaaaaaaaa"): RecordDraftInput => ({
  action: "lifecycle_journey.draft",
  draft: { kind: "lifecycle_journey", ref },
  href: `/admin/lifecycle/${ref}`,
  label,
  fingerprint: fp,
});
const research = (ref: string, keys: string[]): RecordDraftInput => ({
  action: "brand_map.research",
  draft: { kind: "brand_map", ref },
  href: "/admin/brand-kit/map",
  keys,
});

let db: FakeFirestore;
beforeEach(() => {
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

const tuesday = (who: TenantContext = admin, nowMs = NOW, on = db) => draftsMadeBetween(who, { ...TUE, admin: who.role === "admin" }, { db: on, nowMs });
/** A draft's open record. */
const openOf = async (kind: string, ref: string, on = db): Promise<AgentAction> => (await openRecordsFor(admin, { kind: kind as never, ref }, on))[0]!;

describe("one day of the agent record", () => {
  it("keeps the newest record per draft that day, leaves the days around it out, and names Review's row while it waits", async () => {
    await recordDraft(admin, journey("lcj_mon", "Monday's journey"), { db, nowMs: at("2026-11-23T23:59:00.000Z") });
    await recordDraft(sam, journey("lcj_1", "Spring"), { db, nowMs: at("2026-11-24T09:00:00.000Z") });
    // Saved again the same day: one row, the newest.
    await recordDraft(sam, journey("lcj_1", "Spring repotting", "bbbbbbbbbbbbbbbb"), { db, nowMs: at("2026-11-24T10:42:00.000Z") });
    await recordDraft(admin, journey("lcj_wed", "Wednesday's journey"), { db, nowMs: at("2026-11-25T00:00:00.000Z") });
    await recordDraft(other, journey("lcj_theirs", "Not ours"), { db, nowMs: at("2026-11-24T12:00:00.000Z") });

    const r = await tuesday();
    expect(r.atLeast).toBe(false);
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0]).toMatchObject({
      key: "lifecycle_journey",
      agent: "vizzy",
      draft: { kind: "lifecycle_journey", ref: "lcj_1" },
      label: "Spring repotting",
      made: "2026-11-24T10:42:00.000Z",
      requestedBy: { type: "member", id: "uid_sam" },
      outcome: "waiting",
      decidedBy: null,
      href: "/admin/lifecycle/lcj_1",
      reviewId: REVIEW_IDS.lifecycleJourney("lcj_1"),
      later: null,
    });
  });

  it("says what became of each: the line's own word, after edits, a person's dismissal with no label, gone and nobody decided", async () => {
    await recordDraft(sam, journey("lcj_pub", "Spring repotting"), { db, nowMs: at("2026-11-24T10:42:00.000Z") });
    await closeDraft(admin, { kind: "lifecycle_journey", ref: "lcj_pub" }, { to: "acted", by: NINA, fingerprint: "cccccccccccccccc" }, { db, nowMs: at("2026-11-26T09:00:00.000Z") });
    await recordDraft(admin, journey("lcj_dis", "Winter sale"), { db, nowMs: at("2026-11-24T11:00:00.000Z") });
    await closeDraft(admin, { kind: "lifecycle_journey", ref: "lcj_dis" }, { to: "declined", reason: "dismissed", by: NINA }, { db, nowMs: at("2026-11-24T12:00:00.000Z") });
    await recordDraft(admin, { action: "brand_note.suggest", draft: { kind: "brand_note", ref: "bn_gone0000" }, href: "/admin/brand-kit/notes" }, { db, nowMs: at("2026-11-24T09:12:00.000Z") });
    await closeAsSystem(admin, await openOf("brand_note", "bn_gone0000"), "stale", { db, nowMs: at("2026-11-25T03:00:00.000Z") });
    await recordDraft(admin, journey("lcj_old", "Re-engage quiet buyers"), { db, nowMs: at("2026-11-24T10:20:00.000Z") });
    await closeAsSystem(admin, await openOf("lifecycle_journey", "lcj_old"), "expired", { db, nowMs: at("2026-11-26T03:00:00.000Z") });
    // Past its expiry and not yet swept: nobody decided it either.
    await recordDraft(admin, journey("lcj_unswept", "Old idea"), { db, nowMs: at("2026-11-24T08:00:00.000Z") });

    const byRef = new Map((await tuesday(admin, at("2027-03-01T00:00:00.000Z"))).drafts.map((d) => [d.draft!.ref, d]));
    expect(byRef.get("lcj_pub")).toMatchObject({ outcome: "kept", keptAs: "published", edited: true, decidedBy: NINA, label: "Spring repotting", reviewId: null });
    expect(byRef.get("lcj_pub")!.decidedAt).toMatch(/^2026-11-26T09:00/);
    // A decline clears the record's proposal, so the row keeps no label.
    expect(byRef.get("lcj_dis")).toMatchObject({ outcome: "dismissed", label: null, decidedBy: NINA, keptAs: null, reviewId: null });
    expect(byRef.get("bn_gone0000")).toMatchObject({ key: "brand_note", outcome: "stale", label: null });
    expect(byRef.get("lcj_old")).toMatchObject({ outcome: "expired", label: null });
    expect(byRef.get("lcj_unswept")).toMatchObject({ outcome: "expired", label: "Old idea", decidedBy: null, reviewId: null });
  });

  it("gives a member no styles or notes, and an admin both", async () => {
    await recordDraft(admin, { action: "email_style.suggest", draft: { kind: "email_style", ref: "ten_fern" }, keyPart: styleKeyPart("2026-11-24T11:15:00.000Z"), href: "/admin/brand-kit/email-style" }, { db, nowMs: at("2026-11-24T11:15:00.000Z") });
    await recordDraft(admin, { action: "brand_note.suggest", draft: { kind: "brand_note", ref: "bn_a0000000" }, href: "/admin/brand-kit/notes" }, { db, nowMs: at("2026-11-24T11:20:00.000Z") });
    await recordDraft(sam, journey("lcj_1", "Spring repotting"), { db, nowMs: at("2026-11-24T10:42:00.000Z") });

    expect((await tuesday(admin)).drafts.map((d) => [d.key, d.reviewId])).toEqual([
      ["brand_note", REVIEW_IDS.notes],
      ["email_style", REVIEW_IDS.style("email")],
      ["lifecycle_journey", REVIEW_IDS.lifecycleJourney("lcj_1")],
    ]);
    expect((await tuesday(sam)).drafts.map((d) => d.key)).toEqual(["lifecycle_journey"]);
  });

  it("reads a draft Vizzy saved again on a later day as saved again later, with its newest label and outcome", async () => {
    await recordDraft(sam, { action: "image_style.suggest", draft: { kind: "image_style", ref: "ten_fern" }, keyPart: styleKeyPart("2026-11-24T13:05:00.000Z"), href: "/admin/brand-kit/image-style" }, { db, nowMs: at("2026-11-24T13:05:00.000Z") });
    await recordDraft(sam, journey("lcj_1", "Spring"), { db, nowMs: at("2026-11-24T10:00:00.000Z") });
    await recordDraft(sam, journey("lcj_1", "Spring repotting", "bbbbbbbbbbbbbbbb"), { db, nowMs: at("2026-11-27T09:00:00.000Z") });
    await closeDraft(admin, { kind: "lifecycle_journey", ref: "lcj_1" }, { to: "acted", by: NINA, fingerprint: "bbbbbbbbbbbbbbbb" }, { db, nowMs: at("2026-11-27T10:00:00.000Z") });
    await recordDraft(sam, { action: "image_style.suggest", draft: { kind: "image_style", ref: "ten_fern" }, keyPart: styleKeyPart("2026-11-26T08:00:00.000Z"), href: "/admin/brand-kit/image-style" }, { db, nowMs: at("2026-11-26T08:00:00.000Z") });

    const ops: string[] = [];
    const r = await tuesday(admin, NOW, shapeRecordingFirestore(db, ops));
    const [style, j] = r.drafts;
    expect(j).toMatchObject({ outcome: "superseded", label: "Spring repotting", reviewId: null });
    expect(j!.later).toMatchObject({ made: "2026-11-27T09:00:00.000Z", outcome: "kept", keptAs: "published", edited: false, decidedBy: NINA, label: "Spring repotting", reviewId: null });
    expect(style).toMatchObject({ key: "image_style", outcome: "superseded", label: null });
    expect(style!.later).toMatchObject({ made: "2026-11-26T08:00:00.000Z", outcome: "waiting", reviewId: REVIEW_IDS.style("image") });
    // Day reads by (action, state, createdAt range); the later reads by equality on the draft only.
    const shapes = new Set(ops.filter((o) => o !== "where tenantId =="));
    expect(shapes).toEqual(new Set(["where action ==", "where state ==", "where createdAt >=", "where createdAt <", "orderBy createdAt", "where draft.kind ==", "where draft.ref =="]));
  });

  it("stops the later reads at 20 and says at least, and reads a superseded run nothing saved again as replaced", async () => {
    for (let i = 0; i < LATER_READS + 1; i++) {
      const ref = `wave_${String(i).padStart(2, "0")}`;
      const input = (fp: string): RecordDraftInput =>
        i % 2
          ? { action: "invite_wave.draft", draft: { kind: "invite_wave", ref }, href: `/admin/launches/c1/invites?wave=${ref}`, label: `Wave ${i}`, fingerprint: fp }
          : journey(ref, `Journey ${i}`, fp);
      await recordDraft(admin, input("aaaaaaaaaaaaaaaa"), { db, nowMs: at("2026-11-24T08:00:00.000Z") + i * 60_000 });
      await recordDraft(admin, input("bbbbbbbbbbbbbbbb"), { db, nowMs: at("2026-11-26T08:00:00.000Z") + i * 60_000 });
    }
    const r = await tuesday();
    expect(r.drafts).toHaveLength(LATER_READS + 1);
    expect(r.drafts.every((d) => d.outcome === "superseded")).toBe(true);
    expect(r.drafts.filter((d) => d.later !== null)).toHaveLength(LATER_READS);
    expect(r.atLeast).toBe(true);

    const fresh = new FakeFirestore();
    await recordDraft(admin, research("run_tue", ["k1", "k2"]), { db: fresh, nowMs: at("2026-11-24T08:02:00.000Z") });
    await closeAsSystem(admin, await openOf("brand_map", "run_tue", fresh), "superseded", { db: fresh, nowMs: at("2026-11-26T08:00:00.000Z") });
    expect((await tuesday(admin, NOW, fresh)).drafts[0]).toMatchObject({ key: "brand_map_research", outcome: "replaced", later: null });
  });

  it("says at least when a state's page is full", async () => {
    for (let i = 0; i < DAY_PAGE; i++) await recordDraft(admin, journey(`lcj_${i}`, `Journey ${i}`), { db, nowMs: at("2026-11-24T08:00:00.000Z") + i * 60_000 });
    const r = await tuesday();
    expect(r.drafts).toHaveLength(DAY_PAGE);
    expect(r.atLeast).toBe(true);
  });

  it("keeps a research run with suggestions still waiting as Waiting, and once a newer run records it again, the first day reads Saved again later and the newer day holds the row", async () => {
    await recordDraft(sam, { ...research("run_tue", ["k1", "k2", "k3"]), requestedBy: { type: "member", id: "uid_sam" } }, { db, nowMs: at("2026-11-24T08:02:00.000Z") });
    expect((await tuesday()).drafts[0]).toMatchObject({ key: "brand_map_research", agent: "research", outcome: "waiting", requestedBy: { type: "member", id: "uid_sam" }, reviewId: REVIEW_IDS.brandMap });

    // Friday's research recorded the run again, as replaceRun does, keeping who asked.
    const tue = await openOf("brand_map", "run_tue");
    await recordDraft(admin, { ...research("run_tue", ["k3"]), replaced: 2, requestedBy: tue.requestedBy }, { db, nowMs: at("2026-11-27T08:00:00.000Z") });
    const r = await tuesday();
    expect(r.drafts[0]).toMatchObject({ outcome: "superseded", later: { made: "2026-11-27T08:00:00.000Z", outcome: "waiting", reviewId: REVIEW_IDS.brandMap } });
    const friday = await draftsMadeBetween(admin, { from: "2026-11-27T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z", admin: true }, { db, nowMs: NOW });
    expect(friday.drafts).toEqual([expect.objectContaining({ key: "brand_map_research", outcome: "waiting", requestedBy: { type: "member", id: "uid_sam" } })]);

    // Nina accepts 4 and dismisses 8 on Saturday: the map's own close, as the system.
    await actAsSystem(admin, await openOf("brand_map", "run_tue"), { kept: 4, dismissed: 8 }, { db, nowMs: at("2026-11-28T09:00:00.000Z") });
    const after = await draftsMadeBetween(admin, { from: "2026-11-27T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z", admin: true }, { db, nowMs: at("2026-11-28T10:00:00.000Z") });
    expect(after.drafts[0]).toMatchObject({ outcome: "kept", keptAs: "accepted", kept: 4, dismissed: 8, decidedBy: { type: "system", id: "agent_record" } });
  });
});
