import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not_found");
  },
}));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/components/admin/lifecycle/JourneyEditor", () => ({ JourneyEditor: () => null }));
const { default: Page } = await import("./page");

/** A journey's page, opened at one email's settings by Review's card about it (Work task 54). */

const open = async (search: Record<string, string | string[]>) =>
  ((await Page({ params: Promise.resolve({ journeyId: "lj_1" }), searchParams: Promise.resolve(search) })) as ReactElement<Record<string, unknown>>).props;

beforeEach(() => {
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", userId: "usr_1", role: "admin", source: "idtoken" });
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a journey's page", () => {
  it("opens at the email its address names, in the pool it names, and otherwise as always", async () => {
    expect(await open({ pool: "p_later", email: "i_two" })).toEqual({ journeyId: "lj_1", canEdit: true, openAt: { poolId: "p_later", itemId: "i_two" } });
    // Half an address, or one given twice, names no email.
    for (const search of [{}, { pool: "p_later" }, { email: "i_two" }, { pool: ["p_later", "p_first"], email: "i_two" }, { pool: "p_later", email: ["i_two", "i_one"] }] as Array<Record<string, string | string[]>>) {
      expect((await open(search)).openAt, JSON.stringify(search)).toBeNull();
    }
  });

  it("gives a member the same page to read", async () => {
    session.requireAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", userId: "usr_2", role: "member", source: "idtoken" });
    expect(await open({ pool: "p_later", email: "i_two" })).toMatchObject({ canEdit: false, openAt: { poolId: "p_later", itemId: "i_two" } });
  });
});
