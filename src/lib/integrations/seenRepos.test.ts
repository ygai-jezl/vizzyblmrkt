import { describe, expect, it } from "vitest";
import { limitToSeen, repoSetDigest, seenFromListing } from "./seenRepos";
import type { InstallationRepo } from "./githubApp";

// The list a link keeps, and what a listing shows through it (ADR-0030, addendum of 2026-11-30). Made-up
// Fernhill repositories.
const repo = (id: number, fullName: string): InstallationRepo => ({ id, fullName, url: `https://github.com/${fullName}`, defaultBranch: "main", private: true });
const NOW = new Date("2026-11-30T09:00:00.000Z");

describe("seenFromListing", () => {
  it("keeps each repository's id and lowercased path, when and by whom", () => {
    const list = { repos: [repo(1, "Fernhill-Web/Shop"), repo(2, "fernhill-web/site")], truncated: false, total: 2 };
    expect(seenFromListing(list, "usr_nina", NOW)).toEqual({
      repos: [
        { id: 1, fullPath: "fernhill-web/shop" },
        { id: 2, fullPath: "fernhill-web/site" },
      ],
      takenAt: "2026-11-30T09:00:00.000Z",
      takenBy: "usr_nina",
    });
  });

  it("keeps the first 500 past 500, and says so", () => {
    const repos = Array.from({ length: 520 }, (_, k) => repo(k + 1, `fernhill-web/r${k + 1}`));
    const seen = seenFromListing({ repos, truncated: false, total: 520 }, undefined, NOW);
    expect(seen.repos).toHaveLength(500);
    expect(seen.capped).toBe(true);
    expect(seen).not.toHaveProperty("takenBy");
    // A listing GitHub cut short at 500 is capped too.
    expect(seenFromListing({ repos: repos.slice(0, 500), truncated: true, total: 640 }, "usr_nina", NOW).capped).toBe(true);
  });
});

describe("limitToSeen", () => {
  const seen = { repos: [{ id: 1, fullPath: "fernhill-web/shop" }, { id: 2, fullPath: "fernhill-web/site" }, { id: 3, fullPath: "fernhill-web/old" }], takenAt: NOW.toISOString() };

  it("shows only kept repositories and counts the ones added since as held back", () => {
    const list = { repos: [repo(1, "fernhill-web/shop"), repo(2, "fernhill-web/site"), repo(9, "fernhill-web/private")], truncated: false, total: 3 };
    const r = limitToSeen(list, seen);
    expect(r.repos.map((x) => x.id)).toEqual([1, 2]);
    expect(r.heldBack).toBe(1);
  });

  it("follows a rename by id, and lets a removed repository drop out without counting it", () => {
    const list = { repos: [repo(1, "fernhill-web/storefront"), repo(2, "fernhill-web/site")], truncated: false, total: 2 };
    const r = limitToSeen(list, seen);
    expect(r.repos.map((x) => x.fullName)).toEqual(["fernhill-web/storefront", "fernhill-web/site"]);
    expect(r.heldBack).toBe(0);
  });

  it("never lets a new repository in under an old name", () => {
    const list = { repos: [repo(44, "fernhill-web/shop")], truncated: false, total: 1 };
    expect(limitToSeen(list, seen)).toEqual({ repos: [], heldBack: 1 });
  });

  it("holds back everything with an empty list", () => {
    const list = { repos: [repo(1, "fernhill-web/shop")], truncated: false, total: 1 };
    expect(limitToSeen(list, { repos: [], takenAt: NOW.toISOString() })).toEqual({ repos: [], heldBack: 1 });
  });
});

describe("repoSetDigest", () => {
  const list = (ids: number[], total = ids.length) => ({ repos: ids.map((id) => repo(id, `fernhill-web/r${id}`)), total });

  it("is the same for the same set in any order, and short enough for a card", () => {
    expect(repoSetDigest(list([3, 1, 2]))).toBe(repoSetDigest(list([1, 2, 3])));
    expect(repoSetDigest(list([1, 2, 3]))).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it("changes when one repository is swapped for another at the same count, or the install's count moves", () => {
    expect(repoSetDigest(list([1, 2, 3]))).not.toBe(repoSetDigest(list([1, 2, 4])));
    expect(repoSetDigest(list([1, 2, 3], 3))).not.toBe(repoSetDigest(list([1, 2, 3], 640)));
  });
});
