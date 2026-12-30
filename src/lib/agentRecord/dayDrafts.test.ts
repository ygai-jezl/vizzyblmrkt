import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The map's records (subjects, questions, situations) by status, as runState reads them.
const recs = vi.hoisted(() => ({ status: new Map<string, string>() }));
vi.mock("@/lib/tenant/brandMapRecords", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  brandMapRecords: () => ({
    get: async (kind: string, id: string) => (recs.status.has(`${kind}:${id}`) ? { id, status: recs.status.get(`${kind}:${id}`) } : null),
  }),
}));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { shapeRecordingFirestore } from "@/lib/tenant/testing/queryShape";
import type { TenantContext } from "@/lib/tenant/types";
import { applyChange } from "@/lib/brandMap/changes";
import { dismissBrandMapSuggestions, fileBrandMapSuggestions, readBrandMap, saveBrandMap } from "@/lib/brandMap/store";
import { REVIEW_IDS } from "@/lib/review/ids";
import { brandMapItem } from "@/lib/review/summary";
import { BrandMapChangeSchema, BrandMapDecidedSchema } from "@/lib/types/brandMap";
import type { AgentAction } from "@/lib/types/agentAction";
import { catchUpBrand } from "./catchUp";
import { DAY_PAGE, draftsMadeBetween, LATER_READS, MAP_RUN_READS } from "./dayDrafts";
import { closeResearchBefore, recordMapRun } from "./mapRuns";
import { closeAsSystem, closeDraft, openRecordsFor, recordDraft, styleKeyPart, type RecordDraftInput } from "./record";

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

const SAM = { type: "member" as const, id: "uid_sam" };
const FRI = { from: "2026-11-27T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z" };

/** A journey Vizzy drafted that nobody published: Review lists it. */
const vizzyJourney = (ref: string, on = db) => on.seed("lifecycle_journeys", ref, { tenantId: "ten_fern", name: ref, authoredBy: "agent", publishedVersion: null, status: "draft" });

/** Suggestions filed on the brand map, as research or Vizzy file them: their keys. */
async function file(from: "vizzy" | "research", names: string[], nowMs: number): Promise<string[]> {
  const items = names.map((name) => ({ change: BrandMapChangeSchema.parse({ type: "add_subject", name }) }));
  const r = await fileBrandMapSuggestions(admin, { from, items, ...(from === "research" ? { replaceOwn: true } : {}) }, { db, nowMs });
  if (!r.ok) throw new Error(r.error);
  return r.value.filed.map((x) => x.key);
}

/** A person accepts one suggestion on the map. */
async function accept(key: string) {
  const read = await readBrandMap(admin, db);
  if (read.state !== "ok") throw new Error("no map");
  const s = read.map.suggestions.find((x) => x.key === key)!;
  const decided = applyChange(BrandMapDecidedSchema.parse(read.map), s.change).decided;
  const saved = await saveBrandMap(admin, { baseRev: read.map.rev, decided, accepted: [key] }, { db });
  if (!saved.ok) throw new Error(saved.error);
}

/** Review's brand map row, as Review builds it from the map now. */
async function reviewMapRow() {
  const read = await readBrandMap(admin, db);
  return brandMapItem(read.state === "ok" ? read.map : null, [...recs.status.values()].filter((v) => v === "proposed").length);
}

/** The daily catch-up for the brand, at `nowMs`. */
const catchUpAt = (nowMs: number) => catchUpBrand(admin, { deadlineMs: nowMs + 60_000, db, now: () => nowMs });

let db: FakeFirestore;
beforeEach(() => {
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  db = new FakeFirestore();
  recs.status.clear();
});
afterEach(() => vi.unstubAllEnvs());

const tuesday = (who: TenantContext = admin, nowMs = NOW, on = db) => draftsMadeBetween(who, { ...TUE, admin: who.role === "admin" }, { db: on, nowMs });
/** A draft's open record. */
const openOf = async (kind: string, ref: string, on = db): Promise<AgentAction> => (await openRecordsFor(admin, { kind: kind as never, ref }, on))[0]!;

