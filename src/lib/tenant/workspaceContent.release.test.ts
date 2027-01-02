import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { releaseWordsOf, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import { PieceSkillsSchema } from "@/lib/types/brandSkill";
import { ContentGraphSchema, ContentPlanSchema } from "@/lib/types/contentPlan";
import { approveRelease, createContentPlan, keepReleaseNews, saveRelease, setNotForPiece, updateContentPlan, updateContentPlanNode } from "./workspaceContent";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TenantContext } from "./types";

/** A press release's versions, its quotes' ticks and its approval. Wrenfold Cycles and its people are made up. */

const PATH = "workspaces/ws_1/content_plans";
const T = "2027-02-01T09:00:00.000Z";
const admin: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_owner", role: "admin" };
const member: TenantContext = { ...admin, userId: "usr_member", role: "member" };
const vizzy: TenantContext = { ...admin, source: "agent" };
const at = { workspaceId: "ws_1", planId: "plan_1" };
const brand = { company: "Wrenfold Cycles", language: "en" };
const clock = (day: string) => ({ now: () => new Date(`${day}T09:00:00.000Z`) });

/** Without the list of numbers to look at, which then stays as it is. */
const words: ReleaseWords = { ...releaseWordsOf(wrenfold()), unsure: undefined };
const withQuote = (over: Partial<Extract<ReleaseWords["blocks"][number], { kind: "quote" }>>): ReleaseWords => ({ ...words, blocks: [{ ...(words.blocks[0] as Extract<ReleaseWords["blocks"][number], { kind: "quote" }>), ...over }] });

let db: FakeFirestore;
const planOf = (over: object = {}) =>
  ContentPlanSchema.parse({ id: "plan_1", tenantId: "ten_wrenfold", workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "press_release" }, graph: releaseGraph({ name: "Repair van", spark: "" }), createdAt: T, updatedAt: T, ...over });
const piece = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes[0]!;
/** As a person saves it from its page. */
const save = (said: ReleaseWords, base: number, who = member, day = "2027-02-01") => saveRelease(who, at, said, base, brand, { byPerson: true, ...clock(day) }, db);
const quoteOf = (release: Release | undefined) => release?.blocks.find((b) => b.kind === "quote");

beforeEach(() => {
  db = new FakeFirestore();
  db.seed(PATH, "plan_1", planOf());
});

