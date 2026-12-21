import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import type { SitePageView as View } from "@/lib/sites/pages/admin";
import { SITE_CANVAS_WORDS, SITE_PAGE_WORDS } from "@/lib/sites/words";

// The ways into the page canvas (SITES_CANVAS_ENABLED): Open canvas on the Your page card and on the
// page view, and an idea's header and tabs stepping aside on the canvas.

const segment = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSelectedLayoutSegment: () => segment.value }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));

const { SitePageCard } = await import("./SitePageCard");
const { SitePageView } = await import("./SitePageView");
const { LaunchChrome } = await import("../LaunchChrome");

const card = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SitePageCard, { campaignId: "box", one: "idea", canEdit: true, page: { liveVersion: 1, draftChanged: false, updatedAt: "2026-12-18T16:42:10Z" }, address: "https://pages.example.test/box", ...props } as never));

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const draft = firstDraft({ waitlistName: "Rare plant box", productName: "Box", hideCounts: false, configurationStyleJson: {} }, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
const initial: View = { campaignId: "box", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-12T09:00:00.000Z", liveVersion: 1, liveSince: null, versions: [], exploring: false, takenDown: false };
const view = (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(SitePageView, {
      initial,
      parts: { tokens, locale: "en", dir: "ltr", brandName: "Fernhill Plants", words: {}, count: null, notes: [], form: null, status: null, leaderboard: null, footer: { privacyUrl: null, privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null } },
      one: "idea",
      canEdit: true,
      address: "https://pages.example.test/box",
      previewUrl: "https://pages.example.test/preview",
      ...props,
    } as never),
  );

describe("Open canvas", () => {
  it("comes first on the Your page card, back to the widget tab, once there is a page", () => {
    const out = card({ canvas: true });
    expect(out).toContain('href="/admin/launches/box/canvas?from=%2Fadmin%2Flaunches%2Fbox%2Fwidget"');
    expect(out.indexOf(SITE_CANVAS_WORDS.open)).toBeLessThan(out.indexOf(SITE_PAGE_WORDS.edit));
    expect(card({})).not.toContain(SITE_CANVAS_WORDS.open);
    expect(card({ canvas: true, page: null })).not.toContain(SITE_CANVAS_WORDS.open);
  });

  it("sits beside Edit page on the page view, and not while editing", () => {
    const out = view({ canvas: "/admin/launches/box/canvas" });
    expect(out).toContain('href="/admin/launches/box/canvas"');
    expect(out).toContain(SITE_CANVAS_WORDS.open);
    expect(view({})).not.toContain(SITE_CANVAS_WORDS.open);
    expect(view({ canvas: "/admin/launches/box/canvas", startEditing: true })).not.toContain(SITE_CANVAS_WORDS.open);
  });
});

describe("LaunchChrome", () => {
  const chrome = createElement("nav", { "data-tabs": "" }, "Overview");
  const draw = () => renderToStaticMarkup(createElement(LaunchChrome, { chrome } as { chrome: ReactNode; children: ReactNode }, createElement("p", null, "the tab")));

  it("draws the header and tabs around a tab", () => {
    segment.value = "widget";
    expect(draw()).toContain("data-tabs");
    segment.value = null;
    expect(draw()).toContain("data-tabs");
  });

  it("leaves them out on the canvas", () => {
    segment.value = "canvas";
    const out = draw();
    segment.value = null;
    expect(out).not.toContain("data-tabs");
    expect(out).toBe("<p>the tab</p>");
  });
});
