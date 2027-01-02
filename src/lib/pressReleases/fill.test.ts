import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryFiles, writeSkill } from "@/lib/brandSkills/testing/skills";
import { fillPlanNode } from "@/lib/content/create/fillPlan";
import { readOriginal } from "@/lib/content/create/aiOriginals";
import { mergeOffer } from "@/lib/ideas/offer";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { usageMeterId } from "@/lib/plans/meter";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { approveRelease, keepReleaseNews, saveRelease } from "@/lib/tenant/workspaceContent";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { stillUnsure } from "./checks";
import { rememberAbout, savePressContact } from "./details";
import { fillRelease, reviseRelease, type FillReleaseDeps } from "./fill";
import { isRelease, releaseGraph } from "./kind";
import { releaseDraft } from "./text";
import { releaseWordsOf, type Release } from "./types";

/** Writing a release with AI and keeping it. Only the AI and the search of the brand's knowledge are stood in for. Wrenfold Cycles, its people and its numbers are made up. */

const PLANS = "workspaces/ws_1/content_plans";
const T = "2027-02-01T09:00:00.000Z";
const NEWS = "From Monday our repair van stops in 12 villages with no bike shop. Ida Marsh, our founder, is behind it.";
const admin: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_owner", role: "admin" };
const at = { workspaceId: "ws_1", planId: "plan_1" };
const ANSWER = {
  headline: "Wrenfold Cycles Sends a Repair Van to 12 Villages",
  place: "",
  date: "",
  opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop.",
  blocks: [{ kind: "words", text: "The van is red." }, { kind: "quote", text: "So we're coming to them.", person: "Ida Marsh", role: "founder" }],
  about: "Wrenfold Cycles mends bikes.",
};

let db: FakeFirestore;
const files = memoryFiles();
const model = vi.fn<NonNullable<FillReleaseDeps["model"]>>();
const retrieve = vi.fn<NonNullable<FillReleaseDeps["retrieve"]>>();
const stored = () => ContentPlanSchema.parse(db.raw(PLANS, "plan_1"));
const piece = (plan: ContentPlan = stored()) => plan.graph.nodes.find((n) => isRelease(plan, n))!;
/** Writes the stored plan's release, as its page or Vizzy does. */
const write = (deps: FillReleaseDeps = {}, ctx = admin) => fillRelease(ctx, { workspace: { id: "ws_1" }, plan: stored(), node: piece() }, { db, model, retrieve, now: () => new Date(T), ...deps });
const asked = () => String(model.mock.calls.at(-1)![0]);
const person = (release: Release, over: object = {}) => saveRelease(admin, at, { ...releaseWordsOf(release), ...over }, release.version, { company: "Wrenfold Cycles", language: "en" }, { byPerson: true }, db);
const quoteIn = (release: Release | undefined) => release?.blocks.find((b) => b.kind === "quote");
/** What was counted: what this brand made, and its AI credits. */
const counted = () => {
  const week = sumWeek(db, "ten_wrenfold", loopWeekOf(new Date())) as { c?: Record<string, Record<string, unknown>> };
  const month = new Date().toISOString().slice(0, 7);
  return [week.c?.press_release_write?.press_release_write, (db.raw("usage_meters", usageMeterId("ten_wrenfold", month)) as { actions?: object } | undefined)?.actions];
};
const ONCE = [{ v0: { none: { made: 1 } } }, { press_release: 1 }];

beforeEach(() => {
  for (const on of ["PRESS_RELEASES_ENABLED", "CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED", "USAGE_METER_ENABLED", "PLANS_ENABLED", "AI_CREDITS_ENABLED", "CONTENT_LANGUAGE_ENABLED"]) vi.stubEnv(on, "true");
  db = new FakeFirestore();
  seedBrand(db, "ten_wrenfold", { tenantName: "Wrenfold Cycles" });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  db.seed(PLANS, "plan_1", ContentPlanSchema.parse({ id: "plan_1", tenantId: "ten_wrenfold", workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel: "press_release" }, graph: releaseGraph({ name: "Repair van", spark: NEWS }), createdAt: T, updatedAt: T }));
  model.mockReset().mockResolvedValue(JSON.stringify(ANSWER));
  retrieve.mockReset().mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());