describe("saving a press release", () => {
  it("counts its versions, and keeps its words as text beside its parts", async () => {
    expect(await save(words, 0)).toMatchObject({ ok: true, release: { version: 1, language: "en", company: "Wrenfold Cycles", approved: null } });
    expect(piece()).toMatchObject({ status: "generated", release: { version: 1 }, body: expect.stringContaining("HEXLEY, 3 February 2027. From Monday") });
    expect(await save({ ...words, place: "Ashby" }, 1)).toMatchObject({ ok: true, release: { version: 2, place: "Ashby" } });
  });

  it("never lets one person write over another", async () => {
    await save(words, 0);
    // Both opened version 1. Ida saves first.
    await save({ ...words, headline: "Ida's" }, 1);
    expect(await save({ ...words, headline: "Sam's" }, 1)).toMatchObject({ ok: false, error: "changed", release: { version: 2, headline: "Ida's" } });
    expect(piece().release).toMatchObject({ version: 2, headline: "Ida's" });
    // Two people opening a new one at once are the same.
    db.seed(PATH, "plan_1", planOf());
    await save({ ...words, headline: "Ida's" }, 0);
    expect(await save({ ...words, headline: "Sam's" }, 0)).toMatchObject({ ok: false, error: "changed", release: { version: 1, headline: "Ida's" } });
  });

  it("takes a save whose answer was lost as done, and doesn't count it again", async () => {
    await save(words, 0);
    expect(await save(words, 0)).toMatchObject({ ok: true, release: { version: 1 } });
    await approveRelease(admin, at, { version: 1, approved: true }, {}, db);
    // The same words sent again change nothing, so they don't take the approval off.
    expect(await save(words, 1)).toMatchObject({ ok: true, release: { version: 1, approved: { by: "usr_owner" } } });
    expect(piece().status).toBe("approved");
  });

  it("takes the approval off with any change, whoever makes it", async () => {
    const changes: ReleaseWords[] = [{ ...words, headline: "Shorter" }, { ...words, date: "2027-02-04" }, { ...words, about: "" }, { ...words, blocks: [...words.blocks].reverse() }, withQuote({ agreed: false }), withQuote({ role: "co-founder" })];
    for (const change of changes) {
      db.seed(PATH, "plan_1", planOf());
      await save(words, 0);
      expect(await approveRelease(admin, at, { version: 1, approved: true }, {}, db)).toMatchObject({ ok: true });
      expect(await save(change, 1, admin)).toMatchObject({ ok: true, release: { version: 2, approved: null } });
      expect(piece().status).toBe("generated");
    }
  });

  it("stays in the language it was started in, and goes by the brand's name as it is now", async () => {
    await saveRelease(member, at, words, 0, { company: "Wrenfold Cycles", language: "de" }, { unsure: [], approved: null }, db);
    const renamed = await saveRelease(member, at, { ...words, place: "Ashby" }, 1, { company: "Wrenfold", language: "en" }, { unsure: [], approved: null }, db);
    expect(renamed).toMatchObject({ ok: true, release: { language: "de", company: "Wrenfold" } });
    expect(piece().body).toContain("## Über Wrenfold");
  });

  it("is empty again once its words are taken out", async () => {
    await save(words, 0);
    await save({ ...words, headline: "", opening: "", blocks: [] }, 1);
    expect(piece()).toMatchObject({ status: "empty", body: "", release: { version: 2, place: "Hexley" } });
  });

  it("is refused when it is too long to keep, and for a workflow that isn't one", async () => {
    const long = { ...words, blocks: Array.from({ length: 8 }, (_, i) => ({ kind: "words" as const, id: `w${i}`, text: "x".repeat(2900) })) };
    expect(await save(long, 0)).toEqual({ ok: false, error: "too_long" });
    db.seed(PATH, "plan_1", planOf({ topology: { hubChannel: "newsletter" } }));
    expect(await save(words, 0)).toEqual({ ok: false, error: "not_a_release" });
    expect(piece()).toMatchObject({ body: "", status: "empty" });
  });

  it("is never written over when this copy of the app can't read its parts", async () => {
    await save(words, 0);
    const raw = structuredClone(db.raw(PATH, "plan_1")) as { graph: { nodes: [{ release: { blocks: object[] } }] } };
    raw.graph.nodes[0].release.blocks.push({ kind: "picture", id: "p1" });
    db.seed(PATH, "plan_1", raw as never);
    expect(piece().release).toBeUndefined();
    expect(await save({ ...words, headline: "New" }, 0)).toEqual({ ok: false, error: "unreadable" });
    expect(await updateContentPlanNode(admin, "ws_1", "plan_1", "hub_release", { brief: "Other news.", made: { unstamped: "person_wrote" } }, db)).toBeNull();
    expect(await setNotForPiece(admin, { ...at, nodeId: "hub_release" }, "bs_1", db)).toBe(false);
    expect(db.raw(PATH, "plan_1")).toEqual(raw);
    // A new name for its workflow is kept, and not one part goes with it.
    await updateContentPlan(admin, "ws_1", "plan_1", { name: "Van", graph: ContentGraphSchema.parse({ nodes: [], edges: [] }) }, db);
    expect(db.raw(PATH, "plan_1")).toMatchObject({ name: "Van", graph: raw.graph });
  });

  it("is never written over either when there are parts it can't read and no words yet", async () => {
    await save({ ...words, headline: "", opening: "", blocks: [] }, 0);
    const raw = structuredClone(db.raw(PATH, "plan_1")) as { graph: { nodes: [{ body: string; release: { blocks: object[] } }] } };
    raw.graph.nodes[0].release.blocks.push({ kind: "picture", id: "p1" });
    db.seed(PATH, "plan_1", raw as never);
    expect([raw.graph.nodes[0].body, piece().release]).toEqual(["", undefined]);
    expect(await save(words, 0)).toEqual({ ok: false, error: "unreadable" });
    expect(await keepReleaseNews(member, at, { news: "Other news.", base: 0 }, db)).toEqual({ ok: false, error: "unreadable" });
    expect(await updateContentPlanNode(admin, "ws_1", "plan_1", "hub_release", { brief: "Other news.", made: { unstamped: "person_wrote" } }, db)).toBeNull();
    expect(await setNotForPiece(admin, { ...at, nodeId: "hub_release" }, "bs_1", db)).toBe(false);
    expect(db.raw(PATH, "plan_1")).toEqual(raw);
  });

  it("finds nothing in another brand", async () => {
    await save(words, 0);
    const before = structuredClone(db.raw(PATH, "plan_1"));
    const other = { ...admin, tenantId: "ten_other" };
    expect(await save({ ...words, headline: "Mine" }, 1, other)).toEqual({ ok: false, error: "not_found" });
    expect(await approveRelease(other, at, { version: 1, approved: true }, {}, db)).toEqual({ ok: false, error: "not_found" });
    expect(db.raw(PATH, "plan_1")).toEqual(before);
  });
});