describe("one day of the agent record", () => {
  it("keeps the newest record per draft that day, leaves the days around it out, and names Review's row while it waits", async () => {
    vizzyJourney("lcj_1");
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
    vizzyJourney("lcj_1");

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

  it("keeps a research run with suggestions still waiting on the map as Waiting, and once a newer run records it again, the first day reads Saved again later and the newer day holds the row", async () => {
    const keys = await file("research", ["Repotting", "Soil mixes", "Pot sizes"], at("2026-11-24T08:01:00.000Z"));
    recs.status.set("sub:sub_wait1", "proposed");
    await recordMapRun(sam, { action: "brand_map.research", keys, refs: ["sub:sub_wait1"] }, { db, nowMs: at("2026-11-24T08:02:00.000Z") });
    expect((await tuesday()).drafts[0]).toMatchObject({ key: "brand_map_research", agent: "research", outcome: "waiting", requestedBy: SAM, reviewId: REVIEW_IDS.brandMap });

    // Friday's research replaces the suggestions still waiting: the run stays open for its
    // proposal, recorded again on Friday and keeping who asked (closeResearchBefore).
    await closeResearchBefore(admin, { db, nowMs: at("2026-11-27T08:00:00.000Z") });
    await file("research", ["Spring sale"], at("2026-11-27T08:00:01.000Z"));
    const r = await tuesday();
    expect(r.drafts[0]).toMatchObject({ outcome: "superseded", later: { made: "2026-11-27T08:00:00.000Z", outcome: "waiting", reviewId: REVIEW_IDS.brandMap } });
    const friday = await draftsMadeBetween(admin, { ...FRI, admin: true }, { db, nowMs: NOW });
    expect(friday.drafts).toEqual([expect.objectContaining({ key: "brand_map_research", outcome: "waiting", requestedBy: SAM })]);

    // Nina keeps the proposal on Saturday, and the catch-up closes the run from the map, as the system.
    recs.status.set("sub:sub_wait1", "active");
    await catchUpAt(at("2026-11-28T09:00:00.000Z"));
    const after = await draftsMadeBetween(admin, { ...FRI, admin: true }, { db, nowMs: at("2026-11-28T10:00:00.000Z") });
    expect(after.drafts[0]).toMatchObject({ outcome: "kept", keptAs: "accepted", kept: 1, dismissed: 0, decidedBy: { type: "system", id: "agent_record" } });
  });

  it("reads a brand map run as a person left it on the map, before the catch-up closes it, and writes nothing", async () => {
    const keys = await file("research", ["Repotting", "Soil mixes", "Pot sizes"], at("2026-11-24T08:01:00.000Z"));
    await recordMapRun(sam, { action: "brand_map.research", keys, refs: [] }, { db, nowMs: at("2026-11-24T08:02:00.000Z") });
    const vizzyKeys = await file("vizzy", ["Watering", "Light"], at("2026-11-24T10:00:00.000Z"));
    await recordMapRun(admin, { action: "brand_map.suggest", keys: vizzyKeys, refs: [] }, { db, nowMs: at("2026-11-24T10:01:00.000Z") });

    // Thursday: Nina accepts one research suggestion and dismisses the other two; one of Vizzy's still waits.
    await accept(keys[0]!);
    expect((await dismissBrandMapSuggestions(admin, [keys[1]!, keys[2]!, vizzyKeys[0]!], { db })).ok).toBe(true);
    const thursday = new Map((await tuesday()).drafts.map((d) => [d.key, d]));
    expect(thursday.get("brand_map_research")).toMatchObject({ outcome: "kept", keptAs: "accepted", kept: 1, dismissed: 2, decidedBy: null, reviewId: null });
    expect(thursday.get("brand_map")).toMatchObject({ outcome: "waiting", reviewId: REVIEW_IDS.brandMap });
    expect(await reviewMapRow()).toMatchObject({ id: REVIEW_IDS.brandMap });

    // Then she dismisses Vizzy's last one: Review has no brand map row, and neither run reads Waiting.
    expect((await dismissBrandMapSuggestions(admin, [vizzyKeys[1]!], { db })).ok).toBe(true);
    expect(await reviewMapRow()).toBeNull();
    const done = new Map((await tuesday()).drafts.map((d) => [d.key, d]));
    expect(done.get("brand_map")).toMatchObject({ outcome: "dismissed", decidedBy: null, reviewId: null });
    expect(done.get("brand_map_research")).toMatchObject({ outcome: "kept", kept: 1, dismissed: 2, reviewId: null });
    // Worked out on the read only: both records still wait for the catch-up.
    for (const d of done.values()) expect((await openRecordsFor(admin, d.draft as never, db)).map((a) => a.state)).toEqual(["proposed"]);

    // The catch-up closes them as the read said.
    await catchUpAt(NOW);
    const closed = new Map((await tuesday()).drafts.map((d) => [d.key, d]));
    expect(closed.get("brand_map_research")).toMatchObject({ outcome: "kept", kept: 1, dismissed: 2 });
    expect(closed.get("brand_map")).toMatchObject({ outcome: "dismissed" });
  });

  it("works out at most MAP_RUN_READS waiting runs a call, and reads the rest as recorded", async () => {
    // Split across Vizzy's runs and research's, so no day's page is full.
    for (let i = 0; i < MAP_RUN_READS + 1; i++) {
      const from = i % 2 ? "research" : "vizzy";
      const keys = await file(from, [`Topic ${i}`], at("2026-11-24T08:00:00.000Z") + i * 60_000);
      await recordMapRun(admin, { action: from === "research" ? "brand_map.research" : "brand_map.suggest", keys, refs: [] }, { db, nowMs: at("2026-11-24T08:00:30.000Z") + i * 60_000 });
      expect((await dismissBrandMapSuggestions(admin, keys, { db })).ok).toBe(true);
    }
    const r = await tuesday();
    expect(r.drafts).toHaveLength(MAP_RUN_READS + 1);
    expect(r.drafts.filter((d) => d.outcome === "dismissed")).toHaveLength(MAP_RUN_READS);
    expect(r.drafts.filter((d) => d.outcome === "waiting")).toHaveLength(1);
  });

  it("reads a research run a newer run replaced the same on both days: Replaced", async () => {
    const keys = await file("research", ["Repotting", "Soil mixes"], at("2026-11-24T08:01:00.000Z"));
    recs.status.set("q:q_wait1", "proposed");
    await recordMapRun(sam, { action: "brand_map.research", keys, refs: ["q:q_wait1"] }, { db, nowMs: at("2026-11-24T08:02:00.000Z") });
    await closeResearchBefore(admin, { db, nowMs: at("2026-11-27T08:00:00.000Z") });
    await file("research", ["Spring sale"], at("2026-11-27T08:00:01.000Z"));
    // Its proposal dismissed: research replaced the rest, and nothing was accepted.
    recs.status.set("q:q_wait1", "dismissed");

    const read = async () => ({
      tue: (await tuesday(admin, at("2026-11-28T10:00:00.000Z"))).drafts[0]!,
      fri: (await draftsMadeBetween(admin, { ...FRI, admin: true }, { db, nowMs: at("2026-11-28T10:00:00.000Z") })).drafts[0]!,
    });
    // Before the catch-up, worked out from the map; after it, as the record closed.
    for (const when of ["before the catch-up", "after it"]) {
      if (when === "after it") await catchUpAt(at("2026-11-28T09:00:00.000Z"));
      const { tue, fri } = await read();
      expect(tue, when).toMatchObject({ outcome: "superseded", later: { outcome: "replaced", made: "2026-11-27T08:00:00.000Z", reviewId: null } });
      expect(fri, when).toMatchObject({ outcome: "replaced", later: null, reviewId: null });
    }
  });

  it("never reads a journey or a style saved again while the record was off as replaced research", async () => {
    const style = (iso: string): RecordDraftInput => ({ action: "email_style.suggest", draft: { kind: "email_style", ref: "ten_fern" }, keyPart: styleKeyPart(iso), href: "/admin/brand-kit/email-style" });
    await recordDraft(sam, journey("lcj_1", "Spring repotting"), { db, nowMs: at("2026-11-24T10:42:00.000Z") });
    await recordDraft(admin, style("2026-11-24T11:15:00.000Z"), { db, nowMs: at("2026-11-24T11:15:00.000Z") });
    // Rolled back on Wednesday: Vizzy saves both again, which closes the open records and opens none.
    vi.stubEnv("AGENT_RECORD_ENABLED", "false");
    await recordDraft(sam, journey("lcj_1", "Spring repotting", "bbbbbbbbbbbbbbbb"), { db, nowMs: at("2026-11-25T09:00:00.000Z") });
    await recordDraft(admin, style("2026-11-25T09:30:00.000Z"), { db, nowMs: at("2026-11-25T09:30:00.000Z") });
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");

    expect((await tuesday()).drafts.map((d) => [d.key, d.outcome, d.later])).toEqual([
      ["email_style", "superseded", null],
      ["lifecycle_journey", "superseded", null],
    ]);
  });

  it("names Review's row for a journey only while Review lists it", async () => {
    vizzyJourney("lcj_new");
    db.seed("lifecycle_journeys", "lcj_live", { tenantId: "ten_fern", name: "Welcome", authoredBy: "agent", publishedVersion: 3, status: "active" });
    await recordDraft(sam, journey("lcj_new", "Spring repotting"), { db, nowMs: at("2026-11-24T09:00:00.000Z") });
    // Vizzy reworded a live journey: Review lists no row for it.
    await recordDraft(admin, journey("lcj_live", "Welcome"), { db, nowMs: at("2026-11-24T09:10:00.000Z") });
    // A journey whose draft is gone: nothing on Review either.
    await recordDraft(admin, journey("lcj_gone", "Gone"), { db, nowMs: at("2026-11-24T09:20:00.000Z") });
    const ids = new Map((await tuesday()).drafts.map((d) => [d.draft!.ref, [d.outcome, d.reviewId]]));
    expect(ids).toEqual(
      new Map([
        ["lcj_gone", ["waiting", null]],
        ["lcj_live", ["waiting", null]],
        ["lcj_new", ["waiting", REVIEW_IDS.lifecycleJourney("lcj_new")]],
      ]),
    );
  });

  it("names Review's row for a launch's emails until the launch moves to the newer engine", async () => {
    for (const [id, waitlistEngine] of [["stayed", "legacy"], ["moved", "lifecycle"]] as const) {
      db.seed("campaigns", id, { tenantId: "ten_fern", waitlistName: id, waitlistEngine });
      db.seed("journeys", `journey_${id}`, { tenantId: "ten_fern", campaignId: id, status: "draft", graph: { nodes: [{ id: "e1", type: "email", data: { agentMeta: { source: "agent3" } } }], edges: [] } });
      await recordDraft(admin, { action: "launch_journey.draft", draft: { kind: "launch_journey", ref: `journey_${id}` }, launchId: id, href: "/x", label: id, fingerprint: "aaaaaaaaaaaaaaaa" }, { db, nowMs: at("2026-11-24T09:00:00.000Z") });
    }
    const rows = new Map((await tuesday()).drafts.map((d) => [d.draft!.ref, d.reviewId]));
    expect(rows).toEqual(new Map([["journey_stayed", REVIEW_IDS.launchJourney("journey_stayed")], ["journey_moved", null]]));
  });
});
