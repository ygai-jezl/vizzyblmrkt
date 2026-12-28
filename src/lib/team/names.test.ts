import { describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { A_TEAM_MEMBER, FORMER_TEAM_MEMBER, memberLabel, namesToHide, teamMemberNames, teamMembersNow, type UserLookup } from "./names";

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "usr_1" };
const users = [
  { uid: "usr_1", displayName: "Sam Rivera", email: "sam@example.com" },
  { uid: "usr_2", displayName: "  ", email: "priya@example.com" },
  { uid: "usr_3", displayName: "Alex Kim", email: "alex@example.com" },
];
const lookup: UserLookup = async (uids) => users.filter((u) => uids.includes(u.uid));

async function team(db: FakeFirestore, ids: string[], tenantId = "ten_A") {
  for (const id of ids) await forTenant({ ...ctx, tenantId }, db).members.create(`${tenantId}_${id}`, { userId: id, role: "member", joinedAt: "2026-11-01T00:00:00.000Z" });
}

describe("teamMemberNames", () => {
  it("names only the people on this brand's team now", async () => {
    const db = new FakeFirestore();
    await team(db, ["usr_1", "usr_2"]);
    await team(db, ["usr_3"], "ten_B");
    const names = await teamMemberNames(ctx, ["usr_1", "usr_2", "usr_3", "usr_gone", null, undefined, "usr_1"], { db, lookup });
    expect(names).toEqual({ usr_1: "Sam Rivera", usr_2: "priya@example.com" });
    expect(memberLabel("usr_3", names)).toBe(FORMER_TEAM_MEMBER);
    expect(memberLabel("usr_gone", names)).toBe(FORMER_TEAM_MEMBER);
    expect(memberLabel(null, names)).toBe(FORMER_TEAM_MEMBER);
  });

  it("never looks up an address, and names no one off the team", async () => {
    const db = new FakeFirestore();
    const spy = vi.fn(lookup);
    expect(await teamMemberNames(ctx, ["usr_1", "sam@example.com"], { db, lookup: spy })).toEqual({});
    expect(spy).toHaveBeenCalledWith(["usr_1"]);
    spy.mockClear();
    expect(await teamMemberNames(ctx, [], { db, lookup: spy })).toEqual({});
    expect(spy).not.toHaveBeenCalled();
  });

  it("names someone on the team by their verified claims alone: the brand they first signed in with gives them no row", async () => {
    const db = new FakeFirestore();
    const claims: UserLookup = async (uids) =>
      [
        { uid: "usr_home", displayName: "Maya Chen", email: "maya@example.com", tenantId: "ten_A" },
        { uid: "usr_elsewhere", displayName: "Tom Ellis", email: "tom@example.com", tenantId: "ten_B" },
      ].filter((u) => uids.includes(u.uid));
    const names = await teamMemberNames(ctx, ["usr_home", "usr_elsewhere"], { db, lookup: claims });
    expect(names).toEqual({ usr_home: "Maya Chen" });
    expect(memberLabel("usr_elsewhere", names)).toBe(FORMER_TEAM_MEMBER);
  });

  it("gives no address with addresses off: someone with no display name is a team member", async () => {
    const db = new FakeFirestore();
    await team(db, ["usr_1", "usr_2"]);
    const names = await teamMemberNames(ctx, ["usr_1", "usr_2"], { db, lookup, addresses: false });
    expect(names).toEqual({ usr_1: "Sam Rivera", usr_2: A_TEAM_MEMBER });
    expect(JSON.stringify(names)).not.toContain("@");
  });

  it("asks about more than 30 ids in chunks", async () => {
    const db = new FakeFirestore();
    const ids = Array.from({ length: 45 }, (_, i) => `usr_${i + 1}`);
    await team(db, ids);
    const spy = vi.fn<UserLookup>(async (uids) => uids.map((uid) => ({ uid, displayName: `Person ${uid}` })));
    const names = await teamMemberNames(ctx, ids, { db, lookup: spy });
    expect(Object.keys(names)).toHaveLength(45);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("shows everyone as a former team member when the lookup fails, and never throws", async () => {
    const db = new FakeFirestore();
    await team(db, ["usr_1"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await teamMemberNames(ctx, ["usr_1"], { db, lookup: async () => Promise.reject(new Error("auth down")) })).toEqual({});
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps a member's name to the ids asked about", async () => {
    const db = new FakeFirestore();
    await team(db, ["usr_1"]);
    expect(await teamMemberNames(ctx, ["usr_1"], { db, lookup: async () => users })).toEqual({ usr_1: "Sam Rivera" });
  });
});

describe("teamMembersNow", () => {
  it("says who is on the team, named or not, and null when the lookup failed, so leaving is never guessed", async () => {
    const db = new FakeFirestore();
    await team(db, ["usr_1", "usr_2"]);
    const nameless: UserLookup = async (uids) => [...users, { uid: "usr_4", displayName: null, email: null }].filter((u) => uids.includes(u.uid));
    await team(db, ["usr_4"]);
    const now = await teamMembersNow(ctx, ["usr_1", "usr_4", "usr_gone"], { db, lookup: nameless });
    expect(now?.names).toEqual({ usr_1: "Sam Rivera" });
    expect([...(now?.onTeam ?? [])].sort()).toEqual(["usr_1", "usr_4"]);
    const failing: UserLookup = async () => Promise.reject(new Error("auth down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await teamMembersNow(ctx, ["usr_1"], { db, lookup: failing })).toBeNull();
    expect(await teamMemberNames(ctx, ["usr_1"], { db, lookup: failing })).toEqual({});
    warn.mockRestore();
  });
});

describe("namesToHide", () => {
  it("gives everyone's own name, on the team or not, and never an address", async () => {
    const spy = vi.fn(lookup);
    // Nobody is on this brand's team, and Priya has no name but her address.
    expect(await namesToHide(ctx, ["usr_1", "usr_2", "usr_3", "usr_1", null, undefined, "", "alex@example.com"], { lookup: spy })).toEqual(["Sam Rivera", "Alex Kim"]);
    expect(spy).toHaveBeenCalledWith(["usr_1", "usr_2", "usr_3"]);
    spy.mockClear();
    expect(await namesToHide(ctx, [null], { lookup: spy })).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps to the ids asked about, and is null when the lookup failed, so a caller never goes on with fewer names", async () => {
    expect(await namesToHide(ctx, ["usr_1"], { lookup: async () => users })).toEqual(["Sam Rivera"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await namesToHide(ctx, ["usr_1"], { lookup: async () => Promise.reject(new Error("auth down")) })).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