describe("a release an AI wrote whole", () => {
  const made = { made: "m1.press_release_write.0.n", kind: "press_release_write", scope: "press_release_write", v: 0, arm: "none", items: [], prompt: null, tokens: { rules: 0, examples: 0 }, at: T } as const;
  const skills = PieceSkillsSchema.parse({ used: [{ skillId: "bs_1", version: 1, name: "House style" }], from: "x" });
  const byAi = (said: ReleaseWords, base: number, over: object = {}, language = "en") => saveRelease(member, at, said, base, { ...brand, language }, { unsure: [], approved: null, drafted: { news: "The van stops in Hexley.", newsBy: undefined, made: { ...made, items: [] }, skills, warnings: [], ...over } }, db);
  beforeEach(() => vi.stubEnv("LOOPS_ENABLED", "true"));
  afterEach(() => vi.unstubAllEnvs());

  it("says on its piece what made it, what it followed and what it was written without", async () => {
    await byAi(words, 0, { warnings: ["ideas_unread"] });
    expect(piece()).toMatchObject({ made: { kind: "press_release_write" }, skills: { used: [{ skillId: "bs_1" }] }, warnings: ["ideas_unread"] });
    // Somebody's own change leaves all of that, and the next one the AI writes takes it over.
    await save({ ...words, headline: "Shorter" }, 1);
    expect(piece()).toMatchObject({ made: { kind: "press_release_write" }, warnings: ["ideas_unread"] });
    await byAi(words, 2, { skills: null });
    expect(piece()).toMatchObject({ warnings: [], skills: { used: [{ skillId: "bs_1" }] } });
  });

  it("is kept with the news it was written from, when two people press Write at once", async () => {
    const news = () => { const { scope, graph } = ContentPlanSchema.parse(db.raw(PATH, "plan_1")); return [scope.spark, graph.nodes[0]!.brief]; };
    for (const typed of ["Ida's news.", "Sam's news."]) expect(await keepReleaseNews(member, at, { news: typed, base: 0 }, db)).toMatchObject({ ok: true });
    expect(await byAi(words, 0, { news: "Ida's news." })).toMatchObject({ ok: true, plan: { scope: { spark: "Ida's news." } } });
    expect(await byAi({ ...words, headline: "Sam's" }, 0, { news: "Sam's news." })).toMatchObject({ ok: false, error: "changed" });
    expect(news()).toEqual(["Ida's news.", "Ida's news."]);
    // Somebody's own change to the words is no news.
    await save({ ...words, headline: "Shorter" }, 1);
    expect(news()).toEqual(["Ida's news.", "Ida's news."]);
    // With Vizzy's news back, it is still Vizzy's.
    await byAi(words, 2, { news: "Vizzy's news.", newsBy: "agent" });
    expect([...news(), piece().newsBy]).toEqual(["Vizzy's news.", "Vizzy's news.", "agent"]);
    await byAi({ ...words, headline: "Anew" }, 3, { news: "Ida's news." });
    expect(piece()).not.toHaveProperty("newsBy");
  });

  it("is in the brand's language as it is now, and keeps what somebody said isn't for it", async () => {
    await save(words, 0);
    db.seed(PATH, "plan_1", planOf({ graph: { nodes: [{ ...piece(), skills: { not: ["bs_2"] } }], edges: [] } }));
    await byAi(words, 1, {}, "de");
    expect(piece()).toMatchObject({ release: { version: 2, language: "de" }, skills: { used: [{ skillId: "bs_1" }], not: ["bs_2"] } });
  });
});

