import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageStyleCard } from "@/components/admin/brand-kit/ImageStyleCard";
import type { StyleOffer } from "@/lib/content/imageStyle/offers";

const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenants = vi.hoisted(() => ({ getTenantById: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), ...tenants }));
const offers = vi.hoisted(() => ({ styleOffers: vi.fn() }));
vi.mock("@/lib/content/imageStyle/offers", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/content/imageStyle/offers")>()), ...offers }));
const { default: Page } = await import("./page");

/** Brand, Image style: the styles a team keeps picking reach the card that offers them (Work task 54). */

const CTX = { tenantId: "ten_A", region: "us", userId: "usr_1", role: "admin", source: "idtoken" };
const STYLE = { defaultStyleId: "illustration", channels: {} };
const OFFER: StyleOffer = { channel: "linkedin", styleId: "soft_3d", now: "illustration", times: 4, of: 5 };

/** The props the page gives a component, wherever it draws it. */
function propsOf(tree: ReactNode, type: unknown): Record<string, unknown> | null {
  for (const node of Children.toArray(tree)) {
    if (!isValidElement(node)) continue;
    const { props } = node as ReactElement<{ children?: ReactNode }>;
    if (node.type === type) return props as Record<string, unknown>;
    const inside = propsOf(props.children, type);
    if (inside) return inside;
  }
  return null;
}

beforeEach(() => {
  session.requireAdminContext.mockResolvedValue(CTX);
  tenants.getTenantById.mockResolvedValue({ id: "ten_A", imageStyle: STYLE });
  offers.styleOffers.mockReset().mockResolvedValue([OFFER]);
});
afterEach(() => vi.unstubAllEnvs());

describe("Brand, Image style", () => {
  it("offers what the team keeps picking over the style that is saved", async () => {
    expect(propsOf(await Page(), ImageStyleCard)).toMatchObject({ initial: STYLE, canEdit: true, offers: [OFFER] });
    expect(offers.styleOffers).toHaveBeenCalledWith(CTX, STYLE);
    tenants.getTenantById.mockResolvedValue({ id: "ten_A" });
    await Page();
    expect(offers.styleOffers).toHaveBeenLastCalledWith(CTX, null);
  });

  it("opens without them when they can't be read, and logs none of what failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    offers.styleOffers.mockRejectedValue(new Error("ten_A soft_3d"));
    expect(propsOf(await Page(), ImageStyleCard)).toMatchObject({ initial: STYLE, offers: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("soft_3d");
    warn.mockRestore();
  });
});
