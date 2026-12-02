import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { errorText } from "@/components/admin/connect/api";
import { NONE_ALLOWED, tooManyText, watchedCountText, watchFullText } from "./watchWords";

describe("the words for how many competitors a brand may watch", () => {
  it("are exactly the words from before with no brand or plan limit", () => {
    expect(tooManyText(10, undefined)).toBe("You can watch up to 10 competitors. Stop watching one to add another.");
    expect(tooManyText(10, "default")).toBe(errorText({ error: "too_many" }));
    expect(watchFullText(10, 10, "default")).toBe("You're watching 10 competitors, the most you can. Stop watching one to add another.");
    expect(watchedCountText(4, 10, "default")).toBeNull();
  });

  it("say the plan's number, or the brand's own", () => {
    expect(tooManyText(3, "plan")).toBe("You can watch up to 3 competitors on your plan. Stop watching one to add another.");
    expect(tooManyText(1, "plan")).toBe("You can watch up to 1 competitor on your plan. Stop watching one to add another.");
    expect(tooManyText(5, "brand")).toBe("You can watch up to 5 competitors. Stop watching one to add another.");
    expect(tooManyText(0, "brand")).toBe(NONE_ALLOWED);
    expect(watchedCountText(3, 3, "plan")).toBe("Watching 3 of 3 on your plan");
    expect(watchedCountText(2, 5, "brand")).toBe("Watching 2 of 5 for this brand");
    expect(watchFullText(3, 3, "plan")).toBe("You're watching 3 competitors, the most your plan allows. Stop watching one to add another.");
    expect(watchFullText(1, 1, "plan")).toBe("You're watching 1 competitor, the most your plan allows. Stop watching one to add another.");
    expect(watchFullText(5, 5, "brand")).toBe("You're watching 5 competitors, the most this brand allows. Stop watching one to add another.");
  });

  it("tell a brand over its limit that everything is still watched, and how many to stop", () => {
    expect(watchFullText(5, 3, "plan")).toBe("You're watching 5 competitors, more than the 3 your plan allows. They're all still watched. Stop watching 3 to add another.");
    expect(watchFullText(2, 0, "brand")).toBe(NONE_ALLOWED);
  });

  it("turn the API's too_many with a limit into those words, and leave every other error as it was", () => {
    expect(errorText({ error: "too_many", limit: 3, from: "plan" })).toBe("You can watch up to 3 competitors on your plan. Stop watching one to add another.");
    expect(errorText({ error: "too_many", limit: 5, from: "brand" })).toBe("You can watch up to 5 competitors. Stop watching one to add another.");
    expect(errorText({ error: "too_many" })).toBe("You can watch up to 10 competitors. Stop watching one to add another.");
    expect(errorText({ error: "too_many", limit: "3" })).toBe("You can watch up to 10 competitors. Stop watching one to add another.");
    expect(errorText({ error: "already_watching", limit: 3 })).toBe("You're already watching this site.");
  });

  it("keep to house style", () => {
    const all = [
      NONE_ALLOWED,
      ...[0, 1, 3, 10].flatMap((n) => [tooManyText(n, "plan"), tooManyText(n, "brand"), watchFullText(n, n, "plan"), watchFullText(n + 2, n, "brand"), watchedCountText(n, n, "plan") ?? ""]),
    ];
    for (const text of all) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });
});
