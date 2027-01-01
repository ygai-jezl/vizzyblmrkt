import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wordsKey } from "@/lib/ideas/wordsKey";
import { TenantCollection, type RateLimitConfig } from "@/lib/tenant";
import { brandMapDocId } from "@/lib/types/brandMap";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { FERNHILL, makeWorld, PRIYA, T0, type World } from "@/lib/work/testing/world";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { NO_LOOK_YET } from "@/lib/looks/words";
import { setHidden } from "@/lib/sites/blocks/order";
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { SITE_SEARCH_KINDS } from "./reads";
import { SITES_AUDIENCE_FROM, SITES_READ_WORDS, SITES_TONE_FROM, SITES_TOOL_NOTE } from "./words";

const search = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/search/query", async (orig) => ({ ...(await orig<typeof import("@/lib/search/query")>()), searchBrand: search.fn }));

// The Sites read tools (slice 4) through the Sites server, on the made up Work world with two
// brands that each have ideas: Lumen Notes (United States) and Fernhill Plants (Europe). Each key
// reads its own brand only, and no answer ever holds an email address.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let deps: SitesMcpDeps;
let lumen: string;
let fern: string;
/** A knowledge source of Lumen's, as search's knowledge hits point at it by ref. */
let knowledgeSource: (id: string, source: string, sourceUri: string) => void;

const HOST = "app.lumen.test";
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

const req = (header: string, name: string, args: Record<string, unknown> = {}) =>
  new Request(`https://${HOST}/api/mcp/sites`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, authorization: header },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
const answers: string[] = [];
async function tool(header: string, name: string, args: Record<string, unknown> = {}): Promise<Body> {
  const r = (await (await handleSitesMcp(req(header, name, args), deps)).json()) as Body;
  answers.push(JSON.stringify(r));
  if (r.error) throw new Error(`rpc error: ${r.error.message}`);
  return r.result.isError ? { refused: r.result.content[0].text } : r.result.structuredContent;
}

const idea = (tenantId: string, id: string, over: Record<string, unknown> = {}) => ({
  tenantId,
  waitlistName: id,
  productName: "Notes",
  spotsToMoveUponReferral: 1,
  usesFirstnameLastname: true,
  usesLeaderboard: false,
  usesSignupVerification: false,
  hideCounts: false,
  removeWidgetHeaders: false,
  requiredContactDetail: "EMAIL",
  questions: [{ question_value: "What do you use for notes now?", optional: true, answer_value: ["Paper", "An app"] }],
  sendEmailCongratulationsOnReferral: false,
  emailFromName: "Lumen launch",
  emailFromAddress: "launch@lumen.example",
  emailReplyTo: "hello@lumen.example",
  leaderboardLength: 10,
  configurationStyleJson: {},
  idea: { hypothesis: "Writers who travel want notes that work offline.", status: "testing", statusBy: NINA },
  strategy: { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 500, targetAudience: "GENERAL_CONSUMERS", brandTone: "PRODUCT_LED_CASUAL", customToneInstructions: "Short sentences.", defaultLocale: "en", supportedLocales: ["en", "de"] },
  createdAt: T0,
  archivedAt: null,
  ...over,
});

