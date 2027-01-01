import { beforeEach, describe, expect, it } from "vitest";
import { carouselOf, type CarouselWords } from "@/lib/carousel/types";
import { ContentGraphSchema, ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";
import { createContentPlan, keepCarouselFiles, saveCarousel, updateContentPlan } from "./workspaceContent";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TenantContext } from "./types";

const PATH = "workspaces/ws_1/content_plans";
const T = "2020-01-01T00:00:00.000Z";
const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const post = { workspaceId: "ws_1", planId: "plan_1", nodeId: "n1" };
const node = { id: "n1", type: "spoke" as const, channel: "linkedin", role: "LinkedIn Post", position: { x: 0, y: 0 }, body: "Words.", status: "generated" as const };
const planOf = (nodes: object[]) =>
  ContentPlanSchema.parse({ id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T });

/** One of each kind with everything it can hold, as they were stored in December 2026. Never change it: brands have these. */
const cut = { picture: "ba_1", area: { x: 10, y: 20, width: 600, height: 400 }, ring: { x: 30, y: 40, width: 50, height: 60 }, fade: true, side: "right" };
const SAVED = {
  version: 7,
  title: "How Acme Bakery sells out by ten",
  slides: [
    { kind: "cover", id: "a", tone: "light", corner: "", alt: "The order list", headline: "Sold out\nby *ten*", line: "Every day.", note: "Acme is made up.", cut },
    { kind: "screens", id: "b", headline: "Two lists", line: "One a day", note: "", cuts: [cut, { picture: "ba_2", area: cut.area }] },
    { kind: "phone", id: "c", headline: "On the way in", cut },
    {
      kind: "numbers", id: "d", title: "Day 1", line: "So far",
      figures: [{ value: "436", label: "Loaves\nbaked", source: "The till" }],
      chart: { title: "A month", bars: [{ label: "Jan", value: 5, display: "5k", partial: true }, { label: "Feb", value: 0 }], source: "The till" },
      footLeft: "acme.example", footRight: "1 Feb",
    },
    { kind: "words", id: "e", headline: "Three rules", line: "Ours", points: ["Bake less", "Bake twice"], note: "" },
    { kind: "close", id: "f", headline: "Come by", line: "From six", ask: "Order ahead", more: { title: "Hiring", line: "Two bakers" }, footLeft: "Acme", footRight: "acme.example" },
  ],
  firstComment: "Order at acme.example",
};
const FILES = { key: "k1", pdf: "one.pdf", slides: ["one.png", "two.png"] };
const words = (headline: string): CarouselWords => ({ title: "Bread", slides: [{ kind: "words", id: "a", headline, points: [] }] });

let db: FakeFirestore;
const seed = (...nodes: object[]) => db.seed(PATH, "plan_1", planOf(nodes));
const nodes = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes;
const save = (said: CarouselWords, base: number, who = A, where: Partial<typeof post> = {}) => saveCarousel(who, { ...post, ...where }, said, base, db);
const headlineOf = (n: ContentNode) => (carouselOf(n)?.slides[0] as { headline: string }).headline;

beforeEach(() => {
  db = new FakeFirestore();
});

