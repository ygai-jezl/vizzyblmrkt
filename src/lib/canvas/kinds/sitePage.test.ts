import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { generateJsonWithSchema } from "@/lib/agents/gemini";
import { loadThemeInput, type ThemeInput } from "@/lib/raise/docs/theme";
import { blockOf } from "@/lib/sites/blocks/schema";
import { setIdea } from "@/lib/ideas/service";
import { setHidden } from "@/lib/sites/blocks/order";
import { getSitePage, makeSitePage, saveSitePageDraft } from "@/lib/sites/pages/service";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Made } from "@/lib/types/loopStamp";
import type { Tenant } from "@/lib/types/tenant";
import { asCard } from "@/components/admin/chat/cardData";
import { getCanvasKind } from "../registry";
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import { authorSitePage, draftOutline, PAGE_CHANGE_LIMIT, PAGE_PLAN_LIMIT, PAGE_WRITE_LIMIT, pageCard, type SitePageDeps } from "./sitePage";

// The site_page canvas kind: plan (free), write (one Vizzy build) and change (a block is one paid
// action, a look is free), behind the switch, admins only, the brand's plan and its limits. The
// brand comes from the token, so another brand's idea is never planned, written or changed.

const A: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const MEMBER: TenantContext = { ...A, userId: "usr_mo", role: "member" };
const B: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_bo", role: "admin" };
const NOW = Date.parse("2026-12-16T10:00:00Z");
const made: Made = { unstamped: "loops_off" };
const tenant = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" }, emailSenderConfig: { replyTo: "hello@fernhill.example.com", domains: [] } } as unknown as Tenant;
const theme = { tenantId: "ten_fern", brandName: "Fernhill Plants" } as ThemeInput;
const knowledge = [
  { text: 'A tester said: "The care notes meant my calathea finally stopped dying." Sam, Leeds', title: "Tester calls, March" },
  { text: "Damaged plants are replaced free within 14 days.", title: "Delivery" },
];
const brandMap = { names: [], identity: { name: "Fernhill", category: "Plant shop", statement: "", isNot: [], avoid: [] }, subjects: [{ id: "sub_1", name: "Delivery", questions: [{ id: "q_1", text: "What if damaged plants arrive?" }] }] };
const answer = {
  hero: { eyebrow: "Fernhill Plants", heading: "One rare plant a month", lede: "Each plant comes with care notes, so it lives.", button: "Join the list" },
  waitlist: { heading: "Get the first box", line: "Join and we'll write when boxes open." },
  count: { line: "{count} plant lovers have joined" },
  proof: ["Q1"],
  faq: [{ q: 1, answer: "We replace it free within 14 days." }],
};

const SWITCHES = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "VIZZY_SITES_ENABLED"];

let db: FirestoreLike;
let generate: ReturnType<typeof vi.fn<typeof generateJsonWithSchema>>;
let granted: boolean;
let limits: string[];
let over: string | null;
let counted: string[];

function world(): FirestoreLike {
  const fake = new FakeFirestore();
  fake.seed("campaigns", "box", { tenantId: "ten_fern", waitlistName: "Rare plant box", hideCounts: false, configurationStyleJson: { joinButtonLabel: "Join the list" }, createdAt: "2026-12-01T00:00:00Z" });
  fake.seed("campaigns", "other_box", { tenantId: "ten_other", waitlistName: "Other box", hideCounts: false, createdAt: "2026-12-01T00:00:00Z" });
  return fake as unknown as FirestoreLike;
}

function deps(more: Partial<SitePageDeps> = {}): SitePageDeps {
  return {
    db,
    loadTenant: async () => tenant,
    brandMap: async () => brandMap as never,
    knowledge: async () => knowledge,
    theme: async () => theme,
    readable: () => true,
    check: async () => [],
    nowMs: NOW,
    generate,
    granted: async () => granted,
    limited: async (_ctx: TenantContext, l: RateLimitConfig) => {
      limits.push(l.prefix);
      return over === l.prefix;
    },
    counted: async (_ctx: TenantContext, action: string) => {
      counted.push(action);
    },
    ...more,
  };
}