describe("an approval an admin gives while somebody types", () => {
  const typed = (approved: { at: string } | null | undefined, over: Partial<ReleaseWords> = { headline: "Mine" }) => saveRelease(member, at, { ...words, ...over }, 1, brand, { byPerson: true, approved }, db);
  const news = (approved: { at: string } | null | undefined) => keepReleaseNews(member, at, { news: "Other news.", base: 1, approved }, db);
  beforeEach(async () => {
    await save(words, 0);
    await approveRelease(admin, at, { version: 1, approved: true }, clock("2027-02-02"), db);
  });

  it("stands until they have seen it, and nothing they typed goes over it", async () => {
    const before = structuredClone(db.raw(PATH, "plan_1"));
    // They saw none, or an earlier one that was taken back since.
    for (const saw of [null, { at: T }]) for (const save of [typed, news]) expect(await save(saw)).toMatchObject({ ok: false, error: "changed", release: { version: 1, approved: { by: "usr_owner" } } });
    expect(db.raw(PATH, "plan_1")).toEqual(before);
  });

  it("goes with a change by somebody who has, and by a page that can't say", async () => {
    const before = structuredClone(db.raw(PATH, "plan_1")) as never;
    for (const saw of [{ at: piece().release!.approved!.at }, undefined]) {
      db.seed(PATH, "plan_1", before);
      expect(await news(saw)).toMatchObject({ ok: true, node: { release: { approved: { by: "usr_owner" } } } });
      expect(await typed(saw)).toMatchObject({ ok: true, release: { version: 2, headline: "Mine", approved: null } });
    }
  });

  it("stands while no word changes, whatever they saw", async () => {
    expect(await typed(null, { unsure: [] })).toMatchObject({ ok: true, release: { version: 1, approved: { by: "usr_owner" } } });
    // Saying that a number is right, too.
    const plan = ContentPlanSchema.parse(db.raw(PATH, "plan_1"));
    db.seed(PATH, "plan_1", planOf({ graph: { ...plan.graph, nodes: [{ ...piece(), release: { ...piece().release!, unsure: ["35"] } }] } }));
    expect(await typed(null, { unsure: [] })).toMatchObject({ ok: true, release: { version: 2, unsure: [], approved: { by: "usr_owner" } } });
  });
});

