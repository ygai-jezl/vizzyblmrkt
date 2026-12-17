import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The idea's address draws its live page made from blocks (SITES_BLOCKS_ENABLED), and every link
 * people already shared keeps working: ?ref= credits the sharer, ?verified=1&rt= shows You're in
 * with the share link, ?t= names the brand on the shared host. The form's parts are stand-ins that
 * show what they were given; the brand, the idea and its page are stand-ins too.
 */

const h = vi.hoisted(() => ({
  campaign: {} as Record<string, unknown>,
  live: null as Record<string, unknown> | null,
  signups: [] as Array<Record<string, unknown>>,
  waves: [] as Array<Record<string, unknown>>,
  product: null as Record<string, unknown> | null,
  resolved: [] as unknown[],
  takenDown: false,
  board: [] as Array<Record<string, unknown>>,
  boardReads: 0,
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: async () => h.takenDown }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => ({ host: "acme.example", "x-forwarded-proto": "https" })[k.toLowerCase()] ?? null }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  permanentRedirect: (to: string) => {
    throw new Error(`308 ${to}`);
  },
  redirect: (to: string) => {
    throw new Error(`307 ${to}`);
  },
}));
const TENANT = { id: "ten_A", tenantName: "Fernhill Plants", defaultLocale: "en", supportedLocales: ["en", "fr"], look: { key: "friendly" } };
vi.mock("@/lib/tenant", () => ({
  resolveTenantForRequest: vi.fn(async (args: unknown) => {
    h.resolved.push(args);
    return { tenantId: "ten_A", region: "us", source: (args as { tenantId?: string }).tenantId ? "tenant_param" : "host" };
  }),
  getTenantById: vi.fn(async () => TENANT),
  forTenant: () => ({
    campaigns: { getById: async (id: string) => (id === "camp1" ? h.campaign : null) },
    signups: { count: async () => 1204, find: async () => h.signups },
    sitePages: { getById: async () => (h.live ? { id: "camp1", liveVersion: 2 } : null) },
    sitePageVersions: { getById: async (id: string) => (h.live && id === "camp1_v2" ? h.live : null) },
    inviteWaves: { find: async () => h.waves },
    productConnections: { getById: async () => h.product },
  }),
}));
vi.mock("@/lib/waitlist/leaderboard", () => ({
  getLeaderboard: async () => {
    h.boardReads++;
    return h.board;
  },
}));
vi.mock("@/lib/i18n/launchTranslations", async (orig) => ({
  ...(await orig<object>()),
  approvedLaunchLanguages: async () => ["fr"],
  approvedLaunchWords: async () => null,
}));
vi.mock("@/lib/waitlist/postSignup", () => ({
  buildSharePayload: async (_ctx: unknown, _c: unknown, signup: { referralToken: string }) => ({
    hideCounts: false,
    rank: 12,
    amountReferred: 0,
    referralLink: `https://acme.example/waitlist/camp1?ref=${signup.referralToken}`,
    shareMessage: "Join me",
    enabledSharePlatforms: [],
  }),
}));
vi.mock("@/components/waitlist/SignupForm", () => ({
  SignupForm: (p: { referredBySignupToken?: string; joinButtonLabel: string; buttonColor: string }) =>
    createElement("form", { "data-ref": p.referredBySignupToken ?? "", "data-button": p.buttonColor }, p.joinButtonLabel),
}));
vi.mock("@/components/waitlist/SignupSuccess", () => ({
  SignupSuccess: (p: { referralLink: string; rank: number }) => createElement("div", { "data-success": p.referralLink, "data-rank": p.rank }),
}));

const { hostedMetadata, renderHostedPage } = await import("./hosted");
const { draftPageParts } = await import("@/components/sites/blocks/renderBlockPage");
const { BlockPage } = await import("@/components/sites/blocks/BlockPage");