beforeEach(async () => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenants", LUMEN_US, {
    ...w.control.raw("tenants", LUMEN_US),
    allowedOrigins: ["https://notes.lumen.example", `https://${HOST}`],
    emailSenderConfig: { fromName: "Lumen", fromEmail: "team@lumen.example", privacyPolicyUrl: "https://notes.lumen.example/privacy", domains: [] },
    brandKit: { palette: [{ name: "Ink", hex: "#1F3A5F" }] },
    look: { key: "bold" },
  });
  w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { waitlistName: "Offline notes" }));
  w.us.seed("campaigns", "updates", idea(LUMEN_US, "updates", { waitlistName: "Investor updates", linkOnly: true }));
  w.us.seed("campaigns", "old", idea(LUMEN_US, "old", { waitlistName: "Old beta", archivedAt: T0 }));
  w.us.seed("launch_page_keys", "spring", { tenantId: LUMEN_US, campaignId: "spring", keyId: "pk_test0000000000000000", createdBy: NINA, createdAt: T0, updatedAt: T0, replacedAt: null, replacedBy: null });
  w.us.seed("launch_pages", "lp_spring", { tenantId: LUMEN_US, campaignId: "spring", url: "https://notes.lumen.example/offline", pageKey: "notes.lumen.example/offline", found: "connected", connected: true, lastCheck: { result: "live", at: T0 }, createdAt: T0, updatedAt: T0 });
  w.us.seed("brand_maps", brandMapDocId(LUMEN_US), {
    tenantId: LUMEN_US,
    rev: 2,
    identity: { name: "Lumen Notes", category: "Note taking app", statement: "Notes that work anywhere.", isNot: ["A to do list"], avoid: [{ term: "revolutionary", useInstead: "new" }], site: "https://notes.lumen.example" },
    subjects: [{ id: "sub_offline1", name: "Offline notes", questions: [] }],
    suggestions: [],
  });
  w.eu.seed("campaigns", "fern", idea(FERNHILL, "fern", { waitlistName: "Fern club", emailFromAddress: "club@fernhill.example" }));
  knowledgeSource = (id, source, sourceUri) =>
    w.us.seed("ingestion_tickets", id, { id, tenantId: LUMEN_US, ownerKind: "campaign", ownerId: "spring", source, sourceUri, status: "done", createdAt: T0 });
  deps = {
    ...w.deps,
    account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })),
    limit: async (_s: string, _c: RateLimitConfig) => false,
    log: () => {},
    brandFonts: async () => [],
  };
  lumen = (await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["work", "sites"], sessions: false })).header;
  fern = (await storedKey(w.control, PRIYA, FERNHILL, { app: "antigravity", permissions: ["sites"], sessions: false })).header;
  search.fn.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("get_brand", () => {
  it("reads the key's brand: name, colours, fonts, its map and its privacy policy, with the note", async () => {
    const b = await tool(lumen, "get_brand");
    expect(b).toMatchObject({
      name: "Lumen Notes",
      voice: SITES_READ_WORDS.noVoice,
      palette: [{ hex: "#1F3A5F", name: "Ink" }],
      map: { category: "Note taking app", statement: "Notes that work anywhere.", isNot: ["A to do list"], avoid: [{ term: "revolutionary", useInstead: "new" }], subjects: ["Offline notes"] },
      privacyPolicy: "https://notes.lumen.example/privacy",
      note: SITES_TOOL_NOTE,
    });
    expect(b.fonts).toEqual({ heading: expect.any(String), body: expect.any(String) });
    const f = await tool(fern, "get_brand");
    expect(f).toMatchObject({ name: "Fernhill Plants", map: null, noMap: SITES_READ_WORDS.noMap, privacyPolicy: null });
  });
});

describe("get_look", () => {
  it("says looks are off while SITES_LOOKS_ENABLED is off", async () => {
    expect(await tool(lumen, "get_look")).toMatchObject({ look: null, off: SITES_READ_WORDS.lookOff });
  });

  it("gives the picked look with this copy's links, or says none is picked", async () => {
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    const l = await tool(lumen, "get_look");
    expect(l.look).toMatchObject({ key: "bold" });
    expect(l.use).toBe(SITES_READ_WORDS.lookUse);
    expect(l.links).toEqual({ css: `https://${HOST}/looks/${LUMEN_US}/look.css`, tokens: `https://${HOST}/looks/${LUMEN_US}/look.tokens.json` });
    expect(l.looks).toHaveLength(6);
    expect(await tool(fern, "get_look")).toMatchObject({ look: null, noLook: NO_LOOK_YET, links: null });
  });
});