describe("an approval an admin gives while an AI writes", () => {
  const byAi = (headline: string, approved: Release["approved"]) => saveRelease(member, at, { ...words, headline }, 1, brand, { unsure: [], approved }, db);
  it("stands, and the AI's words aren't kept", async () => {
    await save(words, 0);
    await approveRelease(admin, at, { version: 1, approved: true }, clock("2027-02-02"), db);
    const before = structuredClone(db.raw(PATH, "plan_1"));
    expect(await byAi("The AI's", null)).toMatchObject({ ok: false, error: "changed", release: { version: 1, approved: { by: "usr_owner" } } });
    // Taken back and given again meanwhile, it is a new one.
    expect(await byAi("The AI's", { by: "usr_owner", at: "2027-02-01T09:00:00.000Z" })).toMatchObject({ ok: false, error: "changed" });
    expect(db.raw(PATH, "plan_1")).toEqual(before);
  });

  it("goes when it was there before the AI began, as with any change", async () => {
    await save(words, 0);
    await approveRelease(admin, at, { version: 1, approved: true }, {}, db);
    expect(await byAi("The AI's", piece().release!.approved)).toMatchObject({ ok: true, release: { version: 2, headline: "The AI's", approved: null } });
    await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
    await approveRelease(admin, at, { version: 2, approved: false }, {}, db);
    expect(await saveRelease(member, at, words, 2, brand, { unsure: [], approved: { at: T } }, db)).toMatchObject({ ok: true });
  });
});

describe("its workflow", () => {
  const status = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).status;
  it("is ready once the release has words, and no sooner", async () => {
    for (const before of ["draft", "generating"]) {
      db.seed(PATH, "plan_1", planOf({ status: before }));
      await save({ ...words, headline: "", opening: "", blocks: [] }, 0);
      expect(status()).toBe(before);
      await save(words, 1);
      expect(status()).toBe("ready");
    }
  });
});

describe("what a release is about", () => {
  const NEWS = "The van stops in Hexley. ".repeat(120).trim();
  const keep = (news: string, base: number, who = member) => keepReleaseNews(who, at, { news, base }, db);
  const plan = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1"));

  it("is kept whole, and changes no word of the release or its approval", async () => {
    await save(words, 0);
    await approveRelease(admin, at, { version: 1, approved: true }, {}, db);
    const before = piece();
    expect(await keep(NEWS, 1)).toMatchObject({ ok: true, plan: { scope: { spark: NEWS } }, node: { id: before.id } });
    expect(plan().scope.spark).toBe(NEWS);
    expect(piece()).toEqual({ ...before, brief: NEWS.slice(0, 2000) });
  });

  it("is left alone when it is the same, or somebody saved the release since", async () => {
    await keep(NEWS, 0);
    const before = structuredClone(db.raw(PATH, "plan_1"));
    expect(await keep(NEWS, 0)).toMatchObject({ ok: true });
    expect(db.raw(PATH, "plan_1")).toEqual(before);
    await save(words, 0);
    expect(await keep("Other news.", 0)).toMatchObject({ ok: false, error: "changed", release: { version: 1 } });
    expect(plan().scope.spark).toBe(NEWS);
  });

  it("is Vizzy's for as long as nobody writes it, and no longer", async () => {
    const made = await createContentPlan(admin, "ws_1", planOf({ graph: undefined, scope: { spark: "The van stops in Hexley." }, authoredBy: "agent" }), db);
    db.seed(PATH, "plan_1", { ...made, id: "plan_1" } as never);
    expect(piece().newsBy).toBe("agent");
    // Pressing Write with nothing changed makes it nobody's own words.
    await keep("The van stops in Hexley.", 0);
    expect(piece().newsBy).toBe("agent");
    await keep("The van stops in Hexley and Ashby.", 0);
    expect(piece()).not.toHaveProperty("newsBy");
    // So is an angle that was suggested to somebody in Create, which they left as it was (intake.ts).
    const suggested = { graph: releaseGraph({ name: "Repair van", spark: "The van stops in Hexley.", byAgent: true }), scope: { spark: "The van stops in Hexley." } };
    expect((await createContentPlan(admin, "ws_1", planOf(suggested), db)).graph.nodes[0]).toMatchObject({ newsBy: "agent", status: "empty" });
    // A person's own in Create, and in a canvas save, can't be made Vizzy's.
    expect((await createContentPlan(admin, "ws_1", planOf({ graph: undefined, scope: { spark: "The van stops in Hexley." } }), db)).graph.nodes[0]).not.toHaveProperty("newsBy");
  });

  it("finds nothing in another brand, or in a workflow that isn't a release", async () => {
    expect(await keep(NEWS, 0, { ...member, tenantId: "ten_other" })).toEqual({ ok: false, error: "not_found" });
    db.seed(PATH, "plan_1", planOf({ topology: { hubChannel: "newsletter" } }));
    expect(await keep(NEWS, 0)).toEqual({ ok: false, error: "not_a_release" });
    expect(plan().scope.spark).toBe("");
  });
});

