import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const brandMap = vi.hoisted(() => ({
  read: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: {
      rev: 2,
      identity: { name: "Acme", category: "clinic scheduling", avoid: [{ term: "the app", useInstead: "Acme Studio" }] },
      names: [{ name: "Acme Studio", aliases: ["Studio"] }],
      subjects: [{ name: "no shows" }],
    },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: brandMap.read }));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { aiOriginalId, type AiOriginalDoc } from "@/lib/types/aiOriginal";
import { ARTICLE_EDIT_LOOP } from "./article";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import type { ArticlePair } from "./article";

/**
 * Articles as an edit loop (Work task 55): the blog articles YouGrow drafted that Acme's team
 * changed before approving them, newest pair first, cleaned before any model sees them. The
 * customer and the author are made up.
 */

const TENANT = "ten_A";
const WS = "ws_1";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "uid_9" };
const T = "2027-01-10T10:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();

const DRAFT = "# Clinic scheduling\n\nClinics lose time every week, and clinic owners know it.\n\n## Why it matters\n\nClinics lose 12% of their slots to no shows.\n\nKeep this paragraph.";
const APPROVED =
  "# Clinic scheduling\n\nClinics lose time every week, and clinic owners know it.\n\n## Why it matters\n\nWhen Priya Ramos ran her clinic she lost a slot a day, and Acme Studio fills them now, says Sam Lee.\n\nKeep this paragraph.";

let db: FakeFirestore;

function seedPlan(id: string, author: string, tenantId = TENANT) {
  db.seed(
    `workspaces/${WS}/content_plans`,
    id,
    ContentPlanSchema.parse({
      id,
      tenantId,
      workspaceId: WS,
      name: "P",
      strategy: { objective: "product_launch" },
      scope: {},
      knowledge: {},
      topology: {},
      graph: { nodes: [], edges: [] },
      blog: { author },
      createdAt: T,
      updatedAt: T,
    }),
  );
}

