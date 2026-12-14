import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { addedText, FREE_NOTICE, LIST_AGENT, LIST_ERRORS, LIST_MESSAGES, LIST_PLAN, LIST_REVIEW, LIST_TIMELINE, LIST_WORDS, limitNotice, listErrorText, planLine, recordNoun, TEMPLATE_HINT } from "./words";

/** Every string a value holds, calling functions with sample arguments. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") {
    const r = (value as (...a: unknown[]) => unknown)(3, "person", "Wholesale accounts", "Lead");
    strings(r, out);
  } else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

describe("lists' words", () => {
  it("keep to house style", () => {
    const all = strings([LIST_WORDS, LIST_MESSAGES, LIST_ERRORS, LIST_TIMELINE, LIST_REVIEW, LIST_AGENT, LIST_PLAN, TEMPLATE_HINT, FREE_NOTICE]);
    expect(all.length).toBeGreaterThan(100);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });

  it("say the Free notice as the mockup has it", () => {
    expect(FREE_NOTICE).toBe(
      "Free keeps 3 lists. You have 3. Archive one you no longer use to make a new one, or see Plan and usage. Your lists keep working, and adding people or moving cards never stops at a limit.",
    );
    expect(limitNotice("Free", 3, 4)).toContain("You have 4.");
  });

  it("say the fixed messages the help page quotes", () => {
    expect(LIST_MESSAGES.stale).toBe("This list changed. It has been reloaded.");
    expect(LIST_MESSAGES.consent).toBe("Joining a list never adds marketing consent, and no email goes to a list.");
    expect(LIST_MESSAGES.adminsOnly).toBe("Only admins change lists.");
    expect(LIST_MESSAGES.addCap).toBe("Up to 2,000 at once. Anyone already in the list is left as they are.");
    expect(LIST_MESSAGES.ceiling).toBe("A brand keeps up to 50 lists in use and 200 in all. Archive one you no longer use to make a new one.");
  });

  it("name records and counts plainly", () => {
    expect(recordNoun("person", 1)).toBe("person");
    expect(recordNoun("company", 2)).toBe("companies");
    expect(LIST_WORDS.count("company", 23)).toBe("Companies · 23");
    expect(addedText("person", 12, 2)).toBe("Added 12 people. 2 were already in this list.");
    expect(LIST_REVIEW.addTitle(14, "person", "Design partners", "Asked")).toBe("Add 14 people to Design partners at Asked");
    expect(LIST_REVIEW.waiting(12, "person", "Shortlisted")).toBe("Vizzy suggested adding 12 people at Shortlisted.");
    expect(LIST_REVIEW.waiting(1, "company", "")).toBe("Vizzy suggested adding 1 company.");
    expect(planLine("Pro", null)).toBe("Pro: no limit on lists");
    expect(listErrorText("stale")).toBe(LIST_MESSAGES.stale);
    expect(listErrorText("nonsense")).toBe(LIST_MESSAGES.failed);
  });
});