describe("a quote's tick", () => {
  it("names who gave it and when, and stays with the words it was given for", async () => {
    await save(words, 0);
    const given = { by: "usr_member", at: "2027-02-01T09:00:00.000Z" };
    expect(quoteOf(piece().release)).toMatchObject({ agreed: given });
    // Somebody else changes another part: the tick is still the first one.
    expect(await save({ ...withQuote({}), headline: "Shorter" }, 1, admin, "2027-02-02")).toMatchObject({ ok: true });
    expect(quoteOf(piece().release)).toMatchObject({ agreed: given });
  });

  it("is a new one when the words, the person or what they do are new", async () => {
    await save(words, 0);
    await save(withQuote({ words: "We're coming to them." }), 1, admin, "2027-02-02");
    expect(quoteOf(piece().release)).toMatchObject({ agreed: { by: "usr_owner", at: "2027-02-02T09:00:00.000Z" } });
    await save(withQuote({ words: "We're coming to them.", person: "Sam Oduya" }), 2, member, "2027-02-03");
    expect(quoteOf(piece().release)).toMatchObject({ agreed: { by: "usr_member", at: "2027-02-03T09:00:00.000Z" } });
    await save(withQuote({ words: "We're coming to them.", person: "Sam Oduya", role: "mechanic" }), 3, admin, "2027-02-04");
    expect(quoteOf(piece().release)).toMatchObject({ agreed: { by: "usr_owner", at: "2027-02-04T09:00:00.000Z" } });
    await save(withQuote({ words: "We're coming to them.", person: "Sam Oduya", role: "mechanic", agreed: false }), 4);
    expect(quoteOf(piece().release)).toMatchObject({ agreed: null });
  });

  it("needs words and somebody to have said them", async () => {
    for (const nothing of [{ words: "" }, { person: "" }]) {
      db.seed(PATH, "plan_1", planOf());
      await save(withQuote(nothing), 0);
      expect(quoteOf(piece().release)).toMatchObject({ agreed: null });
    }
  });

  it("is never Vizzy's or the AI's to give, and they can't keep one on other words", async () => {
    const asVizzy = (said: ReleaseWords, base: number) => saveRelease(vizzy, at, said, base, brand, { byPerson: true }, db);
    const asWriter = (said: ReleaseWords, base: number) => saveRelease(member, at, said, base, brand, { unsure: [], approved: null }, db);
    for (const writes of [asVizzy, asWriter]) {
      db.seed(PATH, "plan_1", planOf());
      await writes(words, 0);
      expect(quoteOf(piece().release)).toMatchObject({ agreed: null });
      await save(words, 1);
      await writes({ ...words, headline: "Shorter" }, 2);
      expect(quoteOf(piece().release)).toMatchObject({ agreed: { by: "usr_member" } });
      await writes({ ...withQuote({ words: "Mine." }), headline: "Shorter" }, 3);
      expect(quoteOf(piece().release)).toMatchObject({ words: "Mine.", agreed: null });
      await save({ ...words, headline: "Shorter" }, 4);
      await writes({ ...withQuote({ role: "former founder" }), headline: "Shorter" }, 5);
      expect(quoteOf(piece().release)).toMatchObject({ role: "former founder", agreed: null });
    }
  });
});

