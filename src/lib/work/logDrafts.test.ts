import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDraft, recordDraft, styleKeyPart, type RecordDraftInput } from "@/lib/agentRecord/record";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";
import { logDay, type LogDayView } from "./log";
import type { WorkResult } from "./result";
import { logDraftHref } from "./screenWords";
import { LUMEN_EU, LUMEN_US, NINA } from "./testing/fixtures";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// Drafts from Vizzy on Work's Log (ADR-0027), in the made-up world: Lumen (Lumen Notes in New York
// time, Lumen Europe in Berlin, owned by Nina; Sam a member of Lumen Notes), Fernhill Plants (one
// brand, no owners: Priya an admin, Rosa a member) and Hearth Bakery (no organisation).
const NOW = "2026-11-20T15:00:00.000Z"; // 10:00 in New York.

let w: World;
beforeEach(() => {
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  w = makeWorld(NOW);
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const day = async (d: string | null = null, who: TenantContext = PEOPLE.nina, deps = w.deps): Promise<LogDayView> => value(await logDay(await w.scope(who), d, deps));
const rec = (who: TenantContext, input: RecordDraftInput, iso: string) => recordDraft(who, input, { db: w.dbOf(who.region), nowMs: Date.parse(iso) });
const journey = (ref: string, label: string, fp = "aaaaaaaaaaaaaaaa"): RecordDraftInput => ({
  action: "lifecycle_journey.draft",
  draft: { kind: "lifecycle_journey", ref },
  href: `/admin/lifecycle/${ref}`,
  label,
  fingerprint: fp,
});
const note = (ref: string): RecordDraftInput => ({ action: "brand_note.suggest", draft: { kind: "brand_note", ref }, href: "/admin/brand-kit/notes" });
const style = (tenantId: string, at: string): RecordDraftInput => ({
  action: "email_style.suggest",
  draft: { kind: "email_style", ref: tenantId },
  keyPart: styleKeyPart(at),
  href: "/admin/brand-kit/email-style",
});

describe("Drafts from Vizzy on the Log", () => {
  it("is not there while the agent record is off", async () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "false");
    await rec(PEOPLE.sam, journey("lcj_1", "Spring repotting"), "2026-11-20T14:00:00.000Z");
    const d = await day();
    expect(d.drafts).toBeNull();
    expect(d.draftsAtLeast).toBe(false);
  });

  it("reads the shown day on the session brand's clock: the session brand in a brand view, every brand in the owner's", async () => {
    await rec(PEOPLE.sam, journey("lcj_us", "Spring repotting"), "2026-11-20T14:00:00.000Z");
    await rec(PEOPLE.ninaEu, journey("lcj_eu", "Willkommen"), "2026-11-20T13:00:00.000Z");
    // 23:30 the day before in New York, though the 20th in UTC.
    await rec(PEOPLE.sam, journey("lcj_before", "Yesterday's"), "2026-11-20T04:30:00.000Z");

    const sams = (await day(null, PEOPLE.sam)).drafts!;
    expect(sams.map((d) => [d.label, d.brandId])).toEqual([["Spring repotting", LUMEN_US]]);
    expect(sams[0]).toMatchObject({
      kind: "lifecycle_journey",
      agent: "vizzy",
      outcome: "waiting",
      requestedBy: { type: "member", id: PEOPLE.sam.userId },
      reviewId: REVIEW_IDS.lifecycleJourney("lcj_us"),
      // While it waits, the row opens its row on Review: the one list.
      open: { to: "review", href: reviewRowHref(REVIEW_IDS.lifecycleJourney("lcj_us")) },
    });

    const ninas = (await day()).drafts!;
    expect(ninas.map((d) => [d.label, d.brandId])).toEqual([
      ["Spring repotting", LUMEN_US],
      ["Willkommen", LUMEN_EU],
    ]);
    // Another brand's Review and pages open only from that brand.
    expect(ninas[1]!.open).toBeNull();
    expect((await day("2026-11-19")).drafts!.map((d) => d.label)).toEqual(["Yesterday's"]);
  });

  it("gives members no styles or notes, whatever the view", async () => {
    await rec(PEOPLE.nina, style(LUMEN_US, "2026-11-20T13:00:00.000Z"), "2026-11-20T13:00:00.000Z");
    await rec(PEOPLE.nina, note("bn_a0000000"), "2026-11-20T13:30:00.000Z");
    await rec(PEOPLE.sam, journey("lcj_1", "Spring repotting"), "2026-11-20T14:00:00.000Z");
    expect((await day(null, PEOPLE.nina)).drafts!.map((d) => d.kind)).toEqual(["lifecycle_journey", "brand_note", "email_style"]);
    expect((await day(null, PEOPLE.sam)).drafts!.map((d) => d.kind)).toEqual(["lifecycle_journey"]);

    // A member of a one brand organisation gets the organisation view, not an owner's: the role decides.
    await rec(PEOPLE.priya, note("bn_b0000000"), "2026-11-20T13:00:00.000Z");
    expect((await day(null, PEOPLE.priya)).drafts!.map((d) => d.kind)).toEqual(["brand_note"]);
    expect((await day(null, PEOPLE.rosa)).drafts).toEqual([]);

    // So does a brand with no organisation record.
    const halMember: TenantContext = { ...PEOPLE.hal, role: "member" };
    await rec(PEOPLE.hal, note("bn_c0000000"), "2026-11-20T03:00:00.000Z");
    expect((await day(null, PEOPLE.hal)).drafts!.map((d) => d.kind)).toEqual(["brand_note"]);
    expect((await day(null, halMember)).drafts).toEqual([]);
  });

  it("shows a past day's drafts as they stand now, a re-save once, opening the page it became", async () => {
    await rec(PEOPLE.sam, journey("lcj_1", "Spring"), "2026-11-19T14:00:00.000Z");
    await rec(PEOPLE.sam, journey("lcj_1", "Spring repotting", "bbbbbbbbbbbbbbbb"), "2026-11-19T15:00:00.000Z");
    await closeDraft(PEOPLE.nina, { kind: "lifecycle_journey", ref: "lcj_1" }, { to: "acted", by: { type: "member", id: NINA }, fingerprint: "cccccccccccccccc" }, { db: w.us, nowMs: Date.parse(NOW) });
    const past = (await day("2026-11-19")).drafts!;
    expect(past).toHaveLength(1);
    expect(past[0]).toMatchObject({
      label: "Spring repotting",
      outcome: "kept",
      keptAs: "published",
      edited: true,
      decidedBy: { type: "member", id: NINA },
      reviewId: null,
      open: { to: "page", href: "/admin/lifecycle/lcj_1" },
    });
    expect(past[0]!.decidedAt).toMatch(/^2026-11-20T15:00/);
    // Nothing is drafted today.
    expect((await day()).drafts).toEqual([]);
  });

  it("links a draft saved again later to the day it is on now", async () => {
    await rec(PEOPLE.sam, journey("lcj_1", "Spring"), "2026-11-18T14:00:00.000Z");
    await rec(PEOPLE.sam, journey("lcj_1", "Spring repotting", "bbbbbbbbbbbbbbbb"), "2026-11-20T14:00:00.000Z");
    const [row] = (await day("2026-11-18")).drafts!;
    expect(row).toMatchObject({ outcome: "superseded", label: "Spring repotting", open: null });
    const now = (await day()).drafts![0]!;
    expect(row!.later).toMatchObject({ day: "2026-11-20", outcome: "waiting", href: logDraftHref("2026-11-20", now.id) });
  });

  it("marks the region of a brand whose drafts can't be read, and shows the rest", async () => {
    await rec(PEOPLE.sam, journey("lcj_us", "Spring repotting"), "2026-11-20T14:00:00.000Z");
    await rec(PEOPLE.ninaEu, journey("lcj_eu", "Willkommen"), "2026-11-20T13:00:00.000Z");
    const eu = failingFirestore(w.eu, { collections: ["agent_actions"] });
    const deps = { ...w.deps, regionDb: (r: Parameters<World["dbOf"]>[0]) => (r === "eu" ? eu : w.dbOf(r)) };
    const d = await day(null, PEOPLE.nina, deps);
    expect(d.drafts!.map((x) => x.label)).toEqual(["Spring repotting"]);
    expect(d.regionsDown.map((r) => r.region)).toEqual(["eu"]);
  });
});
