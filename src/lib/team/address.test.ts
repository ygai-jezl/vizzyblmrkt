import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { isTeamAddress } from "./address";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "api_key" };

function world() {
  const db = new FakeFirestore();
  db.seed("tenant_users", "ten_A_usr_row", { tenantId: "ten_A", userId: "usr_row", role: "member" });
  return db;
}

const users = {
  "row@example.com": { uid: "usr_row", email: "row@example.com", tenantId: null },
  "claims@example.com": { uid: "usr_claims", email: "claims@example.com", tenantId: "ten_A" },
  "elsewhere@example.com": { uid: "usr_other", email: "elsewhere@example.com", tenantId: "ten_B" },
};
const byEmail = async (email: string) => users[email as keyof typeof users] ?? null;

describe("isTeamAddress", () => {
  it("is yes for someone with a row on the brand, or claims that put them on it", async () => {
    const db = world();
    expect(await isTeamAddress(ctx, "row@example.com", { db, byEmail })).toBe(true);
    expect(await isTeamAddress(ctx, " Claims@Example.com ", { db, byEmail })).toBe(true);
  });

  it("is no for someone on another brand, someone unknown, and no address", async () => {
    const db = world();
    expect(await isTeamAddress(ctx, "elsewhere@example.com", { db, byEmail })).toBe(false);
    expect(await isTeamAddress(ctx, "stranger@example.com", { db, byEmail })).toBe(false);
    expect(await isTeamAddress(ctx, "", { db, byEmail })).toBe(false);
    expect(await isTeamAddress(ctx, null, { db, byEmail })).toBe(false);
  });

  it("is no when the user found has a different address", async () => {
    const db = world();
    expect(await isTeamAddress(ctx, "row@example.com", { db, byEmail: async () => ({ uid: "usr_row", email: "other@example.com" }) })).toBe(false);
  });

  it("never throws: a lookup that fails counts as no", async () => {
    const db = world();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await isTeamAddress(ctx, "row@example.com", { db, byEmail: async () => { throw new Error("auth down"); } })).toBe(false);
    warn.mockRestore();
  });
});