describe("a number nobody gave", () => {
  const unsure = () => piece().release!.unsure;
  const byAi = (said: ReleaseWords, base: number, numbers: string[]) => saveRelease(member, at, said, base, brand, { unsure: numbers, approved: null }, db);

  it("is on the list until somebody says it's right", async () => {
    await byAi(words, 0, ["12", "35"]);
    await save({ ...words, headline: "Shorter" }, 1);
    expect(unsure()).toEqual(["12", "35"]);
    // Somebody takes its sentence out, and then brings it back with Undo.
    await save({ ...words, opening: "From Monday, a repair van stops in villages that have no bike shop." }, 2);
    await save(words, 3);
    expect(unsure()).toEqual(["12", "35"]);
    await save({ ...words, unsure: ["12"] }, 4);
    expect(unsure()).toEqual(["12"]);
    // Undo takes that back too.
    await save({ ...words, unsure: ["12", "35"] }, 5);
    expect([unsure(), piece().release!.version]).toEqual([["12", "35"], 6]);
  });

  it("can be settled after an approval, which stands only while no word changes", async () => {
    const settled = async (also: Partial<ReleaseWords>, company = brand.company) => {
      db.seed(PATH, "plan_1", planOf());
      await save(words, 0);
      await byAi({ ...words, place: "Ashby" }, 1, ["35"]);
      await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
      await saveRelease(member, at, { ...words, place: "Ashby", unsure: [], ...also }, 2, { ...brand, company }, { byPerson: true }, db);
      const { status, release } = piece();
      return [status, release!.approved?.by, release!.unsure, release!.version];
    };
    expect(await settled({})).toEqual(["approved", "usr_owner", [], 3]);
    expect(await settled({ headline: "Shorter" })).toEqual(["generated", undefined, [], 3]);
    // The headings say the brand's name, so its new one is a change too.
    expect(await settled({}, "Wrenfold")).toEqual(["generated", undefined, [], 3]);
  });

  it("is never the AI's or Vizzy's to settle", async () => {
    await byAi(words, 0, ["35"]);
    await saveRelease(vizzy, at, { ...words, headline: "Shorter", unsure: [] }, 1, brand, { byPerson: true }, db);
    expect(unsure()).toEqual(["35"]);
    await byAi({ ...words, unsure: [] }, 2, ["35"]);
    expect([unsure(), piece().release!.version]).toEqual([["35"], 3]);
  });

  it("doesn't keep Approve off: a person may know better", async () => {
    await save(words, 0);
    await byAi({ ...words, headline: "Shorter" }, 1, ["35"]);
    expect(await approveRelease(admin, at, { version: 2, approved: true }, {}, db)).toMatchObject({ ok: true });
  });
});

describe("approving a press release", () => {
  it("is an admin's, signed in, for the version they read", async () => {
    await save(words, 0);
    for (const who of [member, vizzy, { ...admin, source: "system" as const }, { ...admin, source: "work_key" as const }, { ...admin, role: undefined }]) {
      expect(await approveRelease(who, at, { version: 1, approved: true }, {}, db)).toEqual({ ok: false, error: "forbidden" });
    }
    await save({ ...words, place: "Ashby" }, 1);
    expect(await approveRelease(admin, at, { version: 1, approved: true }, {}, db)).toMatchObject({ ok: false, error: "changed", release: { version: 2 } });
    expect(piece().status).toBe("generated");
    expect(await approveRelease(admin, at, { version: 2, approved: true }, clock("2027-02-02"), db)).toMatchObject({ ok: true, release: { version: 2, approved: { by: "usr_owner", at: "2027-02-02T09:00:00.000Z" } } });
    expect(piece().status).toBe("approved");
    // Pressed twice, it is still the first approval.
    expect(await approveRelease({ ...admin, userId: "usr_second" }, at, { version: 2, approved: true }, {}, db)).toMatchObject({ ok: true, release: { approved: { by: "usr_owner" } } });
    expect(await approveRelease(admin, at, { version: 2, approved: false }, {}, db)).toMatchObject({ ok: true, release: { version: 2, approved: null } });
    expect(piece().status).toBe("generated");
  });

  it("waits for every part, every quote's yes and every gap", async () => {
    const unfinished: [ReleaseWords, string][] = [
      [{ ...words, headline: "" }, "Add a headline."],
      [{ ...words, place: "" }, "Add the place."],
      [{ ...words, date: "" }, "Add the date."],
      [{ ...words, opening: "" }, "Write the first paragraph."],
      [withQuote({ agreed: false }), "Ida Marsh hasn't agreed to this quote yet."],
      [withQuote({ person: "" }), "Add who said this."],
      [{ ...words, opening: "It costs [Add the price]." }, "Fill in “[Add the price]”, or take out its square brackets."],
    ];
    for (const [said, missing] of unfinished) {
      db.seed(PATH, "plan_1", planOf());
      await save(said, 0);
      expect(await approveRelease(admin, at, { version: 1, approved: true }, {}, db)).toEqual({ ok: false, error: "not_ready", missing: [missing] });
      expect(piece().status).toBe("generated");
    }
    db.seed(PATH, "plan_1", planOf());
    expect(await approveRelease(admin, at, { version: 1, approved: true }, {}, db)).toMatchObject({ ok: false, error: "not_ready" });
  });
});