describe("a carousel through every other save of its workflow", () => {
  it("still opens as it was stored", () => {
    expect(planOf([{ ...node, carousel: SAVED }]).graph.nodes[0]!.carousel).toEqual(SAVED);
  });

  it("stays as stored when a canvas Save leaves it out, changes it or makes one up", async () => {
    seed({ ...node, carousel: SAVED }, { ...node, id: "n2" }, { ...node, id: "n3", carousel: SAVED });
    const sent = [{ ...node, body: "My words." }, { ...node, id: "n2", carousel: SAVED }, { ...node, id: "n3", carousel: { ...SAVED, version: 8, slides: [] } }];
    await updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: sent, edges: [] }) }, db);
    expect(nodes().map((n) => [n.body, n.carousel])).toEqual([["My words.", SAVED], ["Words.", undefined], ["Words.", SAVED]]);
  });

  it("comes back with a post somebody else took off the canvas, without the files that went with it", async () => {
    seed({ ...node, id: "n2" });
    await updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: [{ ...node, carousel: SAVED, carouselFiles: FILES }, { ...node, id: "n2" }], edges: [] }) }, db);
    expect(nodes().map((n) => [n.id, n.carousel, n.carouselFiles])).toEqual([[node.id, SAVED, undefined], ["n2", undefined, undefined]]);
  });

  it("isn't approved by a canvas that was opened before its slides changed", async () => {
    const approve = async (seen: object) => {
      await updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: [{ ...node, status: "approved", ...seen }], edges: [] }) }, db);
      return nodes()[0]!.status;
    };
    const older = { ...SAVED, version: SAVED.version - 1 };
    seed({ ...node, status: "generated", carousel: SAVED });
    expect([await approve({ carousel: older }), await approve({})]).toEqual(["generated", "generated"]);
    expect(await approve({ carousel: SAVED })).toBe("approved");
    // One that is approved already stays so, whatever the canvas has seen.
    expect(await approve({ carousel: older })).toBe("approved");
    // And a post without slides is approved as ever.
    seed({ ...node, status: "generated" });
    expect(await approve({})).toBe("approved");
  });

  it("isn't approved on another channel, where nobody sees it, and needs a look when it comes back", async () => {
    const saveAs = async (more: object) => {
      await updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: [{ ...node, ...more }], edges: [] }) }, db);
      return [nodes()[0]!.channel, nodes()[0]!.status];
    };
    seed({ ...node, status: "generated", carousel: SAVED });
    // Its words are what goes out on X, so an old canvas may approve those.
    expect(await saveAs({ channel: "x", status: "approved" })).toEqual(["x", "approved"]);
    expect(await saveAs({ status: "approved", carousel: SAVED })).toEqual(["linkedin", "generated"]);
    expect(await saveAs({ status: "approved", carousel: SAVED })).toEqual(["linkedin", "approved"]);
    // With no slides left there is nothing to look at.
    seed({ ...node, channel: "x", status: "approved", carousel: { ...SAVED, slides: [] } });
    expect(await saveAs({ status: "approved" })).toEqual(["linkedin", "approved"]);
  });

  it("isn't taken from whoever makes a workflow", async () => {
    const made = await createContentPlan(A, "ws_1", planOf([{ ...node, carousel: SAVED, carouselFiles: FILES }]), db);
    expect(made.graph.nodes[0]).not.toHaveProperty("carousel");
    expect(made.graph.nodes[0]).not.toHaveProperty("carouselFiles");
  });

  it("keeps its files too: a Save can't drop them, or name others", async () => {
    seed({ ...node, carousel: SAVED, carouselFiles: FILES }, { ...node, id: "n2" });
    const sent = [node, { ...node, id: "n2", carouselFiles: FILES }];
    await updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes: sent, edges: [] }) }, db);
    expect(nodes().map((n) => n.carouselFiles)).toEqual([FILES, undefined]);
  });

  it("never costs the workflow when this copy can't read it", () => {
    const [read] = planOf([{ ...node, carousel: { ...SAVED, slides: [{ kind: "poster" }] } }]).graph.nodes;
    expect([read!.body, read!.carousel]).toEqual(["Words.", undefined]);
  });
});

