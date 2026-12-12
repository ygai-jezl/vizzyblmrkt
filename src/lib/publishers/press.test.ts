import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SIM } from "@/lib/competitors/planning";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogBriefSchema, BlogPressSchema } from "@/lib/types/contentPlan";
import { parsePublisherArticle, publisherArticleId } from "@/lib/types/publisher";
import { indexPublisherArticle } from "./articleIndex";
import { MAX_PRESS_FETCHES, NO_PRESS, PRESS_SIM, briefWithPress, checkPressSources, figureTokens, isPress, namedCompetitor, originalMeta, pagesToRead, pressOn, saysTheSame, sentenceWith, sentencesOf, usablePress, type PressArticle, type PressDeps } from "./press";

/**
 * The press in the article (PUBLISHER_SOURCES_ENABLED), on made-up publishers writing about knees for
 * a made-up physio clinic: which articles answer the question, their points, and which figures become
 * sources (only originals, read and holding the figure), with what was left out and why.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = () => new Date("2026-12-04T09:00:00Z");
const QUESTION = "Why does my knee click when I squat?";

const RW = { id: "pub_aaaaaaaaaaaa", name: "Runners Weekly", site: "runners-weekly.example" };
const CT = { id: "pub_bbbbbbbbbbbb", name: "Clinic Times", site: "clinic-times.example" };
const KC = { id: "pub_cccccccccccc", name: "Knee Co Journal", site: "kneeco.example" };
const GONE = { id: "pub_dddddddddddd", name: "Old Desk", site: "old-desk.example" };

const stat = (figure: string, over: Record<string, unknown> = {}) => ({ figure, about: `share of knees in the ${figure} study`, quote: `We found ${figure} of knees click.`, theirOwn: false, source: null, ...over });
const named = (figure: string, url: string, over: Record<string, unknown> = {}) => stat(figure, { source: { url, domain: new URL(url).hostname }, ...over });

const RESEARCH = "https://research.example.org/knees-2026";
const ORIGINAL_HTML = `<html><head><title>Knee sounds study</title><meta property="og:site_name" content="Example Research"><meta property="article:published_time" content="2026-06-01T00:00:00Z"></head><body><h1>Knee sounds</h1><p>We followed 400 adults for a year.</p><p>Of them, 62% of people with clicking knees reported no pain at all.</p></body></html>`;

/** Each site's answers: robots.txt and pages. Anything not listed answers 404. */
function sites(extra: Record<string, { status: number; body: string; type?: string }> = {}) {
  const answers: Record<string, { status: number; body: string; type?: string }> = {
    [RESEARCH]: { status: 200, body: ORIGINAL_HTML, type: "text/html" },
    "https://research.example.org/other": { status: 200, body: "<html><body><p>Nothing about figures here at all.</p></body></html>", type: "text/html" },
    "https://blocked.example.net/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /\n", type: "text/plain" },
    "https://blocked.example.net/study": { status: 200, body: "<p>12% of knees click.</p>", type: "text/html" },
    "https://down.example.com/report": { status: 500, body: "" },
    ...extra,
  };
  const fetched: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    fetched.push(url);
    const a = answers[url];
    return new Response(a?.body ?? "", { status: a?.status ?? 404, headers: { "content-type": a?.type ?? "text/plain" } });
  });
  return { fetch, fetched };
}

let db: FakeFirestore;
let index: MemorySearchIndex;
/** Text about knees sits at [1, 0]; anything else at [0, 1]. */
const embedSearch = vi.fn(async (items: Array<{ content: string }>) => items.map((i) => (/knee/i.test(i.content) ? [1, 0] : [0, 1])));
/** Every point its own meaning, so only points in the same words are one. */
const embed = vi.fn(async (items: unknown[]) => items.map((_, i) => Array.from({ length: 40 }, (_x, j) => (j === i ? 1 : 0))));

