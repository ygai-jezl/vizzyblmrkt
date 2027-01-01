import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signupLinkState, signupLinkToken, type SignupLink } from "@/lib/signupLinks/types";
import { anySignupBrand, endSignupLink, listSignupBrandIds, listSignupLinks, makeSignupLink, openSignupLink, signupBrandIdOf, signupPlaceIn } from "./signupLinks";
import { FakeFirestore } from "./testing/fakeFirestore";

// Made up accounts and brands.
const NOW = Date.parse("2026-06-01T10:00:00.000Z");
const DAY = 86_400_000;
let db: FakeFirestore;

const make = (over: Partial<{ name: string; places: number; days: number }> = {}, now = NOW) =>
  makeSignupLink({ name: "First five founders", places: 5, days: 30, ...over }, "uid_operator", db, now);
const open = (token: unknown, now = NOW) => openSignupLink(token, db, now);
/** Make a brand with a link, as the transaction that does the rest will. */
const join = (link: SignupLink, account: string, brandId: string, now = NOW) =>
  db.runTransaction(async (tx) => {
    const place = await signupPlaceIn(tx, db, signupLinkToken(link), account, now);
    if (place.mine) return place.mine;
    if (!place.open) return "closed";
    place.open.use(brandId);
    return "used";
  });
const stored = (link: SignupLink) => db.raw("signup_links", link.id) as unknown as Omit<SignupLink, "id">;
const places = () => Object.fromEntries([...(db.cols.get("signup_places") ?? [])].map(([account, row]) => [account, row.tenantId]));

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a sign-up link", () => {
  it("is made with its places, its last day and who made it, and opens by its address", async () => {
    const link = await make();
    expect(link).toMatchObject({ name: "First five founders", places: 5, used: 0, createdBy: "uid_operator", createdAt: "2026-06-01T10:00:00.000Z", endsAt: "2026-07-01T23:59:59.999Z" });
    expect(stored(link)).not.toHaveProperty("id");
    expect(signupLinkToken(link)).toMatch(/^[a-z2-7]{40}$/);
    expect(await open(signupLinkToken(link))).toEqual(link);
  });

  it("no two are alike", async () => {
    const [a, b] = [await make(), await make()];
    expect(a.id).not.toBe(b.id);
    expect(a.key).not.toBe(b.key);
  });

  it("has all of its last day, whatever time it was made", async () => {
    const link = await make({ days: 1 }, Date.parse("2026-06-01T23:59:00.000Z"));
    expect(await open(signupLinkToken(link), Date.parse("2026-06-02T23:59:59.999Z"))).not.toBeNull();
    expect(await open(signupLinkToken(link), Date.parse("2026-06-03T00:00:00.000Z"))).toBeNull();
  });

  it.each([
    ["no name", { name: "  " }],
    ["a name that is too long", { name: "x".repeat(81) }],
    ["no places", { places: 0 }],
    ["too many places", { places: 51 }],
    ["part of a place", { places: 1.5 }],
    ["no days", { days: 0 }],
    ["too many days", { days: 91 }],
  ])("isn't made with %s", async (_what, over) => {
    await expect(make(over)).rejects.toThrow();
    expect(db.dump("signup_links")).toEqual([]);
  });

  it("says the same thing when it was mistyped, ended, is past its day or is full: it isn't open", async () => {
    const link = await make({ places: 1 });
    const token = signupLinkToken(link);
    const another = await make();
    const wrongKey = `${token.slice(0, 20)}${signupLinkToken(another).slice(20)}`;
    for (const mistyped of [wrongKey, token.slice(1), `${token}a`, token.toUpperCase(), `${token.slice(0, 20)}/${token.slice(21)}`, "", undefined, null, 7, { token }, [token]]) {
      expect(await open(mistyped), String(mistyped)).toBeNull();
    }
    expect(await open(token, NOW + 31 * DAY)).toBeNull();
    const ended = await make();
    await endSignupLink(ended.id, "uid_operator", db, NOW);
    expect(await open(signupLinkToken(ended))).toBeNull();
    expect(await join(link, "uid_fern", "ten_fern")).toBe("used");
    expect(await open(token)).toBeNull();
  });

  it("none is open with the switch off, and each is as it was once it is on again", async () => {
    const link = await make();
    for (const off of ["", "false", "TRUE", "1"]) {
      vi.stubEnv("SIGNUP_LINKS_ENABLED", off);
      expect(await open(signupLinkToken(link))).toBeNull();
      expect(await join(link, "uid_fern", "ten_fern")).toBe("closed");
    }
    expect([stored(link).used, places()]).toEqual([0, {}]);
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    expect(await open(signupLinkToken(link))).not.toBeNull();
  });

  it("a link that can't be read is a failure, never a no", async () => {
    const link = await make();
    db.getFails = (collection) => collection === "signup_links";
    await expect(open(signupLinkToken(link))).rejects.toThrow("UNAVAILABLE");
  });

  it("one that is damaged isn't open, isn't listed, and is named in the log without its key", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [link, fine] = [await make(), await make({ name: "Second five" }, NOW + 1)];
    db.seed("signup_links", link.id, { ...stored(link), places: "five" });
    expect(await open(signupLinkToken(link))).toBeNull();
    expect((await listSignupLinks(db)).links.map((l) => l.id)).toEqual([fine.id]);
    const words = said.mock.calls.flat().join(" ");
    expect(words).toContain(link.id);
    expect(words).not.toContain(link.key);
  });

  it("is ended once, by the first who asks", async () => {
    const link = await make();
    expect(await endSignupLink(link.id, "uid_first", db, NOW + 1)).toBe("ended");
    expect(await endSignupLink(link.id, "uid_second", db, NOW + 2)).toBe("already");
    expect(stored(link)).toMatchObject({ endedBy: "uid_first", endedAt: new Date(NOW + 1).toISOString() });
    expect(await endSignupLink("sul_nobodysnobodysnobody", "uid_first", db)).toBe("missing");
  });

  it("are listed newest first", async () => {
    await make({ name: "one" }, NOW);
    await make({ name: "three" }, NOW + 2);
    await make({ name: "two" }, NOW + 1);
    expect((await listSignupLinks(db)).links.map((l) => l.name)).toEqual(["three", "two", "one"]);
  });
});