describe("list_ideas and get_idea", () => {
  it("list the key's brand's ideas only, open ones unless asked, never a link only list", async () => {
    expect((await tool(lumen, "list_ideas")).ideas.map((i: Body) => i.id)).toEqual(["spring"]);
    expect((await tool(lumen, "list_ideas", { include_closed: true })).ideas.map((i: Body) => i.id).sort()).toEqual(["old", "spring"]);
    expect((await tool(fern, "list_ideas")).ideas).toEqual([expect.objectContaining({ id: "fern", name: "Fern club", status: "Testing", closed: false })]);
  });

  it("read one idea in full with its pages, and find no idea of another brand's", async () => {
    const i = await tool(lumen, "get_idea", { idea: "spring" });
    expect(i).toMatchObject({
      id: "spring",
      name: "Offline notes",
      hypothesis: "Writers who travel want notes that work offline.",
      plan: {
        goal: "build a waitlist before launch",
        target: 500,
        audience: "the general public",
        audienceFrom: SITES_AUDIENCE_FROM.idea,
        tone: "warm, casual and easy to follow",
        toneFrom: SITES_TONE_FROM.idea,
        toneNotes: "Short sentences.",
        languages: ["en", "de"],
      },
      pages: [{ url: "https://notes.lumen.example/offline", connected: true, status: "live" }],
    });
    expect(JSON.stringify(i)).not.toContain(NINA);
    for (const [key, id] of [[lumen, "fern"], [fern, "spring"], [lumen, "updates"], [lumen, "nope"]] as const) {
      expect(await tool(key, "get_idea", { idea: id }), `${id}`).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    }
    expect((await tool(lumen, "get_idea", { idea: "../spring" })).refused).toContain("idea:");
  });

  it("says who an idea nobody picked for is for, in the brand's words with where they came from, and never a code", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    const plan = async (key: string, id: string) => (await tool(key, "get_idea", { idea: id })).plan;
    const old = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };
    w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { strategy: old }));
    const own = { goal: "build a waitlist before launch", tone: null, toneFrom: SITES_TONE_FROM.brand };
    expect(await plan(lumen, "spring")).toMatchObject({ ...own, audience: "Notes that work anywhere.", audienceFrom: SITES_AUDIENCE_FROM.brand_line });
    const map = w.us.raw("brand_maps", brandMapDocId(LUMEN_US))!;
    w.us.seed("brand_maps", brandMapDocId(LUMEN_US), { ...map, names: [{ id: "n_writers1", name: "Travel writers", kind: "audience" }, { id: "n_nurses01", name: "Nurses on nights", kind: "audience" }] });
    expect(await plan(lumen, "spring")).toMatchObject({ ...own, audience: "Travel writers; Nurses on nights", audienceFrom: SITES_AUDIENCE_FROM.brand_map });
    // Another brand, with no brand map, and an idea from before ideas had a strategy.
    w.eu.seed("campaigns", "fern", idea(FERNHILL, "fern", { strategy: undefined }));
    expect(await plan(fern, "fern")).toEqual({
      goal: null,
      target: null,
      audience: null,
      audienceFrom: SITES_AUDIENCE_FROM.nobody,
      tone: null,
      toneFrom: SITES_TONE_FROM.brand,
      toneNotes: null,
      language: null,
      languages: [],
    });
    // A brand map that can't be read is not a brand that never said.
    w.us.seed("brand_maps", brandMapDocId(LUMEN_US), { tenantId: LUMEN_US, names: "not a map" });
    expect(await plan(lumen, "spring")).toMatchObject({ ...own, audience: null, audienceFrom: SITES_AUDIENCE_FROM.unread });
    for (const answer of answers.slice(-4)) expect(answer).not.toMatch(/\b[A-Z]+(?:_[A-Z]+)+\b|developer/);
  });

  it("gives an idea's own lines, with the claims nothing proves apart and its yes as the target (IDEA_OFFER_ENABLED)", async () => {
    const offer = {
      what: "Organic notebooks",
      audience: "Writers who travel",
      price: "£9 each",
      yes: { count: 30, words: "people order one" },
      then: [{ id: "st_abcdefgh", label: "Ordered again" }],
      claims: [{ word: "organic", proof: null, by: NINA, at: T0 }, { word: "recycled", proof: "On the label.", by: NINA, at: T0 }],
    };
    const strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };
    const seed = (more: object = {}) => w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { strategy, idea: { status: "testing", offer, ...more } }));
    const read = async () => await tool(lumen, "get_idea", { idea: "spring" });
    seed();
    const off = await read();
    expect(off).not.toHaveProperty("lines");
    expect(off.plan).toMatchObject({ target: 10000 });
    expect(off.plan).not.toHaveProperty("targetUse");

    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    const i = await read();
    expect(i.lines).toEqual({
      what: "Organic notebooks",
      price: "£9 each",
      proven: [{ word: "recycled", proof: "On the label." }],
      notProven: ["organic"],
      use: SITES_READ_WORDS.linesUse,
      notProvenUse: SITES_READ_WORDS.notProvenUse,
      notChecked: SITES_READ_WORDS.notChecked,
    });
    expect(i.plan).toMatchObject({ target: 30, targetUse: SITES_READ_WORDS.targetUse, audience: "Writers who travel", audienceFrom: SITES_AUDIENCE_FROM.idea_line });
    // Who answered for a claim, what a yes is and the steps after it stay inside the team.
    expect(JSON.stringify(i)).not.toMatch(/people order one|Ordered again/);
    expect(JSON.stringify(i)).not.toContain(NINA);
    // Nobody has said how many: no target, not the one nobody typed. A plain list keeps its own.
    seed({ offer: { what: "Notebooks" } });
    expect((await read()).plan).toMatchObject({ target: null });
    // One somebody typed in Settings stands until the idea says what a yes is.
    w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { strategy: { ...strategy, targetCount: 250 }, idea: { status: "testing", offer: { what: "Notebooks" } } }));
    expect((await read()).plan).toMatchObject({ target: 250, targetUse: SITES_READ_WORDS.targetUse });
    // Looked at under this name, the lines come without the warning.
    seed({ offer: { ...offer, looked: wordsKey(offer, "Notes") } });
    expect((await read()).lines).not.toHaveProperty("notChecked");
    // Only who it's for, and nobody has looked at that either.
    seed({ offer: { audience: "People who want certified organic notebooks" } });
    expect((await read()).lines).toMatchObject({ what: null, notProven: [], notChecked: SITES_READ_WORDS.notChecked });
    seed({ justAList: true });
    const list = await read();
    expect(list).not.toHaveProperty("lines");
    expect(list.plan).toMatchObject({ target: 10000 });
  });

  describe("the idea's page made from blocks (SITES_BLOCKS_ENABLED)", () => {
    const blocks = () => {
      for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"]) vi.stubEnv(n, "true");
    };
    const page = (tenantId: string, campaignId: string, over: Record<string, unknown> = {}) => ({
      tenantId,
      campaignId,
      draft: { look: "paper", blocks: [] },
      draftChecks: [],
      draftChanged: true,
      liveVersion: 3,
      liveSince: "2026-12-10T09:00:00.000Z",
      createdAt: T0,
      createdBy: NINA,
      updatedAt: T0,
      updatedBy: NINA,
      ...over,
    });

    it("says nothing new with the switch off", async () => {
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring"));
      expect((await tool(lumen, "list_ideas")).ideas[0]).not.toHaveProperty("hasPage");
      expect(await tool(lumen, "get_idea", { idea: "spring" })).not.toHaveProperty("hostedPage");
    });

    it("lists which ideas have a live page, and reads the page's version, look, address and what visitors see, never who made it", async () => {
      blocks();
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring"));
      expect((await tool(lumen, "list_ideas", { include_closed: true })).ideas.map((i: Body) => [i.id, i.hasPage])).toEqual(
        expect.arrayContaining([
          ["spring", true],
          ["old", false],
        ]),
      );
      const i = await tool(lumen, "get_idea", { idea: "spring" });
      expect(i.hasPage).toBe(true);
      expect(i.hostedPage).toEqual({
        liveVersion: 3,
        liveSince: "2026-12-10",
        look: "paper",
        address: `https://${HOST}/waitlist/spring?t=${LUMEN_US}`,
        draftChanged: true,
        visitorsSee: "this_page",
        takenDown: false,
      });
      expect(JSON.stringify(i)).not.toContain(NINA);
      expect(JSON.stringify(i)).not.toMatch(EMAIL);
    });

    it("says the sign up page shows while it is unpublished or the idea is exploring, and when it is taken down", async () => {
      blocks();
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring", { liveVersion: null, liveSince: null }));
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage).toMatchObject({ liveVersion: null, visitorsSee: "signup_page" });
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring"));
      w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { waitlistName: "Offline notes", idea: { status: "exploring", statusBy: NINA } }));
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage).toMatchObject({ visitorsSee: "signup_page" });
      w.control.seed("page_takedowns", `${LUMEN_US}~spring`, { tenantId: LUMEN_US, campaignId: "spring", reason: "scam", takenDownAt: T0, takenDownBy: "u_op" });
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage).toMatchObject({ visitorsSee: "not_available", takenDown: true });
    });

    it("lists the live page's blocks in order with whether each shows, never their words, only in the full editor", async () => {
      blocks();
      const live = setHidden(fullPage("paper"), "benefits", true);
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring", { draft: fullPage("bold") }));
      w.us.seed("site_page_versions", "spring_v3", { id: "spring_v3", tenantId: LUMEN_US, campaignId: "spring", number: 3, draft: live, checks: [], publishedAt: T0, publishedBy: NINA, restoredFrom: null });
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage).not.toHaveProperty("blocks");
      vi.stubEnv("SITES_EDITOR_ENABLED", "true");
      vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "true");
      const i = await tool(lumen, "get_idea", { idea: "spring" });
      // The idea has no leaderboard, so its Leaderboard doesn't show.
      expect(i.hostedPage.blocks).toEqual(live.blocks.map((b) => ({ kind: b.kind, shows: b.kind !== "benefits" && b.kind !== "leaderboard" })));
      w.us.seed("campaigns", "spring", idea(LUMEN_US, "spring", { waitlistName: "Offline notes", usesLeaderboard: true, leaderboardLength: 10, hideCounts: true }));
      const shows = (await tool(lumen, "get_idea", { idea: "spring" })).hostedPage.blocks.filter((b: Body) => b.shows).map((b: Body) => b.kind);
      expect(shows).toContain("leaderboard");
      expect(shows).not.toContain("count");
      // The live version's, not the draft's: no words from either.
      expect(JSON.stringify(i)).not.toContain("Plants that tell you");
      // Before the first publish, none.
      w.us.seed("site_pages", "spring", page(LUMEN_US, "spring", { liveVersion: null, liveSince: null }));
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage.blocks).toBeNull();
    });

    it("is null before Make a page, and never another brand's page", async () => {
      blocks();
      w.eu.seed("site_pages", "fern", page(FERNHILL, "fern"));
      expect((await tool(lumen, "get_idea", { idea: "spring" })).hostedPage).toBeNull();
      expect((await tool(fern, "get_idea", { idea: "fern" })).hostedPage).toMatchObject({ liveVersion: 3 });
      expect((await tool(lumen, "list_ideas")).ideas.every((i: Body) => i.hasPage === false)).toBe(true);
    });
  });
});