function on() {
  for (const k of ["COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "SEARCH_INDEX_ENABLED", "SEARCH_FAMILY_INDEX_ENABLED"]) vi.stubEnv(k, "true");
}

async function article(ctx: TenantContext, pub: { id: string; name: string; site: string }, hash: string, over: Record<string, unknown>) {
  const id = publisherArticleId(pub.id, hash);
  const record = {
    tenantId: ctx.tenantId,
    publisherId: pub.id,
    hash,
    day: "2026-11-20",
    url: `https://www.${pub.site}/knees/${hash.slice(0, 4)}`,
    title: "Why knees click",
    status: "read",
    readMonth: "2026-11",
    publishedAt: "2026-11-20",
    summary: "Knee clicking explained.",
    question: "Why do knees click?",
    angle: "Clicking knees are mostly harmless.",
    points: [],
    stats: [],
    ...over,
  };
  db.seed("publisher_articles", id, record);
  await indexPublisherArticle(ctx, pub, { id, title: String(record.title), summary: String(record.summary), question: String(record.question), angle: String(record.angle) }, { search: index.storeFor(ctx), embedSearch: embedSearch as never });
  return id;
}

function seedPublishers() {
  for (const p of [RW, CT, KC]) db.seed("publishers", p.id, { tenantId: "ten_A", name: p.name, address: `https://www.${p.site}/`, site: p.site, status: "watching", reader: "direct", createdAt: "2026-11-01T00:00:00Z" });
  db.seed("competitors", "cmp_heelclinic01", { tenantId: "ten_A", name: "Heel Clinic", site: "heelclinic.example", website: "https://www.heelclinic.example", status: "watching", createdAt: "2026-11-01T00:00:00Z" });
  db.seed("competitors", "cmp_kneeco000001", { tenantId: "ten_A", name: "Knee Co", site: "kneeco.example", website: "https://kneeco.example", status: "watching", createdAt: "2026-11-01T00:00:00Z" });
}

const deps = (over: Partial<PressDeps> = {}): PressDeps => ({ db, search: index.storeFor(A), embedSearch: embedSearch as never, embed: embed as never, now: NOW, canUse: async () => true, ...over });

beforeEach(() => {
  db = new FakeFirestore();
  index = new MemorySearchIndex();
  embedSearch.mockClear();
  embed.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what the press says on a question (PUBLISHER_SOURCES_ENABLED)", () => {
  it("answers at the cut-off competitor articles answer at, on brand search", () => {
    expect(PRESS_SIM).toBe(MIN_SIM);
  });

  it("is off unless the switch and the ones it needs are on: nothing is looked at or fetched", async () => {
    const { fetch } = sites();
    vi.stubEnv("PUBLISHER_SOURCES_ENABLED", "true");
    expect(await pressOn(A, QUESTION, deps({ fetch: fetch as never }))).toBeNull();
    on();
    vi.stubEnv("PUBLISHER_SOURCES_ENABLED", "");
    expect(await pressOn(A, QUESTION, deps({ fetch: fetch as never }))).toBeNull();
    expect(embedSearch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("gives nothing from publishers to a brand without publisher articles", async () => {
    on();
    seedPublishers();
    await article(A, RW, "0123456789abcdef", { points: ["Clicking without pain is usually harmless"] });
    embedSearch.mockClear();
    const { fetch } = sites();
    expect(await pressOn(A, QUESTION, deps({ canUse: async () => false, fetch: fetch as never }))).toBe(NO_PRESS);
    expect(embedSearch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps their points and pages, and as sources only the originals: their own research, or the page they name holding the figure", async () => {
    on();
    seedPublishers();
    await article(A, RW, "0123456789abcdef", {
      points: ["Clicking without pain is usually harmless", "Strengthen the quads first"],
      stats: [
        stat("38%", { theirOwn: true, quote: "In our reader survey, 38% of runners said their knees click." }),
        named("62%", RESEARCH, { about: "people with clicking knees who reported no pain" }),
        named("45%", "https://research.example.org/other"),
        named("12%", "https://blocked.example.net/study"),
        named("20%", "https://www.heelclinic.example/blog/knees"),
        named("30%", "https://www.youtube.com/watch?v=knee"),
        stat("15%"),
        named("70%", "https://down.example.com/report"),
      ],
    });
    await article(A, CT, "1123456789abcdef", { title: "Knee noise, explained", points: ["Clicking without pain is usually harmless"] });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetch, fetched } = sites();
    const press = await pressOn(A, QUESTION, deps({ fetch: fetch as never }));
    expect(isPress(press)).toBe(true);
    if (!isPress(press)) return;
    expect(BlogPressSchema.parse(press)).toEqual(press);
    // Points in our words, the same point once with every publisher that makes it.
    expect(press.points).toEqual([
      { text: "Clicking without pain is usually harmless", by: ["Runners Weekly", "Clinic Times"] },
      { text: "Strengthen the quads first", by: ["Runners Weekly"] },
    ]);
    expect(press.pages.map((p) => `${p.publisher}: ${p.title}`).sort()).toEqual(["Clinic Times: Knee noise, explained", "Runners Weekly: Why knees click"]);
    // Their own research keeps their article; a named page is kept only with the figure on it, and its own sentence is the fact.
    expect(press.sources).toEqual([
      {
        url: "https://www.runners-weekly.example/knees/0123",
        title: "Why knees click",
        publisher: "Runners Weekly",
        year: 2026,
        fact: "In our reader survey, 38% of runners said their knees click.",
        figure: "38%",
        kind: "their_own",
        via: { publisher: "Runners Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" },
      },
      {
        url: RESEARCH,
        title: "Knee sounds study",
        publisher: "Example Research",
        year: 2026,
        fact: "Of them, 62% of people with clicking knees reported no pain at all.",
        figure: "62%",
        kind: "named",
        via: { publisher: "Runners Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" },
      },
    ]);
    // Everything else is left out with why; a figure with neither research of its own nor a page named isn't a source at all.
    expect(press.leftOut.map((l) => [l.figure, l.reason, l.domain, l.name])).toEqual([
      ["20%", "competitor", "heelclinic.example", "Heel Clinic"],
      ["30%", "platform", "youtube.com", ""],
      ["45%", "not_on_page", "research.example.org", ""],
      ["12%", "not_read", "blocked.example.net", ""],
      ["70%", "not_read", "down.example.com", ""],
    ]);
    expect(press.leftOut.some((l) => l.figure === "15%")).toBe(false);
    // A competitor's or a platform's page is never fetched, nor a page robots.txt keeps us from.
    expect(fetched.some((u) => u.includes("heelclinic") || u.includes("youtube"))).toBe(false);
    expect(fetched).toContain("https://blocked.example.net/robots.txt");
    expect(fetched).not.toContain("https://blocked.example.net/study");
    expect(press.at).toBe("2026-12-04T09:00:00.000Z");
  });

  it("uses nothing from a publisher whose site is a competitor's, and says so", async () => {
    on();
    seedPublishers();
    await article(A, KC, "2123456789abcdef", { points: ["Wear a knee brace"], stats: [stat("50%", { theirOwn: true })] });
    const { fetch } = sites();
    const press = await pressOn(A, QUESTION, deps({ fetch: fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.points).toEqual([]);
    expect(press.pages).toEqual([]);
    expect(press.sources).toEqual([]);
    expect(press.leftOut).toEqual([{ figure: "", via: "Knee Co Journal", url: "https://www.kneeco.example/knees/2123", domain: "kneeco.example", reason: "competitor_publisher", name: "Knee Co" }]);
  });

  it("reads at most a few pages a look, and leaves the rest out as not checked", async () => {
    on();
    seedPublishers();
    const urls = Array.from({ length: MAX_PRESS_FETCHES + 2 }, (_, i) => `https://study${i}.example.org/knees`);
    // The first two pages don't hold their figure, so all six pages read are needed.
    const extra = Object.fromEntries(urls.map((u, i) => [u, { status: 200, body: `<p>In the study, ${i < 2 ? 90 : 40 + i}% of knees clicked.</p>`, type: "text/html" }]));
    await article(A, RW, "3123456789abcdef", { stats: urls.map((u, i) => named(`${40 + i}%`, u)) });
    const { fetch, fetched } = sites(extra);
    const press = await pressOn(A, QUESTION, deps({ fetch: fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual(urls.slice(0, MAX_PRESS_FETCHES));
    expect(press.sources.map((s) => s.figure)).toEqual(["42%", "43%", "44%", "45%"]);
    expect(press.leftOut.map((l) => l.reason)).toEqual(["not_on_page", "not_on_page", "not_checked", "not_checked"]);
  });

  it("says why for every figure not kept: a page that gave two, an address it can't cite, enough already", async () => {
    on();
    seedPublishers();
    const own = (n: number) => stat(`${n}%`, { theirOwn: true, quote: `In our survey, ${n}% of runners said their knees click.` });
    const odd = "https://research.example.org/it's-knees";
    // Nearest first, by hash: two of the first article's three figures, then an address no brief can hold, then more.
    await article(A, RW, "1000000000000000", { stats: [own(10), own(11), own(12)] });
    await article(A, RW, "2000000000000000", { stats: [named("62%", odd, { about: "people with clicking knees who reported no pain" })] });
    await article(A, RW, "3000000000000000", { stats: [own(20), own(21), own(22)] });
    await article(A, RW, "4000000000000000", { stats: [own(30), own(31)] });
    await article(A, RW, "5000000000000000", { stats: [own(40)] });
    const { fetch } = sites({ [odd]: { status: 200, body: ORIGINAL_HTML, type: "text/html" } });
    const press = await pressOn(A, QUESTION, deps({ fetch: fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources.map((x) => x.figure)).toEqual(["10%", "11%", "20%", "21%", "30%", "31%"]);
    expect(press.leftOut.map((l) => [l.figure, l.reason])).toEqual([
      ["12%", "page_full"],
      ["62%", "address"],
      ["22%", "page_full"],
      ["40%", "enough"],
    ]);
    expect(press).not.toHaveProperty("leftOutMore");
  });

  it("lists at most 12 figures left out, and says how many more", async () => {
    on();
    seedPublishers();
    await article(A, RW, "d123456789abcdef", { stats: Array.from({ length: 15 }, (_, i) => named(`${20 + i}%`, `https://www.heelclinic.example/blog/${i}`)) });
    const press = await pressOn(A, QUESTION, deps({ fetch: sites().fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.leftOut).toHaveLength(12);
    expect(press.leftOutMore).toBe(3);
    expect(BlogPressSchema.parse(press)).toEqual(press);
  });

  it("leaves out its own research when it names a competitor, by name or site: perhaps the competitor's survey", async () => {
    on();
    seedPublishers();
    await article(A, RW, "e123456789abcdef", {
      stats: [
        stat("38%", { theirOwn: true, quote: "A Heel Clinic survey found 38% of runners hear their knees click." }),
        stat("44%", { theirOwn: true, quote: "In our reader survey, 44% of runners said their knees click.", about: "runners in data from kneeco.example" }),
        stat("27%", { theirOwn: true, quote: "In our reader survey, 27% of runners stretch before a run." }),
      ],
    });
    const press = await pressOn(A, QUESTION, deps({ fetch: sites().fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources.map((x) => x.figure)).toEqual(["27%"]);
    expect(press.leftOut.map((l) => [l.figure, l.reason, l.name])).toEqual([
      ["38%", "competitor_research", "Heel Clinic"],
      ["44%", "competitor_research", "Knee Co"],
    ]);
  });

  it("finds a competitor's name only as a whole name", () => {
    const rivals = [{ site: "kneeco.example", name: "Knee Co" }];
    expect(namedCompetitor("Data from Knee Co, a brace maker.", rivals)?.name).toBe("Knee Co");
    expect(namedCompetitor("The Knee Company said so.", rivals)).toBeNull();
    expect(namedCompetitor("See kneeco.example for more.", rivals)?.name).toBe("Knee Co");
  });

  it("cites a sentence once when it holds two of the figures, and says nothing is left out", async () => {
    on();
    seedPublishers();
    const quote = "In our reader survey, 38% of runners said their knees click and 21% said they ache.";
    await article(A, RW, "0123456789abcdef", {
      stats: [stat("38%", { theirOwn: true, quote }), stat("21%", { theirOwn: true, quote }), stat("27%", { theirOwn: true, quote: "In our reader survey, 27% of runners stretch before a run." })],
    });
    const press = await pressOn(A, QUESTION, deps({ fetch: sites().fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources.map((s) => [s.figure, s.fact])).toEqual([
      ["38%", quote],
      ["27%", "In our reader survey, 27% of runners stretch before a run."],
    ]);
    expect(press.leftOut).toEqual([]);
  });

  it("reads an original's characters, not their codes", async () => {
    on();
    seedPublishers();
    const CODED = "https://research.example.org/coded";
    const html = `<html><body><p>Of the clinic&#8217;s patients, 62% of people with clicking knees reported no pain&#x2026; at&#160;all.</p></body></html>`;
    await article(A, RW, "0123456789abcdef", { stats: [named("62%", CODED, { about: "people with clicking knees who reported no pain" })] });
    const press = await pressOn(A, QUESTION, deps({ fetch: sites({ [CODED]: { status: 200, body: html, type: "text/html" } }).fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources.map((s) => s.fact)).toEqual(["Of the clinic’s patients, 62% of people with clicking knees reported no pain… at all."]);
  });

  it("leaves out a figure from two or more years ago", async () => {
    on();
    seedPublishers();
    await article(A, RW, "4123456789abcdef", { publishedAt: "2024-03-01", stats: [stat("38%", { theirOwn: true })] });
    const press = await pressOn(A, QUESTION, deps({ fetch: sites().fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources).toEqual([]);
    expect(press.leftOut.map((l) => l.reason)).toEqual(["old"]);
  });

  it("keeps a figure from Google, Microsoft or Apple's own page, never from their search, stores or pages anyone writes", async () => {
    on();
    seedPublishers();
    const DOCS = "https://developers.google.com/search/docs/knees";
    await article(A, RW, "0123456789abcdef", {
      points: ["Clicking without pain is usually harmless"],
      stats: [
        named("62%", DOCS, { about: "people with clicking knees who reported no pain" }),
        named("30%", "https://play.google.com/store/apps/details?id=knee"),
        named("40%", "https://sites.google.com/view/knees"),
        named("45%", "https://www.google.co.uk/search?q=knees"),
        named("50%", "https://www.google.com/search?q=knees"),
      ],
    });
    const { fetch, fetched } = sites({ [DOCS]: { status: 200, body: ORIGINAL_HTML, type: "text/html" } });
    const press = await pressOn(A, QUESTION, deps({ fetch: fetch as never }));
    if (!isPress(press)) throw new Error("expected the press");
    expect(press.sources.map((s) => [s.figure, s.url, s.kind, s.fact])).toEqual([["62%", DOCS, "named", "Of them, 62% of people with clicking knees reported no pain at all."]]);
    expect(press.leftOut.map((l) => [l.figure, l.reason, l.domain])).toEqual([
      ["30%", "platform", "play.google.com"],
      ["40%", "platform", "sites.google.com"],
      ["45%", "platform", "google.co.uk"],
      ["50%", "platform", "google.com"],
    ]);
    // Only the company's own page is read; its search, store and the pages anyone writes never are.
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual([DOCS]);
  });

  it("never finds another brand's publisher articles, nor one from a publisher no longer watched", async () => {
    on();
    seedPublishers();
    db.seed("publishers", "pub_eeeeeeeeeeee", { tenantId: "ten_B", name: "B's Desk", address: "https://b-desk.example/", site: "b-desk.example", status: "watching", reader: "direct", createdAt: "2026-11-01T00:00:00Z" });
    await article(B, { id: "pub_eeeeeeeeeeee", name: "B's Desk", site: "b-desk.example" }, "5123456789abcdef", { points: ["B's knee point"], stats: [stat("38%", { theirOwn: true })] });
    await article(A, GONE, "6123456789abcdef", { points: ["A stopped publisher's knee point"] });
    expect(await pressOn(A, QUESTION, deps({ fetch: sites().fetch as never }))).toBe(NO_PRESS);
    // Brand B's own look finds its own.
    const theirs = await pressOn(B, QUESTION, deps({ search: index.storeFor(B), fetch: sites().fetch as never }));
    expect(isPress(theirs) && theirs.points.map((p) => p.text)).toEqual(["B's knee point"]);
  });

  it("can't be told when meaning, the index or the competitors can't be read; with brand search's family off there is none", async () => {
    on();
    seedPublishers();
    await article(A, RW, "7123456789abcdef", { points: ["Clicking without pain is usually harmless"] });
    const down = vi.fn(async () => Promise.reject(new Error("down")));
    expect(await pressOn(A, QUESTION, deps({ embedSearch: down as never }))).toBeNull();
    expect(await pressOn(A, QUESTION, deps({ search: { ...index.storeFor(A), nearest: down } as never }))).toBeNull();
    expect(await pressOn(A, QUESTION, deps({ competitors: async () => null }))).toBeNull();
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "");
    expect(await pressOn(A, QUESTION, deps())).toBe(NO_PRESS);
    // Nothing near the question: none.
    on();
    expect(await pressOn(A, "Which bread flour is best?", deps())).toBe(NO_PRESS);
  });
});

describe("reading an original", () => {
  it("finds the page's own sentence holding every number of the figure, nearest the publication's words", () => {
    const text = "Clicks are common. In 2026, 62% of runners had knee clicks.\nOf people with clicking knees, 62% reported no pain.";
    expect(sentenceWith(text, "62%", "clicking knees with no pain")).toBe("Of people with clicking knees, 62% reported no pain.");
    expect(sentenceWith(text, "1 in 4", "knees")).toBeNull();
    expect(sentenceWith(text, "", "knees")).toBeNull();
  });

  it("never takes bare digits for the figure: its unit and currency must match, and the sentence must say the same", () => {
    // The three a review found: a percentage, a multiple and a time each matched another number.
    expect(sentenceWith("Last year the firm now runs 40 offices worldwide.", "40%", "share of firms that track AI answers")).toBeNull();
    expect(sentenceWith("Our team of 3 engineers built it in a week.", "3x", "how much faster teams ship")).toBeNull();
    expect(sentenceWith("Revenue hit $5 million last year.", "5 minutes", "time it takes to set up")).toBeNull();
    // The same figure, with its unit, in a sentence about something else: not it either.
    expect(sentenceWith("In 2026, 40% of the budget went on travel and meals.", "40%", "share of firms that track AI answers")).toBeNull();
    // Real matches still pass, with their unit written either way.
    expect(sentenceWith("Teams using it ship features 3x faster than before.", "3x", "how much faster teams ship features")).toBe("Teams using it ship features 3x faster than before.");
    expect(sentenceWith("Firms that track AI answers: 40 percent of those surveyed.", "40%", "share of firms that track AI answers")).toBe("Firms that track AI answers: 40 percent of those surveyed.");
    expect(sentenceWith("One study found 1 in 3 runners report knee pain each year.", "1 in 3", "runners who report knee pain")).toBe("One study found 1 in 3 runners report knee pain each year.");
    // A ratio is never two numbers, and a number never a part of another.
    expect(sentenceWith("About 13 runners in the group reported knee pain.", "1 in 3", "runners who report knee pain")).toBeNull();
    expect(sentenceWith("About 30 runners in the group reported knee pain.", "30", "runners who report knee pain")).toBe("About 30 runners in the group reported knee pain.");
    // A bare single digit says nothing on its own: never a figure to find.
    expect(sentenceWith("About 3 runners in the group reported knee pain.", "3", "runners who report knee pain")).toBeNull();
    expect(sentenceWith("About 30 runners in the group reported knee pain.", "3", "runners who report knee pain")).toBeNull();
  });

  it("finds the true matches people write: abbreviations, a year after a number, a currency, pc, ranges, short names in capitals", () => {
    // An abbreviation doesn't end the sentence.
    expect(sentenceWith("Some 40% of U.S. adults use AI answers weekly. Others don't.", "40%", "U.S. adults who use AI answers weekly")).toBe("Some 40% of U.S. adults use AI answers weekly.");
    expect(sentenceWith("AI answers vs. search results saw 2.5x more clicks than links.", "2.5x", "more clicks from AI answers than search results")).toBe("AI answers vs. search results saw 2.5x more clicks than links.");
    expect(sentencesOf("Acme Inc. grew. It did, e.g. in Spain. Done.")).toEqual(["Acme Inc. grew.", "It did, e.g. in Spain.", "Done."]);
    // "500 in 2025" is a number and a year, not a ratio; "5 in 3" isn't one either.
    expect(sentenceWith("Signups grew to 500 in 2025, the clinic said.", "500", "clinic signups grew")).toBe("Signups grew to 500 in 2025, the clinic said.");
    expect(figureTokens("grew to 500 in 2025, and 5 in 3")).toEqual([
      { core: "500", unit: "", currency: "" },
      { core: "2025", unit: "", currency: "" },
      { core: "5", unit: "", currency: "" },
      { core: "3", unit: "", currency: "" },
    ]);
    // A figure with no currency matches a page that gives one; one with a currency only that currency.
    expect(sentenceWith("The clinic network earned $5 million in revenue last year.", "5 million", "revenue the clinic network earned")).toBe("The clinic network earned $5 million in revenue last year.");
    expect(sentenceWith("The clinic network earned €5 million in revenue last year.", "$5 million", "revenue the clinic network earned")).toBeNull();
    expect(sentenceWith("The clinic network earned $5m in revenue last year.", "£5m", "revenue the clinic network earned")).toBeNull();
    // "pc" is percent.
    expect(sentenceWith("Some 40pc of firms now track AI answers.", "40%", "firms that track AI answers")).toBe("Some 40pc of firms now track AI answers.");
    // A range reads as its two ends, each with the unit.
    expect(figureTokens("40-50%")).toEqual([
      { core: "40", unit: "%", currency: "" },
      { core: "50", unit: "%", currency: "" },
    ]);
    expect(sentenceWith("Between 40% to 50% of firms track AI answers.", "40-50%", "firms that track AI answers")).toBe("Between 40% to 50% of firms track AI answers.");
    // A short name in capitals counts as a word: two shared words where only one is four letters long.
    expect(sentenceWith("Of those asked, 62% of buyers use AI.", "62%", "buyers who use AI tools")).toBe("Of those asked, 62% of buyers use AI.");
    // And the earlier false matches stay refused.
    expect(sentenceWith("Our team of 3 engineers built it in a week.", "3x", "how much faster teams ship")).toBeNull();
    expect(sentenceWith("Revenue hit $5 million last year.", "5 minutes", "time it takes to set up")).toBeNull();
    expect(sentenceWith("About 13 runners in the group reported knee pain.", "1 in 3", "runners who report knee pain")).toBeNull();
  });

  it("takes a figure's unit from the publication's own words, never a guess", () => {
    const page = "Across 200 clinics, the median clinic's rebooking rate was 0.83x the national rate.";
    // "0.83" with no unit: the quote calls it "0.83 times", so it is the page's "0.83x".
    expect(sentenceWith(page, "0.83", "median clinic rebooking rate compared with the national rate The median clinic rebooked at 0.83 times the national rate.")).toBe(page);
    // Without the publication saying so, a figure with no unit is never one with a unit.
    expect(sentenceWith(page, "0.83", "median clinic rebooking rate compared with the national rate")).toBeNull();
    // A word that isn't a unit gives none ("40 offices" is no "40%"), and a unit it gave is never another ("3 minutes" is no "3x").
    expect(sentenceWith("Some 40% of clinics now track AI answers.", "40", "clinics that track AI answers, 40 offices in all")).toBeNull();
    expect(sentenceWith("Clinics that track AI answers book 3x faster.", "3", "clinics that track AI answers book faster, in 3 minutes")).toBeNull();
    // A bare single digit the publication gave a unit to is a figure: "3 times" is "3x".
    expect(sentenceWith("Clinics that track AI answers book 3x faster.", "3", "clinics that track AI answers book faster, 3 times")).toBe("Clinics that track AI answers book 3x faster.");
  });

  it("reads what a figure is about from the sentence before, when its own sentence shares enough words", () => {
    const page = "From June to August, the median clinic's rebooking rate after knee surgery was 41%. Its rate for everything else it treats was 57%. Rent rose 12% across the region.";
    const hint = "median clinic rebooking rate for other treatments From June to August, the median clinic's rebooking rate was 41%, compared with 57% for other treatments.";
    // "Its rate for everything else it treats was 57%." doesn't say whose on its own: with the sentence before, it does, and both are the fact.
    expect(saysTheSame("Its rate for everything else it treats was 57%.", hint)).toBe(false);
    expect(sentenceWith(page, "57%", hint)).toBe("From June to August, the median clinic's rebooking rate after knee surgery was 41%. Its rate for everything else it treats was 57%.");
    // A sentence that says it on its own is kept on its own.
    expect(sentenceWith(page, "41%", "median clinic rebooking rate after knee surgery from June to August")).toBe("From June to August, the median clinic's rebooking rate after knee surgery was 41%.");
    // A figure in a sentence about something else is never taken because the sentence before is on the subject.
    expect(sentenceWith(page, "12%", "median clinic rebooking rate rose for sports injuries")).toBeNull();
    expect(sentenceWith("Firms that track AI answers spend more on search. In 2026, 40% of the budget went on travel and meals.", "40%", "share of firms that track AI answers")).toBeNull();
  });

  it("reads each figure with its unit and currency, and a ratio as one", () => {
    expect(figureTokens("$5 million in 5 minutes, up 3x and 40 percent, 1 in 3 of them, B2B and GA4")).toEqual([
      { core: "1/3", unit: "ratio", currency: "" },
      { core: "5", unit: "m", currency: "$" },
      { core: "5", unit: "min", currency: "" },
      { core: "3", unit: "x", currency: "" },
      { core: "40", unit: "%", currency: "" },
    ]);
    expect(saysTheSame("Of them, 62% of people with clicking knees reported no pain.", "people with clicking knees who reported no pain")).toBe(true);
    expect(saysTheSame("The firm now runs 40 offices worldwide.", "share of firms that track AI answers")).toBe(false);
  });

  it("reads its name, title and year from its own markup", () => {
    expect(originalMeta(ORIGINAL_HTML, NOW())).toEqual({ title: "Knee sounds study", siteName: "Example Research", year: 2026 });
    expect(originalMeta("<title>Only a title</title>")).toEqual({ title: "Only a title", siteName: "", year: null });
  });
});

describe("a brief as the writer may use it", () => {
  const press = BlogPressSchema.parse({ points: [{ text: "Clicking without pain is usually harmless", by: ["Runners Weekly"] }], at: "2026-12-04T09:00:00.000Z" });
  const brief = BlogBriefSchema.parse({ primaryQuestion: QUESTION, press });

  it("keeps its press only with the switch on and for a brand with publisher articles", async () => {
    expect(await briefWithPress(A, brief, { canUse: async () => true })).not.toHaveProperty("press");
    on();
    expect((await briefWithPress(A, brief, { canUse: async () => true })).press).toEqual(press);
    expect(await briefWithPress(A, brief, { canUse: async () => false })).not.toHaveProperty("press");
    expect(await briefWithPress(A, brief, { canUse: async () => Promise.reject(new Error("down")) })).not.toHaveProperty("press");
    // A brief with none is as it was, and nobody is asked.
    const canUse = vi.fn(async () => true);
    const plain = BlogBriefSchema.parse({ primaryQuestion: QUESTION });
    expect(await briefWithPress(A, plain, { canUse })).toBe(plain);
    expect(canUse).not.toHaveBeenCalled();
  });
});

describe("checking the press's figures, for pressOn and the freshness watch's newer sources", () => {
  const RIVALS = [{ site: "heelclinic.example", name: "Heel Clinic" }, { site: "kneeco.example", name: "Knee Co" }];
  const found = (pub: { id: string; name: string; site: string }, hash: string, over: Record<string, unknown>): PressArticle => ({
    article: parsePublisherArticle({ id: publisherArticleId(pub.id, hash), tenantId: "ten_A", publisherId: pub.id, hash, day: "2026-11-20", url: `https://www.${pub.site}/knees/${hash.slice(0, 4)}`, title: "Why knees click", status: "read", publishedAt: "2026-11-20", ...over })!,
    publisher: pub,
  });

  it("says which article led to each source, and reads no more pages than it is given", async () => {
    const rw = found(RW, "0123456789abcdef", { stats: [stat("38%", { theirOwn: true, quote: "In our reader survey, 38% of runners said their knees click." }), named("62%", RESEARCH, { about: "people with clicking knees who reported no pain" })] });
    const kc = found(KC, "1123456789abcdef", { stats: [stat("50%", { theirOwn: true })] });
    const { usable, leftOut } = usablePress([rw, kc], RIVALS);
    expect(usable).toEqual([rw]);
    expect(leftOut.map((l) => [l.reason, l.name])).toEqual([["competitor_publisher", "Knee Co"]]);
    const { fetch, fetched } = sites();
    const all = await checkPressSources(usable, RIVALS, NOW(), { fetch: fetch as never });
    expect(all.sources.map((s) => [s.source.figure, s.source.kind, s.from.article.id])).toEqual([
      ["38%", "their_own", rw.article.id],
      ["62%", "named", rw.article.id],
    ]);
    expect(all.fetched).toBe(1);
    // None left to read: the page named is left out as not checked, and nothing is fetched.
    const none = await checkPressSources(usable, RIVALS, NOW(), { fetch: fetch as never }, { fetches: 0 });
    expect(none.sources.map((s) => s.source.figure)).toEqual(["38%"]);
    expect(none.leftOut.map((l) => [l.figure, l.reason])).toEqual([["62%", "not_checked"]]);
    expect(none.fetched).toBe(0);
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual([RESEARCH]);
  });

  it("reads and cites a page named without its tracking parameters, so a robots.txt that refuses any query lets it through", async () => {
    const strict = "https://strict.example.org/knees-2026";
    const rw = found(RW, "2123456789abcdef", { stats: [named("62%", `${strict}?utm_source=article&utm_medium=media&utm_campaign=knees`, { about: "people with clicking knees who reported no pain" })] });
    const { usable } = usablePress([rw], RIVALS);
    expect(pagesToRead(usable, RIVALS)).toEqual([strict]);
    const { fetch, fetched } = sites({
      "https://strict.example.org/robots.txt": { status: 200, body: "User-agent: *\nDisallow: *?utm\nDisallow: *?\n", type: "text/plain" },
      [strict]: { status: 200, body: ORIGINAL_HTML, type: "text/html" },
    });
    const got = await checkPressSources(usable, RIVALS, NOW(), { fetch: fetch as never });
    expect(got.leftOut).toEqual([]);
    expect(got.sources.map((s) => [s.source.figure, s.source.url])).toEqual([["62%", strict]]);
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual([strict]);
  });
});
