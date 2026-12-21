import { afterEach, describe, expect, it } from "vitest";
import { forgetPickedLooks, pickedLookOf, setPickedLook, shownLook } from "./pickedLook";

// The look picked for an idea's page plan, shared by Vizzy's card and the canvas comparing its looks.

describe("the picked look", () => {
  afterEach(() => forgetPickedLooks());

  it("is kept per idea, and nothing before one is picked", () => {
    expect(pickedLookOf("c1")).toBeNull();
    setPickedLook("c1", "bold");
    setPickedLook("c2", "paper");
    expect(pickedLookOf("c1")).toBe("bold");
    expect(pickedLookOf("c2")).toBe("paper");
  });

  it("shows the look picked when it is one of those offered, else the first", () => {
    expect(shownLook(["friendly", "bold"], "bold")).toBe("bold");
    expect(shownLook(["friendly", "bold"], "dark")).toBe("friendly");
    expect(shownLook(["friendly", "bold"], null)).toBe("friendly");
    expect(shownLook([], "bold")).toBeNull();
  });
});