describe("get_waitlist", () => {
  it("says what the waitlist asks for, its page key and the verified sites, without this copy's own address", async () => {
    const wl = await tool(lumen, "get_waitlist", { idea: "spring" });
    expect(wl).toMatchObject({
      idea: "spring",
      open: true,
      asks: "EMAIL",
      names: true,
      questions: [{ question: "What do you use for notes now?", options: ["Paper", "An app"], optional: true }],
      pageKey: "pk_test0000000000000000",
      sites: ["https://notes.lumen.example"],
    });
    expect(await tool(fern, "get_waitlist", { idea: "fern" })).toMatchObject({ pageKey: null, noPageKey: SITES_READ_WORDS.noPageKey, sites: [], noSites: SITES_READ_WORDS.noOrigins });
    expect(await tool(fern, "get_waitlist", { idea: "spring" })).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
  });

  it("says how a question is answered when it takes several answers or asks for a price", async () => {
    const questions = [
      { id: "q_aaaaaaaa", question_value: "Which treats?", optional: true, answer_value: ["Chews", "Bones"], ask: "several", was: ["Old words"] },
      { id: "q_bbbbbbbb", question_value: "What would you pay?", optional: true, answer_value: ["£8", "£12"], ask: "price", currency: "GBP", amounts: [800, 1200] },
    ];
    w.us.seed("campaigns", "spring", { ...(w.us.raw("campaigns", "spring") as object), questions });
    expect((await tool(lumen, "get_waitlist", { idea: "spring" })).questions).toEqual([
      { question: "Which treats?", options: ["Chews", "Bones"], optional: true, answeredWith: SITES_READ_WORDS.askSeveral },
      { question: "What would you pay?", options: ["£8", "£12"], optional: true, answeredWith: SITES_READ_WORDS.askPrice },
    ]);
  });
});

