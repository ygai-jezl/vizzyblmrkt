import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewItem } from "@/lib/review/summary";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const summary = vi.hoisted(() => ({ loadReview: vi.fn() }));
vi.mock("@/lib/review/summary", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/review/summary")>()), ...summary }));
const { ReviewHub } = await import("./ReviewHub");

/** Review's page with the card about a journey email whose AI lines keep being turned down (Work task 54). */

const ITEM: ReviewItem = {
  id: "lines:abc",
  kind: "lines_turned_down",
  title: "“Week one” in Welcome",
  detail: "Of the last 10 AI lines your team decided for this email, 8 were swapped for the standard version or skipped.",
  href: "/admin/lifecycle/lj_welcome?pool=p_first&email=i_week_one",
  action: "Open the email",
  turnedDown: { journeyId: "lj_welcome", poolId: "p_first", itemId: "i_week_one" },
};
async function page(role: "admin" | "member"): Promise<string> {
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", userId: "usr_1", role, source: "idtoken" });
  return renderToStaticMarkup((await ReviewHub()) as ReactElement);
}

beforeEach(() => summary.loadReview.mockResolvedValue({ aiLines: 0, items: [ITEM] }));

describe("the card on Review's page", () => {
  it("shows the count in full, the way to the setting and Not now", async () => {
    const html = await page("admin");
    expect(html).toContain("AI lines your team turns down");
    // Never cut short on one line: the count is why the card is here.
    expect(html).toContain(`<p class="text-xs text-shell-muted text-pretty">${ITEM.detail}</p>`);
    expect(html).toContain(`href="${ITEM.href.replace("&", "&amp;")}"`);
    expect(html).toMatch(/<button[^>]*>Not now<\/button>/);
  });

  it("has no Not now for a person who can't press it", async () => {
    const html = await page("member");
    expect(html).toContain(ITEM.detail);
    expect(html).not.toContain("Not now</button>");
  });
});
