import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogScreen } from "@/lib/work/screens";
import { shipPath } from "@/lib/work/shipPath/path";
import type { ShipCard } from "@/lib/work/shipPath/read";
import { NO_LOG_AGENTS } from "@/lib/work/taskAgents";
import { at, notesApp } from "@/lib/work/testing/shipPath";

/**
 * Work's Log page with How you ship above Today (Work task 63), and as it was without it. Made-up
 * Lumen Notes; the screen and the card are what their own reads give (screens.ts, shipPath/read.ts).
 */

const mocks = vi.hoisted(() => ({ logScreen: vi.fn(), shipCardFor: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/work/log",
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_lumen", region: "us", userId: "uid_nina", role: "admin", source: "idtoken" }) }));
const scope = { organisationId: "org_ten_lumen", organisationName: "Lumen", view: "organisation", session: { id: "ten_lumen", name: "Lumen Notes" }, brands: [] };
vi.mock("@/lib/work/screens", () => ({ screenScope: async () => ({ ok: true, scope }), logScreen: mocks.logScreen }));
vi.mock("@/lib/work/shipPath/read", () => ({ shipCardFor: mocks.shipCardFor }));
const { default: WorkLogPage } = await import("./page");

const screen = (today: boolean): LogScreen => ({
  name: "Lumen",
  view: "organisation",
  owner: true,
  oneBrand: false,
  multiBrand: false,
  member: false,
  sessionBrand: { id: "ten_lumen", name: "Lumen Notes" },
  canImport: false,
  canDelete: false,
  workVizzy: false,
  ideaWords: false,
  workDelivery: true,
  me: "uid_nina",
  day: { day: "2026-11-25", entries: [], inFlight: [], moved: [], decisions: [], rail: [], today, timeZone: "Europe/London", tasks: {}, planTitles: {}, regionsDown: [], capped: false, carry: 0, drafts: null, draftsAtLeast: false },
  openCount: 3,
  checks: [],
  names: {},
  brandNames: { ten_lumen: "Lumen Notes" },
  openTasks: [],
  logBrands: [{ id: "ten_lumen", name: "Lumen Notes" }],
  wholeBusiness: false,
  draft: null,
  agents: NO_LOG_AGENTS,
});
const card: ShipCard = { repos: [{ provider: "github", repo: "Lumen-Example/notes-app", path: shipPath(notesApp().tasks)!, at: at(120), followed: true, github: { readAt: at(120), from: null, why: null, triedAt: at(120) } }], more: 0, agents: true };
const draw = async (query: Record<string, string> = {}) => renderToStaticMarkup(await WorkLogPage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  mocks.logScreen.mockReset().mockImplementation(async (_scope, day: string | null) => ({ ok: true, screen: screen(day === null) }));
  mocks.shipCardFor.mockReset().mockResolvedValue(card);
});
afterEach(() => vi.unstubAllEnvs());

describe("Work's Log page", () => {
  it("shows How you ship between the tabs and Today, for the person's own scope", async () => {
    const html = await draw();
    const order = ["Tasks", "How you ship", "Lumen-Example/notes-app", "Promotion from dev to main", "In flight"].map((w) => html.indexOf(w));
    expect(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1]!)), `${order}`).toBe(true);
    expect(mocks.shipCardFor).toHaveBeenCalledWith(scope);
  });

  it("is as it was with no path to show, and with the switch off", async () => {
    const html = await draw();
    mocks.shipCardFor.mockResolvedValue(null);
    const without = await draw();
    expect(without).not.toContain("How you ship");
    // Only the card is new.
    const start = html.indexOf('<section aria-labelledby="wk-ship-h"');
    expect(html.slice(0, start) + html.slice(html.indexOf("</section>", start) + "</section>".length)).toBe(without);
  });

  it("never reads or shows it on a past day, or when the day can't be shown", async () => {
    expect(await draw({ day: "2026-11-20" })).not.toContain("How you ship");
    expect(mocks.shipCardFor).not.toHaveBeenCalled();
    mocks.logScreen.mockResolvedValue({ ok: false, message: "That day can't be shown." });
    expect(await draw()).not.toContain("How you ship");
  });
});