const call = (ctx: TenantContext, input: Record<string, unknown>, more: Partial<SitePageDeps> = {}) => authorSitePage({ ctx, input: { kind: "site_page", action: "save_draft", ...input }, brief: "", made }, deps(more));

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  db = world();
  generate = vi.fn<typeof generateJsonWithSchema>(async () => JSON.stringify(answer));
  granted = true;
  limits = [];
  over = null;
  counted = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("site_page canvas kind", () => {
  it("is in the registry", () => {
    expect(getCanvasKind("site_page")?.kind).toBe("site_page");
  });

  it("answers unavailable with the switch off, or with the editor off", async () => {
    vi.stubEnv("VIZZY_SITES_ENABLED", "");
    expect(await call(A, { mode: "plan", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 503, error: "unavailable" });
    vi.stubEnv("VIZZY_SITES_ENABLED", "true");
    vi.stubEnv("SITES_EDITOR_ENABLED", "false");
    expect(await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 503 });
    expect(generate).not.toHaveBeenCalled();
  });

  it("is for admins only, and a token without a role fails closed", async () => {
    expect(await call(MEMBER, { mode: "plan", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 403, error: "forbidden" });
    const { role: _role, ...noRole } = A;
    expect(await call(noRole as TenantContext, { mode: "plan", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 403 });
    expect(limits).toEqual([]);
  });

  it("refuses a brand whose plan doesn't include it, before any limit or read", async () => {
    granted = false;
    expect(await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 403, error: "not_included" });
    expect(limits).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("checks the request: the idea, a look to write in, and what to change", async () => {
    expect(await call(A, { mode: "plan" })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    expect(await call(A, { mode: "write", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400, issues: ["look: one of the plan's looks"] });
    expect(await call(A, { mode: "write", look: "neon", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400 });
    expect(await call(A, { mode: "change", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400 });
    expect(await call(A, { mode: "change", block: "hero", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400 });
    expect(await call(A, { mode: "publish", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400 });
  });

  it("changes only the six blocks Vizzy writes: a block a person added is theirs, and costs nothing", async () => {
    await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
    for (const block of ["problem", "how_it_works", "benefits", "leaderboard", "status_check"]) {
      expect(await call(A, { mode: "change", block, ask: "Shorter", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400, error: "block_not_vizzy" });
    }
    expect(await call(A, { mode: "change", block: "sidebar", ask: "Shorter", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("holds each action to its own limit per brand", async () => {
    await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
    await call(A, { mode: "plan", scope: { campaignId: "box" } });
    await call(A, { mode: "write", look: "paper", replace: true, scope: { campaignId: "box" } });
    await call(A, { mode: "change", look: "bold", scope: { campaignId: "box" } });
    expect(limits).toEqual([PAGE_PLAN_LIMIT.prefix, PAGE_WRITE_LIMIT.prefix, PAGE_CHANGE_LIMIT.prefix]);
    expect(PAGE_WRITE_LIMIT.hourlyLimit).toBe(10);
    expect(PAGE_CHANGE_LIMIT.hourlyLimit).toBe(30);
    over = PAGE_WRITE_LIMIT.prefix;
    generate.mockClear();
    expect(await call(A, { mode: "write", look: "paper", replace: true, scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 429, error: "rate_limited" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("plans with no model call, nothing saved and nothing counted", async () => {
    const r = await call(A, { mode: "plan", scope: { campaignId: "box" }, ask: "aim it at landlords" });
    expect(r).toMatchObject({ ok: true, status: "plan", saved: "none", url: "/admin/launches/box/page" });
    if (!r.ok) return;
    expect(generate).not.toHaveBeenCalled();
    expect(counted).toEqual([]);
    expect(await getSitePage(A, "box", { db })).toBeNull();
    expect(r.card.title).toBe("Page plan: Rare plant box");
    expect(r.card.outline?.map((o) => o.name)).toEqual(["Hero", "Waitlist", "Count", "Proof", "FAQ", "Footer"]);
    expect(r.card.choice).toMatchObject({ idea: "Rare plant box", replaces: false, note: "aim it at landlords" });
    expect(r.card.choice?.looks[0]).toMatchObject({ key: "paper", reason: "Your look" });
    expect(r.card.choice?.looks).toHaveLength(3);
    expect(r.summary).toContain("Nothing is written or charged until then.");
  });

  it("draws each look dealt in the brand's colours, in a shape the chat card reads back whole", async () => {
    const r = await call(A, { mode: "plan", scope: { campaignId: "box" } }, {
      theme: async (c, t) => loadThemeInput(c, { loadTenant: async () => t, logos: async () => [], fonts: async () => [] }),
      readable: undefined,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sent = r.card.choice!.looks;
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((l) => l.preview)).toBe(true);
    const read = asCard({ card: JSON.parse(JSON.stringify(r.card)) })!;
    expect(read.choice?.looks).toEqual(sent);
    expect(read.outline).toEqual(r.card.outline);
  });

  it("writes a new page as a created draft, and a draft written over as rewritten once Replace is pressed", async () => {
    const first = await call(A, { mode: "write", look: "showcase", scope: { campaignId: "box" } });
    expect(first).toMatchObject({ ok: true, status: "draft", saved: "created", id: "box" });
    if (!first.ok) return;
    expect(first.card).toMatchObject({ title: "Page drafted: Rare plant box", subtitle: "Showcase look", warnings: 0, cta: "Open the page" });
    expect(first.card.outline?.[0]).toEqual({ name: "Hero", says: "One rare plant a month", shown: true });
    expect(first.summary).toContain("Drafted Rare plant box's page in the Showcase look. 0 checks to fix.");
    expect((await getSitePage(A, "box", { db }))!.draftBy).toBe("vizzy");

    // Nothing is live, so the draft is unpublished: writing again needs Replace the draft.
    expect(await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 409, error: "replace_needed" });
    expect(await call(A, { mode: "write", look: "paper", replace: true, scope: { campaignId: "box" } })).toMatchObject({ ok: true, saved: "rewritten" });
    // A whole draft is counted as a Vizzy build by the chat, never here.
    expect(counted).toEqual([]);
  });

  it("keeps a block hidden on the page hidden, in the plan and in the draft Vizzy writes", async () => {
    expect(await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } })).toMatchObject({ ok: true, saved: "created" });
    const page = (await getSitePage(A, "box", { db }))!;
    const faq = page.draft.blocks.find((b) => b.kind === "faq")!;
    const hid = await saveSitePageDraft(A, "box", setHidden(page.draft, faq.id, true), { db, tenant, check: async () => [], nowMs: NOW + 1000, expectUpdatedAt: page.updatedAt });
    expect(hid.ok).toBe(true);

    const plan = await call(A, { mode: "plan", scope: { campaignId: "box" } });
    expect(plan.ok && plan.summary).toContain("FAQ stays hidden, as it is on your page now");
    expect(plan.ok && plan.card.outline?.find((o) => o.name === "FAQ")).toMatchObject({ shown: false });

    expect(await call(A, { mode: "write", look: "paper", replace: true, scope: { campaignId: "box" } })).toMatchObject({ ok: true, saved: "rewritten" });
    const after = (await getSitePage(A, "box", { db }))!.draft.blocks.find((b) => b.kind === "faq")!;
    expect(after).toMatchObject({ id: faq.id, hidden: true, items: [{ answer: "We replace it free within 14 days." }] });
  });

  it("says which claims nothing proves were left out, and where to prove them (IDEA_OFFER_ENABLED)", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    expect((await setIdea(A, "box", { status: "testing", offer: { what: "A rare plant each month", claims: [{ word: "organic", proof: null }] } }, { db })).ok).toBe(true);
    const says = "Vizzy's words leave out “organic”, as nothing proves it yet. To use it, say what proves it on the idea's Overview, then ask again.";
    const drafted = await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } });
    expect(drafted.ok && drafted.summary).toContain(says);
    generate.mockResolvedValue(JSON.stringify({ heading: "Be first", line: "We'll write when boxes open." }));
    const block = { mode: "change", block: "waitlist", scope: { campaignId: "box" } };
    const asked = await call(A, { ...block, ask: "say they're organic" });
    expect(asked.ok && asked.summary).toContain(says);
    const same = await call(A, { ...block, ask: "say they're organic" });
    expect(asked.ok && asked.card.title).toMatch(/^Waitlist changed: /);
    expect(same.ok && same.summary).toMatch(/^The Waitlist stays as it was.*Vizzy's words leave out “organic”/);
    // The card above those words doesn't say the block changed.
    expect(same.ok && same.card.title).toMatch(/^Waitlist stays as it was: /);
    // An ask that makes no claim says nothing of one.
    generate.mockResolvedValue(JSON.stringify({ heading: "Be the first", line: "We'll write when boxes open." }));
    const plain = await call(A, { ...block, ask: "shorter" });
    expect(plain.ok && plain.summary).not.toContain("organic");
  });

  it("passes a failed write through, saving and counting nothing", async () => {
    generate.mockResolvedValue(null);
    expect(await call(A, { mode: "write", look: "paper", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 502, error: "write_failed" });
    expect(await getSitePage(A, "box", { db })).toBeNull();
    expect(counted).toEqual([]);
  });

  it("never plans, writes or changes another brand's page", async () => {
    await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
    for (const input of [{ mode: "plan" }, { mode: "write", look: "paper", replace: true }, { mode: "change", block: "hero", ask: "shorter" }, { mode: "change", look: "bold" }]) {
      const r = await call(B, { ...input, scope: { campaignId: "box" } });
      expect(r).toMatchObject({ ok: false, status: 404 });
    }
    expect(generate).not.toHaveBeenCalled();
    expect((await getSitePage(A, "box", { db }))!.draft.look).not.toBe("bold");
  });

  it("counts a block change once it saved, and never the same words, a failure or a look", async () => {
    await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
    generate.mockResolvedValueOnce(JSON.stringify({ eyebrow: "", heading: "A rare plant every month", lede: "With care notes.", button: "Join the list" }));
    const r = await call(A, { mode: "change", block: "hero", ask: "shorter", scope: { campaignId: "box" } });
    expect(r).toMatchObject({ ok: true, saved: "rewritten" });
    if (!r.ok) return;
    expect(r.card.title).toBe("Hero changed: Rare plant box");
    expect(r.summary).toContain("Changed the Hero on Rare plant box's page draft.");
    expect(counted).toEqual(["page_block_change"]);
    expect(blockOf((await getSitePage(A, "box", { db }))!.draft, "hero").heading).toBe("A rare plant every month");

    // The same words again: nothing saved, nothing counted.
    generate.mockResolvedValueOnce(JSON.stringify({ eyebrow: "", heading: "A rare plant every month", lede: "With care notes.", button: "Join the list" }));
    expect(await call(A, { mode: "change", block: "hero", ask: "shorter", scope: { campaignId: "box" } })).toMatchObject({ ok: true, saved: "none" });
    // A failure.
    generate.mockResolvedValueOnce(null);
    expect(await call(A, { mode: "change", block: "hero", ask: "shorter", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 502, error: "change_failed" });
    // A look: no model call.
    generate.mockClear();
    const look = await call(A, { mode: "change", look: "bold", scope: { campaignId: "box" } });
    expect(look).toMatchObject({ ok: true, saved: "rewritten" });
    if (look.ok) expect(look.summary).toContain("now in the Bold look. No credits used.");
    // The look it's in already: the card says so, and nothing is saved.
    const again = await call(A, { mode: "change", look: "bold", scope: { campaignId: "box" } });
    expect(again).toMatchObject({ ok: true, saved: "none", card: { title: "Already in the Bold look: Rare plant box" } });
    expect(generate).not.toHaveBeenCalled();
    expect(counted).toEqual(["page_block_change"]);
  });

  it("answers no_page for a change before the idea has a page", async () => {
    expect(await call(A, { mode: "change", look: "bold", scope: { campaignId: "box" } })).toMatchObject({ ok: false, status: 404, error: "no_page" });
  });
});

describe("the page card's blocks", () => {
  it("counts a Leaderboard as hidden while the checks say its idea has no leaderboard", () => {
    const draft = fullPage("paper");
    const board = draft.blocks.find((b) => b.kind === "leaderboard")!;
    const off: PageCheck[] = [{ code: "leaderboard", blockId: board.id, stops: false, message: "The Leaderboard is on the page, but its leaderboard is off." }];
    const row = (checks: PageCheck[]) => draftOutline(draft, checks).find((o) => o.name === "Leaderboard")!;
    expect(row([]).shown).toBe(true);
    expect(row(off)).toMatchObject({ shown: false, says: "hidden" });
    const page = { campaignId: "box", draft } as SitePage;
    const shown = (checks: PageCheck[]) => pageCard(page, "Page drafted", checks).stats?.[0]?.value;
    expect(shown(off)).toBe(Number(shown([])) - 1);
  });
});
