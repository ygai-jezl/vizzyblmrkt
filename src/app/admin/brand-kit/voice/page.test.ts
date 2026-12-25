import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Brand voice: what Vizzy learned from articles and from angles shows under the voice, each
// only while its own learning is on, and a card that can't be read never takes the page down.
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/components/admin/brand-kit/BrandVoiceEditor", () => ({ BrandVoiceEditor: () => null }));
const views = vi.hoisted(() => ({ editLearnedView: vi.fn(async (_ctx: unknown, loop: { loop: string }): Promise<unknown> => ({ loop: loop.loop, role: "admin", paused: false, channels: [] })) }));
vi.mock("@/lib/loops/editLoops/view", () => views);

const { default: BrandVoicePage } = await import("./page");
const { ANGLE_CARD_TITLE } = await import("@/lib/loops/editLoops/angleWords");
const { ARTICLE_CARD_TITLE } = await import("@/lib/loops/editLoops/articleWords");

const CTX = { tenantId: "ten_acme", region: "us", userId: "usr_maya", role: "admin", source: "idtoken" };
const ARTICLES = ["CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED", "BLOG_EDITS_LEARNING_ENABLED"];
const ANGLES = ["CREATE_SUGGEST_ANGLE_ENABLED", "LOOPS_ENABLED", "AI_DRAFTS_KEPT_ENABLED", "PICKS_KEPT_ENABLED", "ANGLE_LEARNING_ENABLED"];
const page = async () => renderToStaticMarkup((await BrandVoicePage()) as ReactElement);

beforeEach(() => {
  session.requireAdminContext.mockResolvedValue(CTX);
  views.editLearnedView.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("what Vizzy learned, on Brand voice", () => {
  it("shows neither card, and reads nothing, while both kinds of learning are off", async () => {
    const html = await page();
    for (const title of [ARTICLE_CARD_TITLE, ANGLE_CARD_TITLE]) expect(html).not.toContain(title);
    expect(views.editLearnedView).not.toHaveBeenCalled();
  });

  it("shows the angles under the articles, each at the anchor its Go back cards link to", async () => {
    for (const sw of [...ARTICLES, ...ANGLES]) vi.stubEnv(sw, "true");
    const html = await page();
    expect(html.indexOf('id="learned-articles"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="learned-angles"')).toBeGreaterThan(html.indexOf('id="learned-articles"'));
    expect(views.editLearnedView.mock.calls.map(([ctx, loop]) => [ctx, loop.loop])).toEqual([[CTX, "article"], [CTX, "angle"]]);
  });

  it("shows the angles alone, and only with every switch they need", async () => {
    for (const sw of ANGLES) vi.stubEnv(sw, "true");
    const html = await page();
    expect(html).toContain(ANGLE_CARD_TITLE);
    expect(html).not.toContain(ARTICLE_CARD_TITLE);
    vi.stubEnv("PICKS_KEPT_ENABLED", "false");
    expect(await page()).not.toContain(ANGLE_CARD_TITLE);
  });

  it("still shows the voice and the other card when one can't be read", async () => {
    for (const sw of [...ARTICLES, ...ANGLES]) vi.stubEnv(sw, "true");
    views.editLearnedView.mockRejectedValueOnce(new Error("down"));
    const html = await page();
    expect(html).toContain("Brand voice");
    expect(html).not.toContain(ARTICLE_CARD_TITLE);
    expect(html).toContain(ANGLE_CARD_TITLE);
  });
});
