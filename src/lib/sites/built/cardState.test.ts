import { describe, expect, it } from "vitest";
import type { BuiltCard, BuiltHosting } from "./card";
import { addressError, builtError, canPreview, canRestore, isOut, publishStop } from "./cardState";
import { ADDRESS_ERRORS, BUILT_ERRORS } from "./words";

// What the card's buttons may do, and the words of a refusal.

const card = (hosting: Partial<BuiltHosting> | null, stops: string[] = [], draft = true): BuiltCard =>
  ({
    draft: draft ? { id: "bp_a", files: 1, bytes: 1, savedAt: "", editor: null, checks: stops.map((code) => ({ code, result: "stops", message: "" })) } : null,
    problem: null,
    hosting: hosting && { open: true, address: { name: "fernhill", origin: "" }, live: null, draftIsLive: false, behind: false, takenDown: false, preview: null, versions: [], ...hosting },
  }) as unknown as BuiltCard;

describe("what the card's buttons may do", () => {
  it("says the first thing that keeps Publish off", () => {
    expect(publishStop(card({}))).toBeNull();
    expect(publishStop(card(null))).toBe("not_open");
    expect(publishStop(card({ open: false }))).toBe("not_open");
    expect(publishStop(card({ takenDown: true, address: null }))).toBe("taken_down");
    expect(publishStop(card({}, [], false))).toBe("no_draft");
    expect(publishStop(card({ address: null }, ["title"]))).toBe("stops");
    expect(publishStop(card({ draftIsLive: true }))).toBe("draft_is_live");
    expect(publishStop(card({ address: null }))).toBe("no_address");
  });

  it("previews a page that isn't ready, never one that isn't safe to show", () => {
    expect([[], ["title"], ["privacy", "waitlist"]].map((stops) => canPreview(card({ address: null }, stops)))).toEqual([true, true, true]);
    expect(["own_form", "outside_files", "sends_away", "too_much"].map((code) => canPreview(card({}, [code])))).toEqual([false, false, false, false]);
    expect([card(null), card({ open: false }), card({ takenDown: true }), card({}, [], false), card({ preview: { url: "", expiresAt: "", ofDraft: true } })].some(canPreview)).toBe(false);
  });

  it("knows what is out there, and when an earlier version may come back", () => {
    const live = { live: { number: 1, since: "" } };
    expect([card(live), card({ ...live, open: false }), card({ ...live, takenDown: true }), card({}), card(null)].map(isOut)).toEqual([true, true, false, false, false]);
    expect([card(live), card({}), card({ ...live, takenDown: true }), card({ ...live, open: false }), card({ address: null })].map(canRestore)).toEqual([true, true, false, false, false]);
  });
});

describe("what a refusal says", () => {
  it("fills in the limits, so no braces reach a person", () => {
    for (const code of Object.keys(BUILT_ERRORS)) expect(builtError(code), code).not.toMatch(/[{}]/);
    for (const code of Object.keys(ADDRESS_ERRORS)) expect(addressError(code), code).not.toMatch(/[{}]/);
    expect(addressError("too_short")).toBe("Use at least 3 characters.");
    expect(builtError("version_not_found")).toBe("That version isn't there any more. YouGrow keeps the last 20.");
  });

  it("has words for a reason it doesn't know, and the card's own for the address's others", () => {
    for (const code of ["toString", "invalid_input", undefined, 7]) expect(builtError(code)).toBe(BUILT_ERRORS.failed);
    expect(addressError("not_allowed")).toBe(BUILT_ERRORS.not_allowed);
    expect(addressError("__proto__")).toBe(BUILT_ERRORS.failed);
  });
});
