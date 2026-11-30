import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planHref, recordPlanDraft } from "@/lib/agentRecord/drafts";
import { closeDraft, recordDraft, styleKeyPart, type RecordDraftInput } from "@/lib/agentRecord/record";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { TenantContext } from "@/lib/tenant/types";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";
import { agentContentPlanItem, agentJourneyItem, contentHubItem } from "@/lib/review/summary";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { logDay, type LogDayView } from "./log";
import type { WorkResult } from "./result";
import { logDraftHref } from "./screenWords";
import { LUMEN_EU, LUMEN_US, NINA } from "./testing/fixtures";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// Drafts from Vizzy on Work's Log (ADR-0031), in the made-up world: Lumen (Lumen Notes in New York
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
/** A journey in Lumen Notes' store, as Review reads it: by default one Vizzy drafted that nobody published. */
const seedJourney = (id: string, over: Record<string, unknown> = {}) =>
  w.us.seed("lifecycle_journeys", id, { tenantId: LUMEN_US, name: id, authoredBy: "agent", publishedVersion: null, status: "draft", ...over });

const WS = { id: "ws_blog", name: "The Notes blog" };
const node = (id: string, type: "hub" | "spoke", status: string, body: string) => ({ id, type, channel: type === "hub" ? "blog" : "linkedin", role: type === "hub" ? "Article" : "LinkedIn Post", position: { x: 0, y: 0 }, body, status });
/** A content plan Vizzy wrote in Lumen Notes' blog programme. */
function seedPlan(id: string, name: string, nodes: Array<ReturnType<typeof node>>): ContentPlan {
  const plan = ContentPlanSchema.parse({ id, tenantId: LUMEN_US, workspaceId: WS.id, name, authoredBy: "agent", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes, edges: [] }, createdAt: NOW, updatedAt: NOW });
  w.us.seed(`workspaces/${WS.id}/content_plans`, id, plan as unknown as Record<string, unknown>);
  return plan;
}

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
    seedJourney("lcj_us");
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

  it("opens Review only where Review lists the draft: Vizzy's changes to a live journey and a refill of a plan whose hub was approved open their own page", async () => {
    // Never published: Review lists it.
    seedJourney("lcj_new", { name: "Spring repotting" });
    // Nina's Welcome journey is live, and Vizzy reworded it in her chat.
    seedJourney("lcj_live", { name: "Welcome", publishedVersion: 2, status: "active" });
    await rec(PEOPLE.sam, journey("lcj_new", "Spring repotting"), "2026-11-20T13:00:00.000Z");
    await rec(PEOPLE.nina, journey("lcj_live", "Welcome"), "2026-11-20T13:10:00.000Z");
    // A plan Vizzy refilled after its hub was approved, one with nothing approved, and one with a piece approved and its hub waiting.
    const refill = seedPlan("p_refill", "Repotting guide", [node("hub", "hub", "approved", "Words"), node("s1", "spoke", "generated", "Post")]);
    const fresh = seedPlan("p_fresh", "Soil basics", [node("hub", "hub", "generated", "Words")]);
    const hubWaits = seedPlan("p_hub", "Pot sizes", [node("hub", "hub", "generated", "Words"), node("s1", "spoke", "approved", "Post")]);
    const at = (iso: string) => ({ db: w.us, nowMs: Date.parse(iso) });
    await recordPlanDraft(PEOPLE.nina, WS.id, refill, "vizzy", at("2026-11-20T13:20:00.000Z"));
    await recordPlanDraft(PEOPLE.nina, WS.id, fresh, "vizzy", at("2026-11-20T13:30:00.000Z"));
    await recordPlanDraft(PEOPLE.nina, WS.id, hubWaits, "vizzy", at("2026-11-20T13:40:00.000Z"));

    const rows = new Map((await day()).drafts!.map((d) => [d.label, d]));
    expect(rows.get("Spring repotting")).toMatchObject({ outcome: "waiting", reviewId: REVIEW_IDS.lifecycleJourney("lcj_new"), open: { to: "review", href: reviewRowHref(REVIEW_IDS.lifecycleJourney("lcj_new")) } });
    expect(rows.get("Welcome")).toMatchObject({ outcome: "waiting", reviewId: null, open: { to: "page", href: "/admin/lifecycle/lcj_live" } });
    expect(rows.get("Repotting guide")).toMatchObject({ outcome: "waiting", reviewId: null, open: { to: "page", href: planHref(WS.id, "p_refill") } });
    expect(rows.get("Soil basics")).toMatchObject({ reviewId: REVIEW_IDS.contentPlan(WS.id, "p_fresh"), open: { to: "review", href: reviewRowHref(REVIEW_IDS.contentPlan(WS.id, "p_fresh")) } });
    expect(rows.get("Pot sizes")).toMatchObject({ reviewId: REVIEW_IDS.contentHub(WS.id, "p_hub"), open: { to: "review", href: reviewRowHref(REVIEW_IDS.contentHub(WS.id, "p_hub")) } });

    // Review, by its own rules on the same drafts, lists exactly the rows the Log links to.
    expect(["lcj_new", "lcj_live"].map((id) => agentJourneyItem({ id, ...w.us.raw("lifecycle_journeys", id) } as never)?.id ?? null)).toEqual([REVIEW_IDS.lifecycleJourney("lcj_new"), null]);
    const plans = await Promise.all(
      ["p_refill", "p_fresh", "p_hub"].map(async (id) => {
        const p = (await getContentPlan(PEOPLE.nina, WS.id, id, w.us))!;
        return (agentContentPlanItem(WS, p) ?? contentHubItem(WS, p))?.id ?? null;
      }),
    );
    expect(plans).toEqual([null, REVIEW_IDS.contentPlan(WS.id, "p_fresh"), REVIEW_IDS.contentHub(WS.id, "p_hub")]);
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
