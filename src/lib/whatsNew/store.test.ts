import { afterEach, describe, expect, it, vi } from "vitest";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { MAX_WHATS_NEW_DRAFTS, type WhatsNewDraftLine, type WhatsNewDraftPull } from "@/lib/types/whatsNew";
import { insertSection, sectionMarkdown } from "./section";
import { approveDraft, createDraft, declineDraft, draftsToday, getDraft, lastApprovedEnd, listDrafts, updateDraft, type NewDraft } from "./store";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", email: "admin@example.com", role: "admin", userId: "usr_a" };
const B: TenantContext = { ...A, tenantId: "ten_B", userId: "usr_b" };

const draftOf = (connectionId = "pcn_1", markdown = "## What's new\n\n- **CSV export**: Download any report."): NewDraft => ({
  connectionId,
  window: { from: "2026-12-11T00:00:00.000Z", to: "2026-12-18T00:00:00.000Z" },
  repos: ["acme-example/app"],
  pulls: [],
  groups: [],
  ai: [],
  lines: [],
  heading: "What's new",
  markdown,
  left: { repos: [], filesLeft: 0, notAnalysed: 0, notSorted: false, notWritten: false, uncited: 0 },
  made: null,
  createdBy: "usr_a",
});
let clock = Date.parse("2026-12-18T09:00:00Z");
const tick = () => new Date((clock += 60_000));

describe("the What's new drafts store", () => {
  it("keeps a product's newest drafts, up to the cap, and leaves other products' alone", async () => {
    const db = new FakeFirestore();
    const other = await createDraft(A, draftOf("pcn_2"), { db, now: tick });
    for (let i = 0; i < MAX_WHATS_NEW_DRAFTS + 2; i++) await createDraft(A, draftOf(), { db, now: tick });
    const kept = await listDrafts(A, "pcn_1", { db });
    expect(kept).toHaveLength(MAX_WHATS_NEW_DRAFTS);
    expect(kept[0]!.createdAt > kept.at(-1)!.createdAt).toBe(true);
    expect(await getDraft(A, "pcn_2", other.id, { db })).not.toBeNull();
    expect(draftsToday(kept, clock)).toBe(MAX_WHATS_NEW_DRAFTS);
    expect(draftsToday(kept, clock + 2 * 86_400_000)).toBe(0);
  });

  it("changes a draft only while it is a draft, and approves or declines it once", async () => {
    const db = new FakeFirestore();
    const d = await createDraft(A, draftOf(), { db, now: tick });
    expect(d.status).toBe("draft");
    expect((await updateDraft(A, "pcn_1", d.id, { heading: "New this week" }, "usr_a", { db, now: tick })).ok).toBe(true);
    const approved = await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick });
    expect(approved).toMatchObject({ ok: true, value: { status: "approved", approvedBy: "usr_a", heading: "New this week" } });
    expect(await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).toEqual({ ok: false, status: 409, error: "not_a_draft" });
    expect(await declineDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).toEqual({ ok: false, status: 409, error: "not_a_draft" });
    expect(await updateDraft(A, "pcn_1", d.id, { heading: "x" }, "usr_a", { db, now: tick })).toEqual({ ok: false, status: 409, error: "not_a_draft" });
    expect(lastApprovedEnd(await listDrafts(A, "pcn_1", { db }))).toBe("2026-12-18T00:00:00.000Z");
  });

  it("refuses to approve a draft with no section", async () => {
    const db = new FakeFirestore();
    const d = await createDraft(A, draftOf("pcn_1", ""), { db, now: tick });
    expect(await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).toEqual({ ok: false, status: 409, error: "empty" });
    expect((await declineDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(true);
  });

  it("never reads or changes another brand's draft, or one through another product", async () => {
    const db = new FakeFirestore();
    const d = await createDraft(A, draftOf(), { db, now: tick });
    expect(await listDrafts(B, "pcn_1", { db })).toEqual([]);
    expect(await getDraft(B, "pcn_1", d.id, { db })).toBeNull();
    expect(await getDraft(A, "pcn_2", d.id, { db })).toBeNull();
    expect(await approveDraft(B, "pcn_1", d.id, "usr_b", { db, now: tick })).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await approveDraft(A, "pcn_2", d.id, "usr_a", { db, now: tick })).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await updateDraft(B, "pcn_1", d.id, { heading: "x" }, "usr_b", { db, now: tick })).toMatchObject({ ok: false, status: 404 });
    expect((await forTenant(A, db).whatsNewDrafts.getById(d.id))?.status).toBe("draft");
  });
});