const CAMPAIGN = {
  id: "camp1",
  tenantId: "ten_A",
  waitlistName: "Fernhill Sensor",
  configurationStyleJson: { joinButtonLabel: "Save my place" },
  questions: [],
  requiredContactDetail: "EMAIL",
  usesFirstnameLastname: false,
  hideCounts: false,
};
const LIVE = {
  id: "camp1_v2",
  campaignId: "camp1",
  number: 2,
  draft: {
    look: "friendly",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants that tell you when they're thirsty", lede: "A small sensor for each pot.", button: "Save my place" },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "" },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: "Fernhill Plants", contact: "" },
    ],
  },
};

function blocksOn() {
  for (const n of ["SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"]) vi.stubEnv(n, "true");
}
const render = async (sp: Record<string, string> = {}, lang: string | null = null) => renderToStaticMarkup((await renderHostedPage("camp1", sp, lang)) as ReactElement);
const isBlockPage = (html: string) => html.includes('<div class="ygp"');

beforeEach(() => {
  vi.unstubAllEnvs();
  h.campaign = { ...CAMPAIGN };
  h.live = structuredClone(LIVE);
  h.signups = [];
  h.waves = [];
  h.product = null;
  h.resolved = [];
  h.takenDown = false;
  h.board = [];
  h.boardReads = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the idea's address", () => {
  it("draws the live page in its look, with the form in the Waitlist block", async () => {
    blocksOn();
    const html = await render();
    expect(isBlockPage(html)).toBe(true);
    expect(html).toContain('data-look="friendly"');
    expect(html).toMatch(/<h1[^>]*>Plants that tell you when they&#x27;re thirsty<\/h1>/);
    expect(html).toMatch(/<section id="join"[^>]*>.*<form[^>]*>Save my place<\/form>/s);
    expect(html).toContain("Join 1,204 others");
  });

  it("is today's page with the switch off, published version or not", async () => {
    const html = await render();
    expect(isBlockPage(html)).toBe(false);
    expect(html).toContain("Fernhill Sensor");
  });

  it("is today's page before the first publish", async () => {
    blocksOn();
    h.live = null;
    expect(isBlockPage(await render())).toBe(false);
  });

  it("takes its title and description from the Hero", async () => {
    blocksOn();
    expect(await hostedMetadata("camp1", {}, null)).toEqual({ title: "Plants that tell you when they're thirsty", description: "A small sensor for each pot." });
  });
});

describe("links people already shared", () => {
  it("?ref= passes the sharer's token to the form, so they are credited", async () => {
    blocksOn();
    expect(await render({ ref: "rt_sharer" })).toContain('data-ref="rt_sharer"');
  });

  it("?verified=1&rt= shows You're in inside the Waitlist block, with the share link back to the address", async () => {
    blocksOn();
    h.signups = [{ id: "camp1-s1", referralToken: "rt_new", status: "verified_active" }];
    const html = await render({ verified: "1", rt: "rt_new" });
    expect(isBlockPage(html)).toBe(true);
    expect(html).toMatch(/<section id="join"[^>]*>.*data-success="https:\/\/acme.example\/waitlist\/camp1\?ref=rt_new"/s);
    expect(html).not.toContain("<form");
  });

  it("?t= names the brand on the shared host, as before", async () => {
    blocksOn();
    await render({ t: "ten_A" });
    expect(h.resolved[0]).toMatchObject({ tenantId: "ten_A" });
  });

  it("a language address keeps today's translated page", async () => {
    blocksOn();
    for (const n of ["PAGE_LANGUAGES_ENABLED", "ASSET_TRANSLATIONS_ENABLED", "LANGUAGE_READERS_ENABLED", "CONTENT_LANGUAGE_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED"]) vi.stubEnv(n, "true");
    const html = await render({}, "fr");
    expect(isBlockPage(html)).toBe(false);
  });
});

describe("by the idea's status", () => {
  it("shows today's page while exploring", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, idea: { status: "exploring" } };
    expect(isBlockPage(await render())).toBe(false);
    expect(await hostedMetadata("camp1", {}, null)).toEqual({});
  });

  it("adds the waves line and the next drafted wave's size once validated", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, idea: { status: "validated" } };
    h.waves = [{ status: "draft", size: 150, createdAt: "2026-12-10T00:00:00Z" }];
    const html = await render();
    expect(html).toContain("We invite people in waves, in the order they joined.");
    expect(html).toContain("Places in the next wave: 150");
  });

  it("turns Join into Get started once launched with a product", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, idea: { status: "launched", productConnectionId: "pcn_app" } };
    h.product = { status: "active", signupUrl: "https://app.fernhill.example/start" };
    const html = await render();
    expect(html).toContain('href="https://app.fernhill.example/start"');
    expect(html).toContain("Get started");
    expect(html).toContain("On the list? Your invite is on its way.");
    expect(html).not.toContain("<form");
  });

  it("shows the closed state with the status check on a closed list", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, archivedAt: "2026-12-12T00:00:00Z" };
    const html = await render();
    expect(isBlockPage(html)).toBe(true);
    expect(html).not.toContain("<form");
  });
});