describe("a release written from its news", () => {
  it("is kept as a draft nobody has agreed to or approved, with what made it", async () => {
    const done = await write();
    expect(done).toMatchObject({ ok: true, release: { version: 1, language: "en", headline: ANSWER.headline, about: ANSWER.about, approved: null, unsure: [] } });
    expect(stored()).toMatchObject({ status: "ready", graph: { nodes: [{ status: "generated", warnings: [], made: { kind: "press_release_write", prompt: expect.stringMatching(/^content\.press_release@1#/) }, body: expect.stringContaining("Suggested quote, not agreed yet:") }] } });
    expect(quoteIn(piece().release)).toMatchObject({ person: "Ida Marsh", agreed: null });
    expect(asked()).toContain(NEWS);
    expect(asked()).toContain("Today is 1 February 2027.");
    expect(counted()).toEqual(ONCE);
  });

  it("has its first draft kept beside it, without what a person adds to any release", async () => {
    await write();
    const { original } = (await readOriginal(admin, "plan_1", piece().id, { db }))!;
    expect(original).toMatchObject({ body: releaseDraft(piece().release!), sources: ["brief"], stamp: { purpose: "press_release_write", promptId: "content.press_release" } });
    expect(original.body).not.toMatch(/Add the place|not agreed/);
  });

  it("is written in the brand's language, even over one that wasn't", async () => {
    await write();
    db.seed("tenants", "ten_wrenfold", { ...db.raw("tenants", "ten_wrenfold")!, defaultLocale: "de" });
    expect(await write()).toMatchObject({ ok: true, release: { version: 2, language: "de" } });
    expect(asked()).toContain("German");
  });

  it("goes by what the brand knows, and never by a claim nothing proves", async () => {
    retrieve.mockResolvedValue({ chunks: [{ content: "900 bikes mended." } as never], formatted: "[Source: Price list]\n900 bikes mended by Tom Reyes." });
    const says = (text: string) => model.mockResolvedValueOnce(JSON.stringify({ ...ANSWER, blocks: [{ kind: "words", text }] }));
    says("Tom Reyes has mended 900 bikes and 40 scooters.");
    expect(await write()).toMatchObject({ ok: true, release: { unsure: ["40"] } });
    expect(asked()).toContain("900 bikes mended by Tom Reyes.");
    expect(retrieve.mock.calls[0]![0]).toMatchObject({ ctx: admin, ownerId: "ws_1", queryText: NEWS });
    // What it sells says "100% natural", and nothing proves that yet. Its price is the brand's own.
    for (const on of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED"]) vi.stubEnv(on, "true");
    const offer = mergeOffer(undefined, { what: "100% natural chain oil", price: "£7 a bottle", claims: [{ word: "100% natural", proof: null }] }, { userId: "usr_1", nowIso: T });
    db.seed("campaigns", "oil", { id: "oil", tenantId: "ten_wrenfold", waitlistName: "Chain oil", createdAt: T, idea: { status: "testing", offer } } as never);
    says("The van sells chain oil that is 100% natural, at £7 a bottle.");
    const again = await write();
    // Undo can bring the 40 back, so it stays on the list. Only the 100% is said: the words have no 40 now.
    expect(again).toMatchObject({ ok: true, release: { unsure: ["100%", "40"] } });
    expect(again.ok && stillUnsure(again.release, again.release.unsure).map((n) => n.number)).toEqual(["100%"]);
    expect(asked()).toContain("£7 a bottle");
  });

  it("is told apart from one it couldn't read the brand's ideas for", async () => {
    for (const on of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED"]) vi.stubEnv(on, "true");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "campaigns") throw new Error("down");
      return real(name);
    });
    expect(await write()).toMatchObject({ ok: true, node: { warnings: ["ideas_unread"] } });
    vi.restoreAllMocks();
  });
});

describe("the press contact", () => {
  it("is never told to the AI, and the brand's About ends the release instead of a new one", async () => {
    await savePressContact(admin, { name: "Nell Quill", email: "press@wrenfold.example", phone: "01632 960145" }, db);
    await rememberAbout(admin, "Wrenfold Cycles has mended bikes in Hexley since 2009.", db);
    expect(await write()).toMatchObject({ ok: true, release: { about: "Wrenfold Cycles has mended bikes in Hexley since 2009.", unsure: [] } });
    expect(asked()).toContain("since 2009");
    expect(JSON.stringify([model.mock.calls, retrieve.mock.calls])).not.toMatch(/Nell|press@|01632/);
  });
});

describe("writing one again", () => {
  it("keeps the quote somebody agreed to, its About, its place and its day, and takes the approval off", async () => {
    await write();
    const first = piece().release!;
    const quote = { ...quoteIn(first)!, words: "We're coming to you.", agreed: true };
    await person(first, { place: "Hexley", date: "2027-02-03", about: "We mend bikes.", blocks: [quote] });
    await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
    const agreed = quoteIn(piece().release)!;
    expect(agreed).toMatchObject({ agreed: { by: "usr_owner" } });

    model.mockResolvedValue(JSON.stringify({ ...ANSWER, headline: "Wrenfold Cycles Takes Its Workshop on the Road" }));
    expect(await write()).toMatchObject({ ok: true, release: { version: 3, headline: "Wrenfold Cycles Takes Its Workshop on the Road", place: "Hexley", date: "2027-02-03", about: "We mend bikes.", approved: null } });
    expect(piece().release!.blocks.filter((b) => b.kind === "quote")).toEqual([agreed]);
    expect(asked()).toContain("Q1. Ida Marsh, founder: We're coming to you.");
    expect(piece().status).toBe("generated");
  });

  it("loses nothing somebody saved while the AI was writing", async () => {
    await write();
    const first = piece().release!;
    model.mockImplementationOnce(async () => {
      await person(first, { headline: "Ida's own headline" });
      return JSON.stringify(ANSWER);
    });
    expect(await write()).toMatchObject({ ok: false, status: 409, error: "changed", release: { version: 2, headline: "Ida's own headline" } });
    expect(piece().release).toMatchObject({ version: 2, headline: "Ida's own headline" });
    // Nothing came of the second, so it isn't counted.
    expect(counted()).toEqual(ONCE);
  });
});

describe("changing one the way somebody asked Vizzy to", () => {
  const revise = (change = "Say that the van is red.", ctx = admin) => reviseRelease(ctx, { workspace: { id: "ws_1" }, plan: stored(), node: piece(), stored: piece().release!, change }, { db, model, retrieve, now: () => new Date(T), by: "vizzy", quick: true });
  const answers = (...edits: object[]) => model.mockResolvedValueOnce(JSON.stringify({ edits }));
  const red = { do: "change", part: "headline", text: "Wrenfold Cycles Sends a Red Van to 12 Villages" };
  /** A finished release an admin has approved, with a quote somebody agreed to. */
  const approved = async () => {
    await write();
    const first = piece().release!;
    await person(first, { place: "Hexley", date: "2027-02-03", blocks: [{ ...quoteIn(first)!, agreed: true }] });
    await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
    return piece();
  };

  it("takes the approval off, and leaves the rest as it was: its yes to a quote, its first draft and what made it", async () => {
    const was = await approved();
    const { original } = (await readOriginal(admin, "plan_1", was.id, { db }))!;
    answers(red, { do: "change", part: "B1", text: "Ride more." });
    expect(await revise()).toMatchObject({ ok: true, stays: true, was: { version: 2, approved: { by: "usr_owner" } }, release: { version: 3 } });
    const now = piece();
    expect(now.release).toEqual({ ...was.release, version: 3, headline: red.text, approved: null });
    expect([now.status, now.made, now.warnings]).toEqual(["generated", was.made, was.warnings]);
    expect((await readOriginal(admin, "plan_1", was.id, { db }))!.original).toEqual(original);
    // The AI was asked twice, and it is still one release that was made.
    expect(counted()).toMatchObject([{ v0: { none: { made: 1 } } }, { press_release: 2 }]);
  });

  it("saves and counts nothing when nothing in it changed, so an approval stands", async () => {
    await approved();
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    for (const same of [[], [{ do: "change", part: "headline", text: piece().release!.headline }], [{ do: "remove", part: "B1" }]]) {
      answers(...same);
      expect(await revise()).toMatchObject({ ok: true, release: { version: 2, approved: { by: "usr_owner" } } });
    }
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
    expect(counted()[1]).toEqual({ press_release: 1 });
  });

  it("is made once when it is asked for twice at once", async () => {
    await write();
    const ask = revise;
    model.mockImplementation(async () => JSON.stringify({ edits: [red] }));
    expect(await Promise.all([ask(), ask()])).toMatchObject([{ ok: true, wrote: true }, { ok: true, wrote: false }]);
    expect(piece().release).toMatchObject({ version: 2, headline: red.text });
    expect(counted()[1]).toEqual({ press_release: 2 });
  });

  it("doesn't take off an approval an admin gave meanwhile", async () => {
    await write();
    const first = piece().release!;
    await person(first, { place: "Hexley", date: "2027-02-03", blocks: [{ ...quoteIn(first)!, agreed: true }] });
    for (const ask of [() => revise(), () => write()]) {
      await approveRelease(admin, at, { version: 2, approved: false }, {}, db);
      model.mockImplementationOnce(async () => {
        await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
        return JSON.stringify({ ...ANSWER, edits: [red] });
      });
      expect(await ask()).toMatchObject({ ok: false, status: 409, error: "changed", release: { version: 2, approved: { by: "usr_owner" } } });
      expect(piece()).toMatchObject({ status: "approved", release: { version: 2 } });
    }
  });

  it("goes by the change first, and keeps the language the release is in", async () => {
    await write();
    db.seed("tenants", "ten_wrenfold", { ...db.raw("tenants", "ten_wrenfold")!, defaultLocale: "de" });
    await savePressContact(admin, { name: "Nell Quill", email: "press@wrenfold.example", phone: "01632 960145" }, db);
    answers(red);
    expect(await revise("Say that the van is red.")).toMatchObject({ ok: true, release: { language: "en", headline: red.text } });
    expect(asked()).toContain("<change>\nSay that the van is red.\n</change>");
    expect(asked()).not.toContain("German");
    expect(retrieve.mock.calls.at(-1)![0]).toMatchObject({ ctx: admin, queryText: `Say that the van is red.\n\n${NEWS}` });
    expect(JSON.stringify([model.mock.calls, retrieve.mock.calls])).not.toMatch(/Nell|press@|01632/);
    // What was asked for is no news of the brand's, so it isn't kept.
    expect(stored().scope.spark).toBe(NEWS);
  });

  it("loses nothing somebody saved while the AI was at it", async () => {
    await write();
    const first = piece().release!;
    model.mockImplementationOnce(async () => {
      await person(first, { headline: "Ida's own headline" });
      return JSON.stringify({ edits: [red] });
    });
    expect(await revise()).toMatchObject({ ok: false, status: 409, error: "changed" });
    expect(piece().release).toMatchObject({ version: 2, headline: "Ida's own headline" });
    expect(counted()).toEqual(ONCE);
  });

  it("changes nothing when the AI gives nothing, for a brand that may not, or in another brand's", async () => {
    await write();
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    model.mockResolvedValueOnce("Done.");
    expect(await revise()).toEqual({ ok: false, status: 502, error: "generation_failed" });
    seedBrand(db, "ten_other");
    answers(red);
    expect(await revise(undefined, { ...admin, tenantId: "ten_other" })).toEqual({ ok: false, status: 404, error: "not_found" });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    model.mockClear();
    expect(await revise()).toEqual({ ok: false, status: 403, error: "not_included" });
    expect(model).not.toHaveBeenCalled();
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
    expect(counted()).toEqual(ONCE);
  });
});

describe("the numbers in news Vizzy wrote down", () => {
  const unsure = async (deps: FillReleaseDeps = {}) => {
    const done = await write(deps);
    return done.ok && done.release.unsure;
  };

  /** As Vizzy made it from a chat, with its own words for the news. */
  const byVizzy = () => db.seed(PLANS, "plan_1", { ...stored(), authoredBy: "agent", graph: releaseGraph({ name: "Repair van", spark: NEWS, byAgent: true }) });

  it("are somebody's to look at until they say they're right, however often it is written again", async () => {
    byVizzy();
    expect(await unsure({ by: "vizzy" })).toEqual(["12"]);
    // Pressing Write on the page says nothing about the news.
    expect(await unsure()).toEqual(["12"]);
    await person(piece().release!, { unsure: [] });
    expect(await unsure()).toEqual([]);
  });

  it("are still somebody's to look at once Vizzy has changed something else", async () => {
    byVizzy();
    await write({ by: "vizzy" });
    model.mockResolvedValue(JSON.stringify({ edits: [{ do: "change", part: "B1", text: "The van is green." }] }));
    const done = await reviseRelease(admin, { workspace: { id: "ws_1" }, plan: stored(), node: piece(), stored: piece().release!, change: "The van is green." }, { db, model, retrieve });
    expect(done).toMatchObject({ ok: true, release: { version: 2, unsure: ["12"] } });
  });

  it("count as given once a person has written the news themselves", async () => {
    byVizzy();
    expect(await unsure({ by: "vizzy" })).toEqual(["12"]);
    await keepReleaseNews(admin, at, { news: `${NEWS} Nell Quill drives it.`, base: 1 }, db);
    expect(await unsure()).toEqual([]);
  });

  it("count as given when a person wrote the news in Create, and what Vizzy adds to it doesn't", async () => {
    expect(await unsure({ by: "vizzy" })).toEqual([]);
    model.mockResolvedValue(JSON.stringify({ ...ANSWER, opening: "A van stops in 12 villages on 3 days." }));
    expect(await unsure({ by: "vizzy", asked: "Say it runs on 3 days." })).toEqual(["3"]);
    expect(asked()).toContain(`<news>\n${NEWS}\n\nSay it runs on 3 days.\n</news>`);
  });

  it("have a quote beside them that nobody is known to have said", async () => {
    const put = 'Ida Marsh said "everyone should ride".';
    db.seed(PLANS, "plan_1", { ...stored(), scope: { ...stored().scope, spark: put }, graph: releaseGraph({ name: "Repair van", spark: put, byAgent: true }) });
    model.mockResolvedValue(JSON.stringify({ ...ANSWER, blocks: [{ kind: "words", text: put }] }));
    const says = async () => { await write(); return piece().release!.blocks; };
    expect(await says()).toMatchObject([{ text: `${put} [Check they said this]` }]);
    await keepReleaseNews(admin, at, { news: `${put} She started the van.`, base: 1 }, db);
    expect(await says()).toMatchObject([{ text: put }]);
  });
});

describe("when nothing comes of it", () => {
  it("changes nothing and counts nothing, and says why", async () => {
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    model.mockRejectedValue(new Error("timed out"));
    expect(await write()).toEqual({ ok: false, status: 502, error: "generation_failed" });
    model.mockResolvedValue("Sorry, I can't.");
    expect(await write()).toEqual({ ok: false, status: 502, error: "generation_failed" });
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
    expect(counted()).toEqual([undefined, undefined]);
    expect(await readOriginal(admin, "plan_1", piece().id, { db })).toBeNull();
  });

  it("doesn't ask the AI for a brand that may not, or over words this copy of the app can't read", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await write()).toEqual({ ok: false, status: 403, error: "not_included" });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    const plan = stored();
    db.seed(PLANS, "plan_1", { ...plan, graph: { ...plan.graph, nodes: [{ ...piece(), body: "# Words", status: "generated" }] } });
    expect(await write()).toEqual({ ok: false, status: 409, error: "unreadable" });
    expect(model).not.toHaveBeenCalled();
  });

  it("still writes one when the brand's knowledge can't be searched", async () => {
    retrieve.mockRejectedValue(new Error("down"));
    expect(await write()).toMatchObject({ ok: true });
  });

  it("finds nothing in another brand's workflow", async () => {
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    seedBrand(db, "ten_other");
    expect(await write({}, { ...admin, tenantId: "ten_other" })).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
  });
});

describe("the skills a brand keeps for articles", () => {
  const pick = vi.fn(async () => JSON.stringify({ pieces: [{ piece: 1, skills: [1] }] }));
  beforeEach(() => {
    for (const on of ["BRAND_SKILLS_ENABLED", "BRAND_SKILLS_WRITERS_ENABLED"]) vi.stubEnv(on, "true");
  });

  it("are followed, and the release says which", async () => {
    const skillId = await writeSkill(admin, { name: "House style", jobs: ["articles"], instructions: "Say bike, never cycle." }, { db, files });
    await writeSkill(admin, { name: "Posts", jobs: ["posts"], instructions: "Be brief." }, { db, files });
    await write({ skills: { generate: pick as never } });
    expect(asked()).toContain("Say bike, never cycle.");
    expect(asked()).not.toContain("Be brief.");
    expect(piece().skills).toMatchObject({ used: [{ skillId, name: "House style" }] });
    expect((await readOriginal(admin, "plan_1", piece().id, { db }))!.original).toMatchObject({ sources: ["brief", "brand_skill"], skills: [{ skillId, version: 1 }] });
    // Somebody says it isn't for this one while it is written again.
    const plan = stored();
    plan.graph.nodes[0]!.skills!.not = [skillId];
    model.mockImplementationOnce(async () => (db.seed(PLANS, "plan_1", plan), JSON.stringify(ANSWER)));
    await write({ skills: { generate: pick as never } });
    expect(piece().skills).toMatchObject({ used: [{ skillId }], not: [skillId] });
    await write({ skills: { generate: pick as never } });
    expect(asked()).not.toContain("Say bike, never cycle.");
    expect(piece().skills).toMatchObject({ used: [], not: [skillId] });
  });
});

describe("the time the AI has", () => {
  /** What a second try has left, after a first that took no time at all. */
  const given = async (deps: FillReleaseDeps) => (model.mockResolvedValueOnce(""), await write(deps), model.mock.calls.at(-1)![1]!.timeoutMs);
  const near = (most: number) => (ms: number) => ms <= most && ms > most - 5_000;

  it("is less when a chat is waiting than when somebody is on the page, and never past a deadline", async () => {
    expect(await given({})).toSatisfy(near(100_000));
    expect(await given({ quick: true })).toSatisfy(near(60_000));
    expect(await given({ deadlineMs: Date.now() + 30_000 })).toSatisfy(near(27_000));
  });
});

describe("the writer every piece of a workflow has", () => {
  it("hands a release over, in its parts", async () => {
    expect(await fillPlanNode(admin, { workspace: { id: "ws_1" }, plan: stored(), nodeId: piece().id }, { db, model, retrieve } as never)).toMatchObject({ ok: true, node: { release: { version: 1, headline: ANSWER.headline } } });
  });
});