describe("a press release through every other write", () => {
  it("keeps its piece whole through a canvas save, whatever is sent", async () => {
    await save(words, 0);
    const before = piece();
    const sent = [{ ...before, status: "approved", body: "Mine.", release: { ...before.release!, approved: { by: "me", at: T } } }, { ...before, id: "n2", type: "spoke", channel: "x" }];
    for (const nodes of [sent, []]) {
      await updateContentPlan(admin, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes, edges: [] }), name: "Van", status: "ready" }, db);
      expect(ContentPlanSchema.parse(db.raw(PATH, "plan_1"))).toMatchObject({ name: "Van", status: "ready", graph: { nodes: [before], edges: [] } });
    }
  });

  it("keeps its words and its approval through a write to its piece, which may change the rest", async () => {
    await save(words, 0);
    const before = piece();
    await updateContentPlanNode(admin, "ws_1", "plan_1", before.id, { body: "Mine.", status: "approved", brief: "The van's second month.", made: { unstamped: "person_wrote" } }, db);
    expect(piece()).toEqual({ ...before, brief: "The van's second month." });
  });

  it("can't be put into another workflow, or into a new one", async () => {
    const release = wrenfold();
    const plain = { id: "hub", type: "hub" as const, channel: "newsletter", role: "Hub", position: { x: 0, y: 0 }, body: "News." };
    db.seed(PATH, "plan_1", planOf({ topology: {}, graph: { nodes: [plain], edges: [] } }));
    await updateContentPlan(admin, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: [{ ...plain, release }, { ...plain, id: "n2", release }], edges: [] }) }, db);
    expect(ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes.map((n) => n.release)).toEqual([undefined, undefined]);
    const made = await createContentPlan(admin, "ws_1", planOf({ topology: {}, graph: { nodes: [{ ...plain, release }], edges: [] } }), db);
    expect(made.graph.nodes[0]).not.toHaveProperty("release");
  });

  it("has its one piece from the start, whoever makes it, and laying it out again changes nothing", async () => {
    const graph = releaseGraph({ name: "Repair van", spark: "The van stops in Hexley." });
    for (const sent of [{}, { graph: { nodes: [{ ...graph.nodes[0]!, body: "Mine.", status: "approved", release: wrenfold() }], edges: [] } }]) {
      const made = await createContentPlan(admin, "ws_1", planOf({ graph: undefined, scope: { spark: "The van stops in Hexley." }, ...sent }), db);
      expect(made.graph).toEqual(graph);
      await updateContentPlan(admin, "ws_1", made.id, { graph, status: "generating" }, db);
      expect(await saveRelease(member, { ...at, planId: made.id }, words, 0, brand, { byPerson: true }, db)).toMatchObject({ ok: true, plan: { status: "ready" }, release: { version: 1 } });
    }
  });
});