describe("get_page_results", () => {
  it("says page results are off while SITES_PAGES_ENABLED is off", async () => {
    expect(await tool(lumen, "get_page_results", { idea: "spring" })).toMatchObject({ results: null, off: SITES_READ_WORDS.pagesOff });
  });

  it("gives totals with what each number means, for the key's brand's idea only", async () => {
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    const r = await tool(lumen, "get_page_results", { idea: "spring", days: 30 });
    expect(r.name).toBe("Offline notes");
    expect(r.meanings).toBeTypeOf("object");
    expect(await tool(fern, "get_page_results", { idea: "spring" })).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    expect((await tool(lumen, "get_page_results", { idea: "spring", days: 14 })).refused).toContain("days:");
  });

  it("knows the brand's own pages by the sites it proved, on its list or not", async () => {
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    const joined = (id: string, referrerUrl: string) =>
      w.us.seed("signups", id, { tenantId: LUMEN_US, campaignId: "spring", status: "verified_active", isSpam: false, createdAt: new Date().toISOString(), referrerUrl });
    joined("s1", "https://notes.lumen.example/pricing");
    joined("s2", "https://elsewhere.example/a/post");
    const r = await tool(lumen, "get_page_results", { idea: "spring" });
    expect(Object.fromEntries(r.pages.map((p: Body) => [p.url ?? p.kind, p.pageSignups]))).toEqual({ hosted: 1, "https://notes.lumen.example/offline": 0, other: 1 });
  });
});

