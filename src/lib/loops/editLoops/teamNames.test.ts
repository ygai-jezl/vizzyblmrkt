import { beforeEach, describe, expect, it, vi } from "vitest";

// Firebase Auth's users, as it gives them: everything above it is the real code.
const auth = vi.hoisted(() => ({
  people: [] as Array<{ uid: string; displayName?: string; email: string; customClaims?: Record<string, unknown> }>,
  getUsers: vi.fn(async (ids: Array<{ uid: string }>) => ({ users: auth.people.filter((p) => ids.some((i) => i.uid === p.uid)) })),
}));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: auth.getUsers }) }));

import type { TenantContext } from "@/lib/tenant/types";
import { LUMEN_EU, LUMEN_US, NINA, ORG, SAM } from "@/lib/work/testing/fixtures";
import { HAL, HEARTH, makeWorld, type World } from "@/lib/work/testing/world";
import { teamNames } from "./teamNames";

/** Whose names the loops take out as teammates (Work task 54). Lumen, Hearth and their people are made up. */

const ctx = (tenantId: string): TenantContext => ({ tenantId, region: "us", source: "agent" });
const person = (uid: string, displayName: string, home?: string) => ({ uid, displayName, email: `${uid}@lumen.example`, ...(home ? { customClaims: { tenant_id: home } } : {}) });

let w: World;
const seed = (from: string, id: string, over: Record<string, unknown>) => w.control.seed(from, id, { ...w.control.raw(from, id), ...over });
const names = async (tenantId: string, people: Array<string | null> = []) => (await teamNames(ctx(tenantId), people, w.control)).sort();

beforeEach(() => {
  w = makeWorld(undefined, { oneDb: true });
  auth.people = [person(NINA, "Nina Rossi", LUMEN_US), person(SAM, "Sam Rivera"), person("uid_ana", "Ana Ruiz", LUMEN_US), person("uid_left", "Tom Ellis", LUMEN_EU)];
  auth.getUsers.mockClear();
});

describe("a brand's team by name", () => {
  it("is everyone with a membership row, and whoever made the brand, who has none where they first signed in with it", async () => {
    seed("tenant_users", `${NINA}_${LUMEN_US}`, { userId: "uid_gone" });
    expect(await names(LUMEN_US)).toEqual(["Nina Rossi", "Sam Rivera"]);
  });

  it("is its organisation's owners too, on its team or not", async () => {
    seed("tenants", LUMEN_US, { ownerId: "uid_gone" });
    seed("organisations", ORG, { ownerIds: ["uid_ana", "uid_left"] });
    // Tom owns the organisation, and is on its other brand's team only.
    expect(await names(LUMEN_US)).toEqual(["Ana Ruiz", "Nina Rossi", "Sam Rivera", "Tom Ellis"]);
  });

  it("is whoever used the drafts too, though they left since", async () => {
    expect(await names(LUMEN_US, ["uid_ana", "uid_left", null])).toEqual(["Ana Ruiz", "Nina Rossi", "Sam Rivera", "Tom Ellis"]);
  });

  it("reads a brand with no organisation, and leaves out someone with no name", async () => {
    auth.people = [{ uid: HAL, email: "hal@hearth.example" }, person(NINA, "Nina Rossi", HEARTH)];
    expect(await names(HEARTH)).toEqual(["Nina Rossi"]);
  });

  it("throws when who they are can't be read, so the learner tries again", async () => {
    auth.getUsers.mockRejectedValueOnce(new Error("auth down"));
    await expect(names(LUMEN_US)).rejects.toThrow("team_names_unread");
  });
});
