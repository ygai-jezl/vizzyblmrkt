import { afterEach, describe, expect, it } from "vitest";
import { forgetPickedLooks, pickedLookOf, planPick, setPickedLook, shownLook } from "./pickedLook";

// The look picked for an idea's page plan, shared by Vizzy's card and the canvas comparing its looks.

describe("the picked look", () => {
  afterEach(() => forgetPickedLooks());

  it("is kept per plan, by the idea and the looks it dealt, and nothing before one is picked", () => {
    const first = planPick("c1", ["friendly", "bold"]);
    expect(pickedLookOf(first)).toBeNull();
    setPickedLook(first, "bold");
    setPickedLook(planPick("c1", ["clean", "bold"]), "clean");
    setPickedLook(planPick("c2", ["friendly", "bold"]), "friendly");
    expect(pickedLookOf(first)).toBe("bold");
    expect(pickedLookOf(planPick("c1", ["friendly", "bold"]))).toBe("bold");
    expect(pickedLookOf(planPick("c1", ["clean", "bold"]))).toBe("clean");
    expect(planPick("c1", ["a,b"])).not.toBe(planPick("c1", ["a", "b"]));
  });

  it("shows the look picked when it is one of those offered, else the first", () => {
    expect(shownLook(["friendly", "bold"], "bold")).toBe("bold");
    expect(shownLook(["friendly", "bold"], "dark")).toBe("friendly");
    expect(shownLook(["friendly", "bold"], null)).toBe("friendly");
    expect(shownLook([], "bold")).toBeNull();
  });
});