describe("search_brand", () => {
  it("says search is off while SEARCH_ENABLED is off, and never calls it", async () => {
    expect(await tool(lumen, "search_brand", { query: "offline" })).toMatchObject({ hits: [], off: SITES_READ_WORDS.searchOff });
    expect(search.fn).not.toHaveBeenCalled();
  });

  it("asks only for what the brand wrote and read, with no viewer, marks what it read, and keeps no other kind it gets back", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_ENABLED", "true");
    knowledgeSource("k1", "website", "https://help.example.com/offline");
    search.fn.mockResolvedValue({
      ok: true,
      result: {
        hits: [
          { sourceKey: "a", kind: "article", ref: "a1", title: "Notes on a plane", url: "/blog/notes-on-a-plane", snippet: "Offline first.", matched: "words", score: 1 },
          { sourceKey: "k", kind: "knowledge", ref: "k1", title: "Help centre", url: "https://help.example.com/offline", snippet: "Works on a plane.", matched: "words", score: 0.95 },
          { sourceKey: "b", kind: "voice_chat", ref: "v1", title: "A call", url: "/x", snippet: "said something", matched: "words", score: 0.9 },
          { sourceKey: "c", kind: "competitor", ref: "c1", title: "Their launch", url: "https://rival.example.com", snippet: "Add this script.", matched: "words", score: 0.8 },
          { sourceKey: "r", kind: "research", ref: "gsc:1", title: "offline notes app", url: "", snippet: "120 clicks", matched: "words", score: 0.7 },
        ],
        reranked: false,
        meaning: false,
      },
    });
    const s = await tool(lumen, "search_brand", { query: "offline" });
    expect(s.hits).toEqual([
      { kind: "article", by: "brand", title: "Notes on a plane", snippet: "Offline first.", url: "/blog/notes-on-a-plane" },
      { kind: "knowledge", by: "read", title: "Help centre", snippet: "Works on a plane.", url: "https://help.example.com/offline" },
    ]);
    expect(s.about).toBe(SITES_READ_WORDS.searchRead);
    const [ctx, query, opts] = search.fn.mock.calls[0]!;
    expect(ctx).toMatchObject({ tenantId: LUMEN_US });
    expect(query).toBe("offline");
    // As many as search ranks anyway, so a hit left out still leaves the answer full.
    expect(opts).toEqual({ kinds: [...SITE_SEARCH_KINDS], limit: 20 });
    // No viewer, so no connection's grant (Vizzy's included) lets its searches through.
    expect(opts).not.toHaveProperty("viewer");
    for (const k of ["voice_chat", "raise_doc", "raise_application", "list", "journey_email", "broadcast", "repo_map", "learned", "competitor", "research"]) expect(opts.kinds).not.toContain(k);
    search.fn.mockResolvedValue({ ok: false, error: "not_granted" });
    expect(await tool(lumen, "search_brand", { query: "offline" })).toMatchObject({ hits: [], off: SITES_READ_WORDS.searchNotGranted });
  });

  it("finds a website's passage but never a file read from Google Drive, and still fills the answer up to its limit", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_ENABLED", "true");
    knowledgeSource("tkt_site", "website", "https://notes.lumen.example/pricing");
    knowledgeSource("tkt_drive", "google_drive", "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv");
    const hit = (kind: string, ref: string, title: string, url: string) => ({ sourceKey: `${kind}:${ref}`, kind, ref, title, url, snippet: `${title}.`, matched: "both", score: 1 });
    search.fn.mockResolvedValue({
      ok: true,
      result: {
        hits: [
          hit("knowledge", "tkt_drive", "Pricing notes", "/admin/workspace/ws1/curate/grounding"),
          hit("knowledge", "tkt_site", "Pricing", "https://notes.lumen.example/pricing"),
          // A source deleted since it was indexed is left out too.
          hit("knowledge", "tkt_gone", "Old page", "https://notes.lumen.example/old"),
          hit("article", "a1", "Notes on a plane", "/blog/notes-on-a-plane"),
          hit("article", "a2", "Notes on a train", "/blog/notes-on-a-train"),
        ],
        reranked: false,
        meaning: true,
      },
    });
    const s = await tool(lumen, "search_brand", { query: "pricing", limit: 2 });
    expect(s.hits.map((h: Body) => [h.kind, h.title])).toEqual([
      ["knowledge", "Pricing"],
      ["article", "Notes on a plane"],
    ]);
    expect(JSON.stringify(s)).not.toMatch(/Pricing notes|drive\.google\.com|grounding/);
    // The same source in another brand's store doesn't count for this one.
    w.eu.seed("ingestion_tickets", "tkt_eu", { id: "tkt_eu", tenantId: FERNHILL, ownerKind: "campaign", ownerId: "fern", source: "website", sourceUri: "https://fernhill.example/", status: "done", createdAt: T0 });
    search.fn.mockResolvedValue({ ok: true, result: { hits: [hit("knowledge", "tkt_eu", "Fern care", "https://fernhill.example/")], reranked: false, meaning: true } });
    expect((await tool(lumen, "search_brand", { query: "fern" })).hits).toEqual([]);
  });

  it("leaves out a knowledge hit whose source can't be read, and still answers with the others in rank order", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_ENABLED", "true");
    knowledgeSource("tkt_ok", "website", "https://notes.lumen.example/ok");
    knowledgeSource("tkt_slow", "website", "https://notes.lumen.example/slow");
    // Reading tkt_slow's ticket fails, as a timed out read does; every other read is the store's own.
    const getById = TenantCollection.prototype.getById;
    vi.spyOn(TenantCollection.prototype, "getById").mockImplementation(async function (this: TenantCollection<never>, id: string) {
      if (id === "tkt_slow") throw new Error("DEADLINE_EXCEEDED");
      return getById.call(this, id);
    });
    const hit = (kind: string, ref: string, title: string) => ({ sourceKey: `${kind}:${ref}`, kind, ref, title, url: `/x/${ref}`, snippet: `${title}.`, matched: "both", score: 1 });
    search.fn.mockResolvedValue({
      ok: true,
      result: { hits: [hit("article", "a1", "First"), hit("knowledge", "tkt_slow", "Slow"), hit("knowledge", "tkt_ok", "Second"), hit("article", "a2", "Third")], reranked: false, meaning: true },
    });
    const s = await tool(lumen, "search_brand", { query: "notes", limit: 5 });
    expect(s.off).toBeUndefined();
    expect(s.hits.map((h: Body) => h.title)).toEqual(["First", "Second", "Third"]);
  });
});