describe("the section", () => {
  it("writes a heading and one item a line, with no Markdown slipped in", () => {
    expect(
      sectionMarkdown("What's new", [
        { title: "CSV **export**", text: "Download any report as a CSV file." },
        { title: "", text: "# Faster dashboard ![x](https://example.com/x.png)" },
        { title: "Empty", text: "  " },
      ]),
    ).toBe("## What's new\n\n- **CSV export**: Download any report as a CSV file.\n- Faster dashboard [x](https://example.com/x.png)");
    expect(sectionMarkdown("What's new", [])).toBe("");
  });

  const section = "## What's new\n\n- **CSV export**: Download any report.";

  it("goes after the opener: the headings at the top and the first paragraph", () => {
    expect(insertSection("# Weekly\n\nHello all, here's the week.\nTwo lines.\n\n## Articles\n\nRead this.", section)).toBe(
      "# Weekly\n\nHello all, here's the week.\nTwo lines.\n\n## What's new\n\n- **CSV export**: Download any report.\n\n## Articles\n\nRead this.",
    );
    expect(insertSection("", section)).toBe(section);
    expect(insertSection("Just one paragraph.", section)).toBe(`Just one paragraph.\n\n${section}`);
  });

  it("replaces a section already under the same heading, up to the next heading", () => {
    const body = "Hello.\n\n## What's New\n\n- Old line.\n\n### Detail\n\nMore old.\n\n## Articles\n\nRead this.";
    expect(insertSection(body, section)).toBe(`Hello.\n\n${section}\n\n## Articles\n\nRead this.`);
  });

  it("leaves the body as it is with an empty section", () => {
    expect(insertSection("Hello.", "")).toBe("Hello.");
  });
});

describe("approving counts the lines kept or edited (Work task 55)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const stamp: LoopStamp = { made: "m1.whats_new.line.0.n", kind: "whats_new", scope: "whats_new.line", v: 0, arm: "none", items: [], prompt: null, tokens: { rules: 0, examples: 0 }, at: "2026-12-18T09:00:00.000Z" };
  const line = (id: string, title: string, text: string): WhatsNewDraftLine => ({ id, pulls: [], title, text, check: "passed", problems: [], note: "" });
  const AI = [line("L1", "CSV export", "Download any report as a spreadsheet."), line("L2", "Faster search", "Search answers in under a second.")];
  const stamped = (lines = AI, heading = "What's new"): NewDraft => ({ ...draftOf("pcn_1", sectionMarkdown(heading, lines)), ai: AI, lines, heading, stamp });
  const cell = (db: FakeFirestore) =>
    (sumWeek(db, "ten_A", loopWeekOf(new Date(clock))) as { c?: Record<string, Record<string, Record<string, Record<string, unknown>>>> }).c?.["whats_new.line"]?.whats_new?.v0?.none;

  it("counts a draft edited once, however often approve is asked", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    const d = await createDraft(A, stamped([AI[0]!, line("L2", "Faster search", "Search is quicker now.")]), { db, now: tick });
    expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(true);
    expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(false);
    expect(cell(db)).toEqual({ edited: 1 });
  });

  it("counts a draft kept when only the heading, which the AI never wrote, changed", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    const d = await createDraft(A, stamped(AI, "New this week"), { db, now: tick });
    expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(true);
    expect(cell(db)).toEqual({ kept: 1 });
  });

  it("counts nothing for a decline, a draft with no stamp or no AI lines, or with LOOPS_ENABLED off", async () => {
    const db = new FakeFirestore();
    const off = await createDraft(A, stamped(), { db, now: tick });
    expect((await approveDraft(A, "pcn_1", off.id, "usr_a", { db, now: tick })).ok).toBe(true);
    vi.stubEnv("LOOPS_ENABLED", "true");
    const declined = await createDraft(A, stamped(), { db, now: tick });
    expect((await declineDraft(A, "pcn_1", declined.id, "usr_a", { db, now: tick })).ok).toBe(true);
    const unstamped = await createDraft(A, { ...stamped(), stamp: null }, { db, now: tick });
    expect((await approveDraft(A, "pcn_1", unstamped.id, "usr_a", { db, now: tick })).ok).toBe(true);
    const noLines = await createDraft(A, { ...stamped(), ai: [] }, { db, now: tick });
    expect((await approveDraft(A, "pcn_1", noLines.id, "usr_a", { db, now: tick })).ok).toBe(true);
    expect(cell(db)).toBeUndefined();
  });
});

