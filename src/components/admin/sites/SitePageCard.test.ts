import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Ask Vizzy to write it, beside Make a page (VIZZY_SITES_ENABLED): shown only when the server says
// this admin's brand has it, and only where there is a chat to ask in.

const shell = vi.hoisted(() => ({ value: { ask: vi.fn() } as { ask: (t: string) => void } | null }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => shell.value }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));

const { SitePageCard } = await import("./SitePageCard");

const html = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SitePageCard, { campaignId: "box", one: "idea", canEdit: true, page: null, address: "https://pages.example.test/box", ...props } as never));

describe("SitePageCard", () => {
  it("says the draft is saved, beside the version badge", () => {
    const out = html({ page: { liveVersion: 1, draftChanged: false, updatedAt: "2026-12-18T16:42:10Z" } });
    expect(out).toContain("Live version 1");
    expect(out).toContain(">Draft saved<");
  });

  it("offers Ask Vizzy to write it beside Make a page when the server says so", () => {
    const out = html({ askVizzy: { idea: "Rare plant box" } });
    expect(out).toContain("Make a page");
    expect(out).toContain("Ask Vizzy to write it");
  });

  it("leaves it out when off or not included, once a page exists, after a take down, or with no chat", () => {
    expect(html({})).not.toContain("Ask Vizzy");
    expect(html({ askVizzy: { idea: "Rare plant box" }, page: { liveVersion: null, draftChanged: true } })).not.toContain("Ask Vizzy");
    expect(html({ askVizzy: { idea: "Rare plant box" }, notice: "Taken down." })).not.toContain("Ask Vizzy");
    shell.value = null;
    const out = html({ askVizzy: { idea: "Rare plant box" } });
    shell.value = { ask: vi.fn() };
    expect(out).not.toContain("Ask Vizzy");
  });
});
