import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  brandMap: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: { rev: 2, identity: { name: "Acme", category: "clinic scheduling", avoid: [] }, names: [{ name: "Acme Studio", aliases: [] }], subjects: [] },
  })),
  map: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: reads.brandMap }));
vi.mock("@/lib/connect/repoAnalysis", () => ({ latestUsableMap: reads.map }));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { WhatsNewDraft, WhatsNewDraftLine } from "@/lib/types/whatsNew";
import { sectionMarkdown } from "@/lib/whatsNew/section";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import { sectionLines, WHATS_NEW_EDIT_LOOP } from "./whatsNew";

/**
 * What's new as an edit loop (Work task 55): the What's new drafts whose lines YouGrow wrote that
 * Acme's team changed before approving them, newest approval first, cleaned before any model sees
 * them. The product, its customer and the pull requests are made up.
 */

const TENANT = "ten_A";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "uid_9" };
const T = "2027-01-10T10:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();
const SCOPE = "whats_new.line";

const line = (id: string, title: string, text: string): WhatsNewDraftLine => ({ id, pulls: [], title, text, check: "passed", problems: [], note: "" });
const AI = [
  line("L1", "Smart Slots", "Smart Slots now fills a cancelled visit in 2 minutes."),
  line("L2", "Calendar sync", "Connect your calendar keeps every booking in step."),
  line("L3", "Faster search", "Search finds a patient as you type."),
];
const APPROVED = [
  line("L1", "Smart Slots", "Okafor Dental asked for it: Smart Slots fills a cancelled visit for you."),
  AI[1]!,
  line("L3", "Faster search", "Search finds a patient as you type."),
];

let db: FakeFirestore;
let n = 0;

function seedDraft(over: Partial<WhatsNewDraft> & { lines?: WhatsNewDraftLine[] } = {}): string {
  const id = over.id ?? `wnd_${++n}`;
  const lines = over.lines ?? APPROVED;
  const heading = over.heading ?? "What's new";
  db.seed("whats_new_drafts", id, {
    id,
    tenantId: TENANT,
    connectionId: "pcn_1",
    status: "approved",
    window: { from: T, to: at(7) },
    repos: ["acme-example/app"],
    pulls: [
      { key: "acme-example/app#7", repo: "acme-example/app", number: 7, title: "Fill cancelled visits for Okafor Dental", url: "https://example.test/7", labels: [], kind: "feature", off: false, sortedBy: "model", reason: null, why: "", evidence: "", written: true, ticked: null },
      { key: "acme-example/app#8", repo: "acme-example/app", number: 8, title: "Remove the legacy export screen", url: "https://example.test/8", labels: [], kind: "internal", off: false, sortedBy: "model", reason: null, why: "", evidence: "", written: false, ticked: "out" },
    ],
    groups: [],
    ai: AI,
    lines,
    heading,
    markdown: sectionMarkdown(heading, lines),
    left: { repos: [], filesLeft: 0, notAnalysed: 0, notSorted: false, notWritten: false, uncited: 0 },
    made: { promptIds: ["whats_new.write"], model: "gemini" },
    createdAt: T,
    createdBy: "uid_1",
    updatedAt: at(1),
    updatedBy: "uid_1",
    approvedAt: at(1),
    approvedBy: "uid_1",
    ...over,
  });
  return id;
}

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", {
    id: "pcn_1",
    tenantId: TENANT,
    kind: "custom",
    status: "active",
    name: "Acme Bookings",
    catalog: { onboardingSteps: [{ label: "Connect your calendar", order: 1 }], glossary: [{ term: "Smart Slots", definition: "Fills cancelled visits." }] },
  });
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  vi.stubEnv("WHATS_NEW_LEARNING_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  reads.brandMap.mockClear();
  reads.map.mockClear();
});