function seedOriginal(
  planId: string,
  over: { tenantId?: string; nodeType?: AiOriginalDoc["nodeType"]; channel?: string; purpose?: string; wordsChanged?: number; pairedAt?: string | null; final?: string } = {},
): string {
  const id = aiOriginalId(planId, "hub");
  const pairedAt = over.pairedAt === undefined ? at(1) : over.pairedAt;
  const stamp = { purpose: over.purpose ?? "blog_write", promptId: "content.blog_draft", promptVersion: 4, templateHash: "abc123abc123", model: "gemini", repaired: false };
  const copy = { body: DRAFT, at: T, by: "person" as const, userId: "uid_1", stamp, sources: [] };
  db.seed("ai_originals", id, {
    id,
    tenantId: over.tenantId ?? TENANT,
    planId,
    workspaceId: WS,
    nodeId: "hub",
    nodeType: over.nodeType ?? "hub",
    channel: over.channel ?? "blog",
    original: copy,
    regenerations: 0,
    pairs: [
      {
        original: copy,
        final: { body: over.final ?? APPROVED, at: pairedAt ?? at(1), userId: "uid_1" },
        trigger: "approve",
        measures: { wordsChanged: over.wordsChanged ?? 20 },
      },
    ],
    ...(pairedAt ? { articlePairedAt: pairedAt } : {}),
    updatedAt: pairedAt ?? T,
  });
  return id;
}

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  vi.stubEnv("BLOG_EDITS_LEARNING_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the article edit loop", () => {
  it("is found by its scope and its kind", () => {
    expect(editLoopOfScope("article")).toBe(ARTICLE_EDIT_LOOP);
    expect(editLoopOfKind("blog_write")).toBe(ARTICLE_EDIT_LOOP);
    expect(ARTICLE_EDIT_LOOP.scopes).toEqual(["article"]);
  });

  it("is on only with kept drafts, the loops and its own switch all on", () => {
    expect(ARTICLE_EDIT_LOOP.isOn()).toBe(true);
    expect(editLoopsOn()).toContain(ARTICLE_EDIT_LOOP);
    for (const sw of ["CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED", "BLOG_EDITS_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "1");
      expect(ARTICLE_EDIT_LOOP.isOn(), sw).toBe(false);
      expect(editLoopsOn(), sw).not.toContain(ARTICLE_EDIT_LOOP);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads only this brand's changed blog articles YouGrow wrote, newest pair first", async () => {
    const older = seedOriginal("plan_old", { pairedAt: at(1) });
    const newer = seedOriginal("plan_new", { pairedAt: at(3) });
    seedOriginal("plan_post", { nodeType: "spoke", channel: "linkedin" });
    seedOriginal("plan_other_purpose", { purpose: "content_angle" });
    seedOriginal("plan_as_written", { wordsChanged: 0 });
    seedOriginal("plan_theirs", { tenantId: "ten_B" });
    // A pair kept before articlePairedAt shipped isn't on the index, so it isn't read.
    seedOriginal("plan_before", { pairedAt: null });
    const got = await ARTICLE_EDIT_LOOP.readPairs(ctx, "article", db);
    expect(got.map((p) => p.id)).toEqual([newer, older]);
    expect(got[0]).toMatchObject({ planId: "plan_new", workspaceId: WS, original: DRAFT, final: APPROVED, wordsChanged: 20, at: at(3) });
    expect(await ARTICLE_EDIT_LOOP.readPairs(ctx, "intro.email", db)).toEqual([]);
  });

  it("counts an article as changed enough only past the smallest change, with a passage to show", async () => {
    seedOriginal("plan_a", { wordsChanged: 2 });
    seedOriginal("plan_b", { wordsChanged: 20 });
    seedOriginal("plan_c", { wordsChanged: 20, final: DRAFT });
    const pairs = await ARTICLE_EDIT_LOOP.readPairs(ctx, "article", db);
    const enough = (planId: string) => ARTICLE_EDIT_LOOP.changedEnough(pairs.find((p) => p.planId === planId)!);
    expect([enough("plan_a"), enough("plan_b"), enough("plan_c")]).toEqual([false, true, false]);
  });

  it("shows the learner only the changed passages, with the author and the customer out and the brand's names in", async () => {
    seedPlan("plan_a", "Sam Lee");
    seedOriginal("plan_a");
    // A pair whose plan is gone has no known author, so it is left out.
    seedOriginal("plan_gone");
    const pairs = await ARTICLE_EDIT_LOOP.readPairs(ctx, "article", db);
    const prepared = await ARTICLE_EDIT_LOOP.prepare(ctx, pairs, db);
    expect(prepared.kept.map((p: ArticlePair) => p.planId)).toEqual(["plan_a"]);
    const [shown] = prepared.shown;
    expect(shown!.draft).toContain("(1) ");
    expect(shown!.draft).toContain("[figure]");
    expect(shown!.sent).toContain("Acme Studio");
    expect(shown!.sent).toContain("[person]");
    expect(shown!.sent).toContain("[name]");
    for (const gone of ["Priya", "Ramos", "Sam", "Keep this paragraph", "clinic owners"]) expect(`${shown!.draft}\n${shown!.sent}`, gone).not.toContain(gone);
    expect(prepared.namesSomeone("Quote Priya first")).toBe(true);
    expect(prepared.namesSomeone("Sam opens every article")).toBe(true);
    expect(prepared.namesSomeone("Say Acme Studio, never the app")).toBe(false);
  });

  it("checks a learning's evidence: this brand's changed articles, their plans still there", async () => {
    seedPlan("plan_a", "Sam Lee");
    seedPlan("plan_b", "Sam Lee");
    const a = seedOriginal("plan_a", { pairedAt: at(1) });
    const b = seedOriginal("plan_b", { pairedAt: at(4) });
    const got = await ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, b], db);
    expect(got).toMatchObject({ changed: 2, newestAt: at(4) });
    if ("code" in got) throw new Error("expected evidence");
    expect(got.namesSomeone("Lee writes it")).toBe(true);
    expect(got.namesSomeone("Lead with the clinic's own problem")).toBe(false);

    expect(await ARTICLE_EDIT_LOOP.readEvidence(ctx, "intro.email", [a, b], db)).toEqual({ code: "evidence" });
    expect(await ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, "ao_missing_hub"], db)).toEqual({ code: "evidence" });
    seedPlan("plan_theirs", "Sam Lee", "ten_B");
    const theirs = seedOriginal("plan_theirs", { tenantId: "ten_B" });
    expect(await ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, theirs], db)).toEqual({ code: "evidence" });
    seedPlan("plan_same", "Sam Lee");
    const same = seedOriginal("plan_same", { wordsChanged: 0 });
    expect(await ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, same], db)).toEqual({ code: "evidence" });
    const gone = seedOriginal("plan_gone");
    expect(await ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, gone], db)).toEqual({ code: "evidence" });
    // Another brand reads none of Acme's.
    expect(await ARTICLE_EDIT_LOOP.readEvidence(other, "article", [a, b], db)).toEqual({ code: "evidence" });
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    brandMap.read.mockRejectedValueOnce(new Error("down"));
    await expect(ARTICLE_EDIT_LOOP.readEvidence(ctx, "article", [a, b], db)).rejects.toThrow("down");
  });

  it("says when each of this brand's articles was approved, and nothing of another's", async () => {
    const a = seedOriginal("plan_a", { pairedAt: at(2) });
    const theirs = seedOriginal("plan_theirs", { tenantId: "ten_B" });
    expect(await ARTICLE_EDIT_LOOP.readAt(ctx, [a, theirs], db)).toEqual([{ id: a, at: at(2) }]);
  });
});

describe("the index the article edit loop reads by", () => {
  it("is in firestore.indexes.json: ai_originals by tenant, newest pair first", () => {
    const file = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
      indexes: Array<{ collectionGroup: string; queryScope: string; fields: Array<{ fieldPath: string; order?: string }> }>;
    };
    const shape = (i: (typeof file.indexes)[number]) => i.fields.map((f) => `${f.fieldPath}:${f.order}`).join("|");
    const found = file.indexes.filter((i) => i.collectionGroup === "ai_originals" && i.queryScope === "COLLECTION").map(shape);
    expect(found).toContain("tenantId:ASCENDING|articlePairedAt:DESCENDING");
  });
});