describe("approving counts which pull requests were kept or changed (Work task 54)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const pullsStamp: LoopStamp = { made: "m1.whats_new.pulls.2.l", kind: "whats_new_pulls", scope: "whats_new.pulls", v: 2, arm: "learned", items: ["r1"], prompt: null, tokens: { rules: 9, examples: 0 }, at: "2026-12-18T09:00:00.000Z" };
  const pull = (n: number, over: Partial<WhatsNewDraftPull> = {}): WhatsNewDraftPull => ({
    key: `acme-example/app#${n}`, repo: "acme-example/app", number: n, title: `Change ${n}`, url: `https://example.test/${n}`, labels: [], kind: "feature", off: false, sortedBy: "ai", reason: null, why: "", evidence: "", written: true, ticked: null, byDefault: true, ...over,
  });
  const AS_OFFERED = [pull(1), pull(2, { written: false, byDefault: false, reason: "learned_out" })];
  const CHANGED = [pull(1), pull(2, { ticked: "in", byDefault: false })];
  const cell = (db: FakeFirestore) =>
    (sumWeek(db, "ten_A", loopWeekOf(new Date(clock))) as { c?: Record<string, Record<string, Record<string, Record<string, unknown>>>> }).c?.["whats_new.pulls"]?.whats_new_pulls?.v2?.learned;
  const approved = async (db: FakeFirestore, over: Partial<NewDraft>) => {
    const d = await createDraft(A, { ...draftOf(), pullsStamp, ...over }, { db, now: tick });
    expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(true);
    return d;
  };

  it("counts one kept when no tick changed the choice, and one edited however many did", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    await approved(db, { pulls: AS_OFFERED });
    expect(cell(db)).toEqual({ kept: 1 });
    const d = await approved(db, { pulls: [...CHANGED, pull(3, { written: false, ticked: "out" })] });
    expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(false);
    expect(cell(db)).toEqual({ kept: 1, edited: 1 });
  });

  it("counts two drafts approved for one period once, and a new period's own answer even when an older draft is approved in it", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    const draft = () => createDraft(A, { ...draftOf(), pullsStamp, pulls: AS_OFFERED }, { db, now: tick });
    const approve = async (d: { id: string }) => expect((await approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: tick })).ok).toBe(true);
    // One period, picked twice: the draft approved first is its answer.
    const [first, again] = [await draft(), await draft()];
    await approve(again);
    expect(cell(db)).toEqual({ kept: 1 });
    // The next period's draft, then the older one approved late from a page left open.
    const next = await draft();
    await approve(first);
    expect(cell(db)).toEqual({ kept: 1 });
    await approve(next);
    expect(cell(db)).toEqual({ kept: 2 });
  });

  it("counts nothing for a decline, a draft with no stamp for them, or with LOOPS_ENABLED off", async () => {
    const db = new FakeFirestore();
    await approved(db, { pulls: CHANGED });
    vi.stubEnv("LOOPS_ENABLED", "true");
    await approved(db, { pulls: CHANGED, pullsStamp: null });
    const declined = await createDraft(A, { ...draftOf(), pullsStamp, pulls: CHANGED }, { db, now: tick });
    expect((await declineDraft(A, "pcn_1", declined.id, "usr_a", { db, now: tick })).ok).toBe(true);
    expect(cell(db)).toBeUndefined();
  });
});