describe("the What's new edit loop", () => {
  it("is found by its scope and its kind", () => {
    expect(editLoopOfScope(SCOPE)).toBe(WHATS_NEW_EDIT_LOOP);
    expect(editLoopOfKind("whats_new")).toBe(WHATS_NEW_EDIT_LOOP);
    expect(WHATS_NEW_EDIT_LOOP.scopes).toEqual([SCOPE]);
  });

  it("is on only with What's new, the loops and its own switch all on", () => {
    expect(WHATS_NEW_EDIT_LOOP.isOn()).toBe(true);
    expect(editLoopsOn()).toContain(WHATS_NEW_EDIT_LOOP);
    for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "WHATS_NEW_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "1");
      expect(WHATS_NEW_EDIT_LOOP.isOn(), sw).toBe(false);
      expect(editLoopsOn(), sw).not.toContain(WHATS_NEW_EDIT_LOOP);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads only this brand's approved drafts whose AI lines a person changed, newest approval first", async () => {
    const older = seedDraft({ approvedAt: at(1) });
    const newer = seedDraft({ approvedAt: at(3) });
    seedDraft({ status: "draft", approvedAt: null });
    seedDraft({ status: "declined", approvedAt: null });
    seedDraft({ lines: AI });
    // A new heading alone is no edit: the AI never wrote it.
    seedDraft({ lines: AI, heading: "New this week" });
    // A draft code made alone, with no AI lines, teaches nothing.
    seedDraft({ ai: [] });
    seedDraft({ tenantId: "ten_B" });
    const got = await WHATS_NEW_EDIT_LOOP.readPairs(ctx, SCOPE, db);
    expect(got.map((p) => p.id)).toEqual([newer, older]);
    expect(got[0]).toMatchObject({ connectionId: "pcn_1", at: at(3), original: sectionLines(sectionMarkdown("What's new", AI)), final: sectionLines(sectionMarkdown("What's new", APPROVED)) });
    expect(got[0]!.wordsChanged).toBeGreaterThan(0);
    expect(await WHATS_NEW_EDIT_LOOP.readPairs(ctx, "article", db)).toEqual([]);
  });

  it("puts a section's lines one to a paragraph, without its heading or list marks", () => {
    expect(sectionLines("## What's new\n\n- **CSV export**: Download any report.\n- A line with no title.")).toBe("CSV export: Download any report.\n\nA line with no title.");
  });

  it("counts a draft as changed enough only past the smallest change, with a line to show", async () => {
    seedDraft({ id: "small", lines: [line("L1", "Smart Slots", "Smart Slots now fills a cancelled visit in 3 minutes."), AI[1]!, AI[2]!] });
    seedDraft({ id: "big" });
    const pairs = await WHATS_NEW_EDIT_LOOP.readPairs(ctx, SCOPE, db);
    const enough = (id: string) => WHATS_NEW_EDIT_LOOP.changedEnough(pairs.find((p) => p.id === id)!);
    expect([enough("small"), enough("big")]).toEqual([false, true]);
  });

  it("shows the learner only the changed lines, with the customer and figures out and the product's and brand's names in", async () => {
    seedDraft();
    const pairs = await WHATS_NEW_EDIT_LOOP.readPairs(ctx, SCOPE, db);
    const prepared = await WHATS_NEW_EDIT_LOOP.prepare(ctx, pairs, db);
    expect(prepared.kept).toHaveLength(1);
    const [shown] = prepared.shown;
    expect(shown!.draft).toContain("(1) Smart Slots: Smart Slots now fills a cancelled visit in [figure]");
    expect(shown!.sent).toContain("(1) Smart Slots: [name] [name] asked for it: Smart Slots fills a cancelled visit for you.");
    const both = `${shown!.draft}\n${shown!.sent}`;
    // Unchanged lines, the heading and the pull requests themselves (ticked in or out) never show.
    for (const gone of ["Okafor", "Dental", "Calendar sync", "Faster search", "What's new", "legacy export"]) expect(both, gone).not.toContain(gone);
    expect(prepared.namesSomeone("Thank Okafor Dental by name")).toBe(true);
    expect(prepared.namesSomeone("Name Smart Slots and Acme Studio, never the feature")).toBe(false);
  });

  it("checks a learning's evidence: this brand's approved drafts whose lines a person changed", async () => {
    const a = seedDraft({ approvedAt: at(1) });
    const b = seedDraft({ approvedAt: at(4) });
    const got = await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, b], db);
    expect(got).toMatchObject({ changed: 2, newestAt: at(4) });
    if ("code" in got) throw new Error("expected evidence");
    expect(got.namesSomeone("Okafor asked for it")).toBe(true);
    expect(got.namesSomeone("Say what the reader can now do first")).toBe(false);

    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, "article", [a, b], db)).toEqual({ code: "evidence" });
    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, "wnd_missing"], db)).toEqual({ code: "evidence" });
    const theirs = seedDraft({ tenantId: "ten_B" });
    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, theirs], db)).toEqual({ code: "evidence" });
    const same = seedDraft({ lines: AI });
    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, same], db)).toEqual({ code: "evidence" });
    const open = seedDraft({ status: "draft", approvedAt: null });
    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, open], db)).toEqual({ code: "evidence" });
    // Another brand reads none of Acme's.
    expect(await WHATS_NEW_EDIT_LOOP.readEvidence(other, SCOPE, [a, b], db)).toEqual({ code: "evidence" });
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    reads.brandMap.mockRejectedValueOnce(new Error("map down"));
    await expect(WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, b], db)).rejects.toThrow("map down");
    reads.map.mockRejectedValueOnce(new Error("analysis down"));
    await expect(WHATS_NEW_EDIT_LOOP.readEvidence(ctx, SCOPE, [a, b], db)).rejects.toThrow("analysis down");
  });

  it("still shows a draft whose product is gone since, with that product's words no longer kept and its customer still out", async () => {
    const a = seedDraft({ connectionId: "pcn_gone" });
    const pairs = await WHATS_NEW_EDIT_LOOP.readPairs(ctx, SCOPE, db);
    const prepared = await WHATS_NEW_EDIT_LOOP.prepare(ctx, pairs, db);
    expect(prepared.kept.map((p) => p.id)).toEqual([a]);
    expect(prepared.shown[0]!.sent).not.toContain("Okafor");
    expect(prepared.namesSomeone("Name Smart Slots first")).toBe(true);
  });

  it("says when each of this brand's drafts was approved, and nothing of another's", async () => {
    const a = seedDraft({ approvedAt: at(2) });
    const theirs = seedDraft({ tenantId: "ten_B" });
    expect(await WHATS_NEW_EDIT_LOOP.readAt(ctx, [a, theirs], db)).toEqual([{ id: a, at: at(2) }]);
  });
});

describe("the index the What's new edit loop reads by", () => {
  it("is in firestore.indexes.json: whats_new_drafts by tenant and status, newest approval first", () => {
    const file = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
      indexes: Array<{ collectionGroup: string; queryScope: string; fields: Array<{ fieldPath: string; order?: string }> }>;
    };
    const shape = (i: (typeof file.indexes)[number]) => i.fields.map((f) => `${f.fieldPath}:${f.order}`).join("|");
    const found = file.indexes.filter((i) => i.collectionGroup === "whats_new_drafts" && i.queryScope === "COLLECTION").map(shape);
    expect(found).toContain("tenantId:ASCENDING|status:ASCENDING|approvedAt:DESCENDING");
  });
});