describe("saving a carousel", () => {
  it("counts its versions, and touches nothing but its own post", async () => {
    seed(node, { ...node, id: "n2", carousel: SAVED });
    expect(await save(words("One"), 0)).toMatchObject({ ok: true, carousel: { version: 1 } });
    const second = await save(words("Two"), 1);
    expect(second).toMatchObject({ ok: true, carousel: { version: 2 } });
    const [mine, other] = nodes();
    expect(mine).toMatchObject({ ...node, carousel: { ...words("Two"), version: 2 } });
    expect(other).toMatchObject({ carousel: SAVED });
    // What the caller goes on with is what was stored.
    expect(second.ok && second.plan.graph.nodes).toEqual([mine, other]);
  });

  it("never writes over somebody else's: the second one gets the first one's back", async () => {
    seed(node);
    await save(words("One"), 0);
    const both = await Promise.all([save(words("Ada's"), 1), save(words("Ben's"), 1)]);
    const won = both.find((r) => r.ok)!;
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: "changed", carousel: won.ok && won.carousel });
    expect(nodes()[0]!.carousel).toEqual(won.ok && won.carousel);
  });

  it("sees one that got in while it was saving", async () => {
    seed(node);
    db.onBeforeCommit = async () => void (await save(words("Ada's"), 0));
    expect(await save(words("Ben's"), 0)).toMatchObject({ ok: false, error: "changed", carousel: { version: 1 } });
    expect(headlineOf(nodes()[0]!)).toBe("Ada's");
  });

  it("isn't told somebody else changed it when only its own answer was lost", async () => {
    seed(node);
    db.answerLost = () => {};
    expect(await save(words("One"), 0)).toMatchObject({ ok: true, carousel: { version: 1 } });
    // The browser didn't hear back, and sends it again.
    expect(await save(words("One"), 0)).toMatchObject({ ok: true, carousel: { version: 1 } });
  });

  it("takes the post's approval back when something changed, and only then", async () => {
    seed({ ...node, status: "approved", carousel: { ...words("One"), version: 1 } }, { ...node, id: "n2", status: "empty", body: "" });
    await save(words("One"), 1);
    expect(nodes()[0]).toMatchObject({ status: "approved", carousel: { version: 1 } });
    await save(words("Two"), 1);
    await save(words("Two"), 0, A, { nodeId: "n2" });
    expect(nodes().map((n) => n.status)).toEqual(["generated", "empty"]);
  });

  it("lets go of the files that show it as it was, and only when something changed", async () => {
    seed({ ...node, carousel: { ...words("One"), version: 1 }, carouselFiles: FILES });
    expect(await save(words("One"), 1)).not.toHaveProperty("old");
    expect(nodes()[0]!.carouselFiles).toEqual(FILES);
    expect(await save(words("Two"), 1)).toMatchObject({ ok: true, old: FILES });
    expect(nodes()[0]).not.toHaveProperty("carouselFiles");
  });

  it("can be taken away, and an older copy can't bring it back", async () => {
    seed({ ...node, carousel: { ...words("One"), version: 1 } });
    expect(await save({ title: "", slides: [] }, 1)).toMatchObject({ ok: true, carousel: { version: 2 } });
    expect(carouselOf(nodes()[0]!)).toBeNull();
    expect(await save(words("One, edited"), 1)).toMatchObject({ ok: false, error: "changed", carousel: { version: 2, slides: [] } });
    expect(await save(words("A new one"), 2)).toMatchObject({ ok: true, carousel: { version: 3 } });
  });

  it("is for the brand's own LinkedIn posts", async () => {
    seed(node, { ...node, id: "x", channel: "x" });
    const before = db.raw(PATH, "plan_1");
    expect(await save(words("One"), 0, A, { nodeId: "x" })).toEqual({ ok: false, error: "not_linkedin" });
    expect(await save(words("One"), 0, A, { nodeId: "gone" })).toEqual({ ok: false, error: "not_found" });
    expect(await save(words("One"), 0, A, { planId: "gone" })).toEqual({ ok: false, error: "not_found" });
    expect(await save(words("One"), 0, { ...A, tenantId: "ten_B" })).toEqual({ ok: false, error: "not_found" });
    expect(db.raw(PATH, "plan_1")).toEqual(before);
  });

  it("leaves the post alone when the caller's own reason holds for it as it's stored, not as it was read", async () => {
    seed(node);
    const unless = ({ status }: ContentNode) => status === "approved";
    expect(await saveCarousel(A, post, words("One"), 0, db, { unless })).toMatchObject({ ok: true, carousel: { version: 1 } });
    db.onBeforeCommit = async () => void (await db.collection(PATH).doc("plan_1").update({ "graph.nodes": [{ ...nodes()[0]!, status: "approved" }] }));
    expect(await saveCarousel(A, post, words("Two"), 1, db, { unless })).toEqual({ ok: false, error: "locked" });
    expect(nodes()[0]).toMatchObject({ status: "approved", carousel: { version: 1 } });
  });

  it("says so when the workflow has no room left for it, rather than failing at the database", async () => {
    seed(node, ...Array.from({ length: 39 }, (_, i) => ({ ...node, id: `full${i}`, body: "x".repeat(20_000) })));
    expect(await save(words("Fits"), 0)).toMatchObject({ ok: true });
    seed(node, ...Array.from({ length: 41 }, (_, i) => ({ ...node, id: `full${i}`, body: "x".repeat(20_000) })));
    expect(await save(words("Too much"), 0)).toEqual({ ok: false, error: "too_big" });
    expect(nodes()[0]).not.toHaveProperty("carousel");
  });
});

describe("keeping the files made of a carousel", () => {
  const keep = (files = FILES, version = 1, who = A) => keepCarouselFiles(who, post, files, version, db);
  const again = { key: "k2", pdf: "new.pdf", slides: ["new.png"] };

  it("puts them beside it, without counting as an edit, and says which nobody needs now", async () => {
    seed({ ...node, status: "approved", carousel: { ...words("One"), version: 1 } });
    expect(await keep()).toEqual({ files: FILES, spare: null });
    expect(await keep(again)).toEqual({ files: again, spare: FILES });
    expect(nodes()[0]).toMatchObject({ status: "approved", carousel: { version: 1 }, carouselFiles: again });
    expect(ContentPlanSchema.parse(db.raw(PATH, "plan_1")).updatedAt).toBe(T);
  });

  it("keeps the first of two made at once, and never names files it keeps as spare", async () => {
    seed({ ...node, carousel: { ...words("One"), version: 1 }, carouselFiles: FILES });
    const twin = { ...FILES, pdf: "twin.pdf", slides: ["twin.png"] };
    expect(await keep(twin)).toEqual({ files: FILES, spare: twin });
    expect(await keep()).toEqual({ files: FILES, spare: null });
  });

  it("doesn't keep files of a carousel that has changed since, or of another brand", async () => {
    seed({ ...node, carousel: { ...words("One"), version: 2 } }, { ...node, id: "n2" });
    const before = db.raw(PATH, "plan_1");
    expect(await keep()).toBeNull();
    expect(await keep(FILES, 2, { ...A, tenantId: "ten_B" })).toBeNull();
    expect(await keepCarouselFiles(A, { ...post, nodeId: "n2" }, FILES, 1, db)).toBeNull();
    expect(await keepCarouselFiles(A, { ...post, planId: "gone" }, FILES, 1, db)).toBeNull();
    expect(db.raw(PATH, "plan_1")).toEqual(before);
  });
});