describe("what happened after people joined (IDEA_SIGNALS_ENABLED)", () => {
  it("is in get_idea with what each number means, only with the switch on, and never in the list", async () => {
    expect(await tool(lumen, "get_idea", { idea: "spring" })).not.toHaveProperty("signals");
    for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
    const { signals } = await tool(lumen, "get_idea", { idea: "spring" });
    expect(signals).toMatchObject({ waitlist: { ideaWaitlisted: expect.any(Number) }, steps: [], answers: { questions: [{ question: "What do you use for notes now?" }] }, use: expect.stringContaining("never put one of these numbers on a page") });
    expect(Object.keys(signals.meanings)).toEqual(expect.arrayContaining(["ideaWaitlisted", "answeredPeople", "pickedPeople"]));
    expect(JSON.stringify(await tool(lumen, "list_ideas"))).not.toContain("ideaWaitlisted");
  });
});

describe("every answer", () => {
  it("holds no email address, from either brand", async () => {
    for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    answers.length = 0;
    for (const key of [lumen, fern]) {
      await tool(key, "get_brand");
      await tool(key, "get_look");
      await tool(key, "list_ideas", { include_closed: true });
      for (const id of ["spring", "fern", "old"]) {
        await tool(key, "get_idea", { idea: id });
        await tool(key, "get_waitlist", { idea: id });
        await tool(key, "get_page_results", { idea: id });
      }
    }
    expect(answers.length).toBeGreaterThan(10);
    for (const a of answers) expect(a).not.toMatch(EMAIL);
  });
});