describe("the Leaderboard and Status check blocks", () => {
  /** The live page with these blocks just above the Footer. */
  function liveWith(...extra: Array<Record<string, unknown>>) {
    const draft = (h.live as { draft: { blocks: unknown[] } }).draft;
    draft.blocks = [...draft.blocks.slice(0, -1), ...extra, draft.blocks[draft.blocks.length - 1]];
  }
  const ROWS = [{ rank: 1, amount_referred: 4, first_name: "Ana", last_name: "S.", email: "a***@e***.com", phone: null }];

  it("reads the leaderboard only for a page that shows one, and draws its masked rows", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, usesLeaderboard: true, leaderboardLength: 3 };
    h.board = ROWS;
    expect(await render()).not.toContain("Ana S.");
    expect(h.boardReads).toBe(0);
    liveWith({ id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "" });
    const html = await render();
    expect(h.boardReads).toBe(1);
    expect(html).toContain("Top inviters");
    expect(html).toContain("Ana S.");
    expect(html).toContain("4 referrals");
    expect(html).not.toContain("a***@");
  });

  it("draws no Leaderboard when the idea has none", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, usesLeaderboard: false, leaderboardLength: 3 };
    h.board = ROWS;
    liveWith({ id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "" });
    const html = await render();
    expect(html).not.toContain('class="ygp-board"');
    expect(h.boardReads).toBe(0);
  });

  it("has Check your place once: under the form, or open in the Status check block", async () => {
    blocksOn();
    const before = await render();
    expect(before.match(/Signed up before\?/g)).toHaveLength(1);
    liveWith({ id: "status_check", kind: "status_check", hidden: false, heading: "Already on the list?", line: "" });
    const html = await render();
    expect(html).not.toContain("Signed up before?");
    expect(html.match(/Enter the email you signed up with\./g)).toHaveLength(2);
    expect(html.match(/<input[^>]*type="email"[^>]*aria-label="Enter the email you signed up with\."/g)).toHaveLength(1);
    expect(html).toMatch(/<section class="ygp-status"[^>]*><h2[^>]*>Already on the list\?<\/h2><form/);
  });

  it("reads the leaderboard for the editor only with the full editor on, or a Leaderboard on the page", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, usesLeaderboard: true, leaderboardLength: 3 };
    h.board = ROWS;
    const ctx = { tenantId: "ten_A", region: "us", source: "idtoken" } as const;
    const plain = (h.live as { draft: never }).draft;
    const off = await draftPageParts(ctx, h.campaign as never, TENANT as never, plain);
    expect(off.leaderboard).toBeNull();
    expect(h.boardReads).toBe(0);
    liveWith({ id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "" });
    const withBoard = await draftPageParts(ctx, h.campaign as never, TENANT as never, (h.live as { draft: never }).draft);
    expect(withBoard.leaderboard).toHaveLength(1);
    expect(h.boardReads).toBe(1);
  });

  it("draws the same Leaderboard and Status check in the editor's preview as on the address", async () => {
    blocksOn();
    for (const n of ["SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "SITES_FULL_EDITOR_ENABLED"]) vi.stubEnv(n, "true");
    h.campaign = { ...CAMPAIGN, usesLeaderboard: true, leaderboardLength: 3 };
    h.board = ROWS;
    const parts = await draftPageParts({ tenantId: "ten_A", region: "us", source: "idtoken" }, h.campaign as never, TENANT as never, (h.live as { draft: never }).draft);
    // With the full editor on, read whenever the idea has a leaderboard, so a block added in the editor draws at once.
    expect(parts.leaderboard).toEqual([{ rank: 1, name: "Ana S.", referrals: "4 referrals" }]);
    expect(parts.status).not.toBeNull();
    liveWith(
      { id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "" },
      { id: "status_check", kind: "status_check", hidden: false, heading: "Already on the list?", line: "" },
    );
    const draft = (h.live as { draft: never }).draft;
    const preview = renderToStaticMarkup(
      createElement(BlockPage, { draft, tokens: parts.tokens[(draft as { look: "friendly" }).look], locale: parts.locale, dir: parts.dir, brandName: parts.brandName, t: (k: string) => parts.words[k] ?? k, count: parts.count, notes: parts.notes, form: parts.form, status: parts.status, leaderboard: parts.leaderboard, footer: parts.footer }),
    );
    const address = await render();
    const section = (html: string, cls: string) => html.match(new RegExp(`<section class="${cls}"[\\s\\S]*?</section>`))?.[0];
    expect(section(preview, "ygp-board")).toBeDefined();
    expect(section(preview, "ygp-board")).toBe(section(address, "ygp-board"));
    expect(section(preview, "ygp-status")?.replace(/<form[\s\S]*$/, "")).toBe(section(address, "ygp-status")?.replace(/<form[\s\S]*$/, ""));
  });

  it("keeps the status check on a closed list, once", async () => {
    blocksOn();
    h.campaign = { ...CAMPAIGN, archivedAt: "2026-12-12T00:00:00Z" };
    liveWith({ id: "status_check", kind: "status_check", hidden: false, heading: "Already on the list?", line: "" });
    const html = await render();
    expect(html).not.toContain("Signed up before?");
    expect(html.match(/aria-label="Enter the email you signed up with\."/g)).toHaveLength(1);
  });
});

describe("Report this page and take downs (SITES_PUBLISH_ENABLED)", () => {
  const publishOn = () => {
    blocksOn();
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
  };

  it("puts Report this page on the block page and on today's page, keeping ?t=", async () => {
    publishOn();
    expect(await render()).toContain('href="/report?idea=camp1" rel="nofollow"');
    h.live = null;
    const today = await render({ t: "ten_A" });
    expect(isBlockPage(today)).toBe(false);
    expect(today).toContain('href="/report?idea=camp1&amp;t=ten_A"');
  });

  it("has no report link with the switch off", async () => {
    blocksOn();
    expect(await render()).not.toContain("/report?idea=");
    h.live = null;
    expect(await render()).not.toContain("/report?idea=");
  });

  it("is not found once taken down, on the block page, today's page and a language address, and kept out of search", async () => {
    publishOn();
    h.takenDown = true;
    await expect(render()).rejects.toThrow("NOT_FOUND");
    h.live = null;
    await expect(render()).rejects.toThrow("NOT_FOUND");
    await expect(render({}, "fr")).rejects.toThrow("NOT_FOUND");
    expect(await hostedMetadata("camp1", {}, null)).toEqual({ robots: { index: false, follow: false } });
  });
});

