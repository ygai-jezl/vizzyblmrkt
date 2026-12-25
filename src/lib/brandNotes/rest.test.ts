import { describe, expect, it } from "vitest";
import type { NoteTakenOut, NoteUse } from "@/lib/types/brandNote";
import { noteRest, restDate, tookItOut, usesOf } from "./rest";

const NOW = new Date("2026-10-29T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const use = (ref: string, days: number, written = true): NoteUse => ({ ref, title: `Article ${ref}`, at: daysAgo(days), written });

describe("whether a note rests", () => {
  it("is ready when no article has used it", () => {
    expect(noteRest({ usedBy: [] }, null, NOW)).toEqual({ written: 0, last: null, reason: null, until: null, by: null });
  });

  it("rests for the rest period after an article is written with it, and is ready again after", () => {
    const n = { usedBy: ["w/a"], uses: [use("w/a", 6)] };
    const r = noteRest(n, { restDays: 30 }, NOW);
    expect(r).toMatchObject({ written: 1, reason: "recent", by: { ref: "w/a" } });
    expect(r.until).toBe(new Date(Date.parse(daysAgo(6)) + 30 * 86_400_000).toISOString());
    expect(noteRest({ usedBy: ["w/a"], uses: [use("w/a", 30)] }, { restDays: 30 }, NOW).reason).toBeNull();
    expect(noteRest({ usedBy: ["w/a"], uses: [use("w/a", 29)] }, { restDays: 30 }, NOW).reason).toBe("recent");
  });

  it("never rests against the article that used it", () => {
    const n = { usedBy: ["w/a"], uses: [use("w/a", 1)] };
    expect(noteRest(n, null, NOW, "w/a")).toMatchObject({ written: 0, reason: null });
    expect(noteRest(n, null, NOW, "w/b").reason).toBe("recent");
  });

  it("is used up after enough articles, counting the undated ones from before dates were kept", () => {
    const n = { usedBy: ["w/a", "w/b", "w/c"], uses: [use("w/c", 90)] };
    expect(noteRest(n, { maxUses: 3 }, NOW)).toMatchObject({ written: 3, reason: "used_up", until: null, by: { ref: "w/c" } });
    expect(noteRest(n, { maxUses: 3 }, NOW, "w/a")).toMatchObject({ written: 2, reason: null });
    expect(noteRest(n, { maxUses: 4 }, NOW).reason).toBeNull();
    // An undated use counts toward the limit, never toward the rest period.
    expect(noteRest({ usedBy: ["w/a"] }, null, NOW).reason).toBeNull();
  });

  it("rests while another article's draft holds it, until the hold lapses", () => {
    const n = { usedBy: [], uses: [use("w/d", 3, false)] };
    expect(noteRest(n, null, NOW)).toMatchObject({ written: 0, reason: "held", by: { ref: "w/d", written: false } });
    expect(noteRest(n, null, NOW, "w/d").reason).toBeNull();
    expect(noteRest({ usedBy: [], uses: [use("w/d", 31, false)] }, null, NOW).reason).toBeNull();
  });

  it("with no rest period, only the limit holds a note back", () => {
    expect(noteRest({ usedBy: ["w/a"], uses: [use("w/a", 0), use("w/d", 0, false)] }, { restDays: 0 }, NOW).reason).toBeNull();
    expect(noteRest({ usedBy: ["w/a"], uses: [use("w/a", 0)] }, { restDays: 0, maxUses: 1 }, NOW).reason).toBe("used_up");
  });

  it("names the newest use, and reads one use per article from a messy list", () => {
    const n = { usedBy: ["w/a", "w/b"], uses: [use("w/a", 20), use("w/b", 5), use("w/a", 40)] };
    expect(usesOf(n).map((u) => u.ref)).toEqual(["w/a", "w/b"]);
    expect(noteRest(n, null, NOW)).toMatchObject({ written: 2, last: { ref: "w/b" }, reason: "recent" });
    expect(usesOf({ uses: undefined })).toEqual([]);
  });
});

describe("a note a person took out of articles (NOTES_REMOVED_REST_ENABLED)", () => {
  const out = (ref: string, days: number): NoteTakenOut => ({ ref, at: daysAgo(days) });
  const RULES = { restDays: 30, maxUses: 3, takenOut: 2 };

  it("rests from the second article, with no end", () => {
    expect(noteRest({ usedBy: [], takenOutOf: [out("w/a", 9)] }, RULES, NOW).reason).toBeNull();
    expect(noteRest({ usedBy: [], takenOutOf: [out("w/a", 300), out("w/b", 2)] }, RULES, NOW)).toEqual({
      written: 0,
      last: null,
      reason: "taken_out",
      until: null,
      by: null,
      takenOut: 2,
    });
  });

  it("counts the same article once, and never the one asking", () => {
    expect(noteRest({ usedBy: [], takenOutOf: [out("w/a", 9), out("w/a", 2)] }, RULES, NOW).reason).toBeNull();
    const n = { usedBy: [], takenOutOf: [out("w/a", 9), out("w/b", 2)] };
    expect(noteRest(n, RULES, NOW, "w/b").reason).toBeNull();
    expect(noteRest(n, RULES, NOW, "w/c").reason).toBe("taken_out");
  });

  it("wakes once an article is written with it, and rests again only after 2 more", () => {
    // Used 40 days ago, after both: past the rest period too, so it is ready.
    const woken = { usedBy: ["w/c"], uses: [use("w/c", 40)], takenOutOf: [out("w/a", 60), out("w/b", 50)] };
    expect(noteRest(woken, RULES, NOW).reason).toBeNull();
    expect(noteRest({ ...woken, takenOutOf: [...woken.takenOutOf, out("w/d", 30)] }, RULES, NOW).reason).toBeNull();
    expect(noteRest({ ...woken, takenOutOf: [...woken.takenOutOf, out("w/d", 30), out("w/e", 3)] }, RULES, NOW)).toMatchObject({ reason: "taken_out", takenOut: 2 });
    // A draft holding it isn't a use yet: it says why it rests, not until when.
    expect(noteRest({ ...woken, uses: [use("w/f", 1, false)], usedBy: [] }, RULES, NOW)).toMatchObject({ reason: "taken_out", until: null });
    // Written into the article asking: wanted there, so wanted.
    expect(noteRest(woken, RULES, NOW, "w/c").reason).toBeNull();
  });

  it("counts an article it was taken out of after the article was written with it", () => {
    // Each article was written with it, then a person took it out of the brief.
    const both = { usedBy: ["w/a", "w/b"], uses: [use("w/a", 80), use("w/b", 45)], takenOutOf: [out("w/a", 79), out("w/b", 44)] };
    expect(noteRest(both, RULES, NOW)).toMatchObject({ reason: "taken_out", takenOut: 2 });
    // The same moment counts as taken out after.
    expect(noteRest({ ...both, takenOutOf: [out("w/a", 80), out("w/b", 45)] }, RULES, NOW).reason).toBe("taken_out");
    // Kept in one since: wanted again, whichever way round the others went.
    expect(noteRest({ ...both, usedBy: ["w/c"], uses: [...both.uses, use("w/c", 40)] }, { ...RULES, maxUses: 9 }, NOW).reason).toBeNull();
    // Written again with it after it was taken out: that article kept it in the end.
    expect(noteRest({ ...both, uses: [use("w/a", 80), use("w/b", 43)] }, RULES, NOW).reason).toBeNull();
    // Out of the article asking too: its own use says nothing for the note either.
    expect(noteRest({ ...both, uses: [...both.uses, use("w/d", 35)], takenOutOf: [...both.takenOutOf, out("w/d", 34)] }, { ...RULES, maxUses: 9 }, NOW, "w/d").reason).toBe("taken_out");
  });

  it("says used up first, and why it rests before a rest with an end", () => {
    const two = [out("w/a", 3), out("w/b", 2)];
    expect(noteRest({ usedBy: ["w/x", "w/y", "w/z"], takenOutOf: two }, RULES, NOW).reason).toBe("used_up");
    expect(noteRest({ usedBy: ["w/x"], uses: [use("w/x", 6)], takenOutOf: two }, RULES, NOW)).toMatchObject({ reason: "taken_out", until: null, written: 1 });
  });

  it("changes nothing with the switch off, or for a note nobody took out", () => {
    const n = { usedBy: [], takenOutOf: [out("w/a", 9), out("w/b", 2)] };
    expect(noteRest(n, { restDays: 30, maxUses: 3 }, NOW)).toEqual({ written: 0, last: null, reason: null, until: null, by: null });
    expect(noteRest(n, null, NOW).reason).toBeNull();
    expect(noteRest({ usedBy: [] }, RULES, NOW)).toEqual({ written: 0, last: null, reason: null, until: null, by: null });
  });

  it("reads one way on the page and in a brief", () => {
    expect(tookItOut(2)).toBe("Your team took it out of 2 articles");
    expect(tookItOut(1)).toBe("Your team took it out of 1 article");
  });
});

describe("restDate", () => {
  it("is day and month, with the year only when it isn't the reference's, and empty for no date", () => {
    expect(restDate("2026-10-23T23:30:00.000Z", NOW.toISOString())).toBe("23 Oct");
    expect(restDate("2025-12-02T09:00:00.000Z", NOW.toISOString())).toBe("2 Dec 2025");
    expect(restDate("2026-10-23T09:00:00.000Z")).toBe("23 Oct 2026");
    expect(restDate(null)).toBe("");
  });
});