describe("a place on a link", () => {
  it("goes to one of two people who press at the same moment for the last one", async () => {
    const link = await make({ places: 2 });
    await join(link, "uid_fern", "ten_fern");
    const done = await Promise.all([join(link, "uid_lumen", "ten_lumen"), join(link, "uid_kiln", "ten_kiln")]);
    expect(done.sort()).toEqual(["closed", "used"]);
    expect(stored(link).used).toBe(2);
    expect(Object.keys(places())).toHaveLength(2);
  });

  it("isn't lost to somebody who took one in between", async () => {
    const link = await make({ places: 2 });
    db.onBeforeCommit = () => join(link, "uid_lumen", "ten_lumen").then(() => {});
    expect(await join(link, "uid_fern", "ten_fern")).toBe("used");
    expect(stored(link).used).toBe(2);
    expect(places()).toEqual({ uid_lumen: "ten_lumen", uid_fern: "ten_fern" });
  });

  it("is one each, whichever link: asking again uses no other", async () => {
    const [link, another] = [await make({ places: 1 }), await make()];
    expect(await join(link, "uid_fern", "ten_fern")).toBe("used");
    for (const l of [link, another]) expect(await join(l, "uid_fern", "ten_again")).toBe("ten_fern");
    expect([stored(link).used, stored(another).used]).toEqual([1, 0]);
    // Two links pressed at the same moment, in two tabs.
    const both = await Promise.all([join(another, "uid_kiln", "ten_kiln"), join(await make(), "uid_kiln", "ten_kiln_2")]);
    expect(both).toContain("used");
    expect(new Set(both).size).toBe(2);
    expect(places()).toEqual({ uid_fern: "ten_fern", uid_kiln: both.find((b) => b !== "used") });
  });

  it("is used when only the answer of the write was lost", async () => {
    const link = await make({ places: 1 });
    db.answerLost = () => {};
    expect(await join(link, "uid_fern", "ten_fern")).toBe("ten_fern");
    expect(stored(link).used).toBe(1);
  });

  it("isn't there on a link that ended, was mistyped or is past its day", async () => {
    const link = await make();
    expect(await join({ ...link, key: (await make()).key }, "uid_fern", "ten_fern")).toBe("closed");
    expect(await join(link, "uid_fern", "ten_fern", NOW + 31 * DAY)).toBe("closed");
    // Ended while they were pressing.
    db.onBeforeCommit = () => endSignupLink(link.id, "uid_operator", db, NOW).then(() => {});
    expect(await join(link, "uid_fern", "ten_fern")).toBe("closed");
    expect([stored(link).used, places()]).toEqual([0, {}]);
  });

  it("says which brand an account made, once the link has ended and with the switch off too", async () => {
    const link = await make();
    await join(link, "uid_fern", "ten_fern");
    await endSignupLink(link.id, "uid_operator", db, NOW);
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect(await signupBrandIdOf("uid_fern", db)).toBe("ten_fern");
    expect(await signupBrandIdOf("uid_nobody", db)).toBeNull();
    expect(await join(link, "uid_fern", "ten_again")).toBe("ten_fern");
  });

  it("that can't be read is a failure, never a no", async () => {
    db.seed("signup_places", "uid_fern", { at: "2026-06-01T10:00:00.000Z" });
    await expect(signupBrandIdOf("uid_fern", db)).rejects.toThrow("signup_places/uid_fern");
    db.getFails = (collection) => collection === "signup_places";
    await expect(signupBrandIdOf("uid_nobody", db)).rejects.toThrow("UNAVAILABLE");
  });

  it("the brands made with a link are listed newest first", async () => {
    const link = await make();
    await join(link, "uid_fern", "ten_fern", NOW);
    await join(link, "uid_kiln", "ten_kiln", NOW + 2);
    await join(link, "uid_lumen", "ten_lumen", NOW + 1);
    expect(await listSignupBrandIds(db)).toEqual({ ids: ["ten_kiln", "ten_lumen", "ten_fern"], more: false });
  });

  it("know whether there is one at all, links on or off, for the sign-in pages", async () => {
    const link = await make();
    expect(await anySignupBrand(db)).toBe(false);
    await join(link, "uid_fern", "ten_fern");
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect(await anySignupBrand(db)).toBe(true);
  });
});

describe("what the people who run the copy see of a link", () => {
  it("is open, full or ended", async () => {
    const link = await make({ places: 1 });
    expect(signupLinkState(link, NOW)).toBe("open");
    expect(signupLinkState({ ...link, used: 1 }, NOW)).toBe("full");
    expect(signupLinkState({ ...link, used: 1 }, NOW + 31 * DAY)).toBe("ended");
    expect(signupLinkState({ ...link, endedAt: link.createdAt }, NOW)).toBe("ended");
  });
});
