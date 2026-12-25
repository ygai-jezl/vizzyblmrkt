import { describe, expect, it } from "vitest";
import { articleNamesSomeone, cleanLine } from "./articleText";
import { pullNames } from "./pullText";

/**
 * Which words of a pull request are names (Work task 54): a title's plain first word and a plain
 * label reach the learner, and a customer or a colleague doesn't, however a label writes them. The
 * customers, people and pull requests are made up.
 */

const TERMS = ["Acme Bookings", "Smart Slots"];
const read = (titles: string[], labels: string[] = [], texts: string[] = []) => pullNames([{ titles, labels, texts }], TERMS);
const shown = (text: string, names: ReturnType<typeof read>) => cleanLine(text, names, 400);
/** A pull request's title and labels as the learner reads them, with only itself to go by. */
const alone = (title: string, ...labels: string[]) => shown(`${title}${labels.length ? ` (labels: ${labels.join(", ")})` : ""}`, read([title], labels));

describe("the names in a set of pull requests", () => {
  it("keeps the plain word a title starts with, and takes out who it was for", () => {
    for (const title of ["Fix sign in on small screens", "Bulk edit in the admin area", "Tidy the build scripts", "Exports hold every row again", "Admins can hide a column", "Faster search"]) expect(alone(title), title).toBe(title);
    expect(alone("Fix the date picker for Okafor Dental")).toBe("Fix the date picker for [name] [name]");
    expect(alone("Okafor can't sign in")).toBe("[name] can't sign in");
    // A plain word a sentence writes as a name is one.
    expect(alone("Faster exports for Bulk Foods")).toBe("Faster exports for [name] [name]");
  });

  it("reads a title in title case word by word", () => {
    expect(alone("Dark Mode For The Settings Screen")).toBe("Dark Mode For The Settings Screen");
    expect(alone("Faster Exports For Lindqvist")).toBe("Faster Exports For [name]");
    // A word it doesn't know goes, until something says it in lower case.
    expect(alone("Kiosk Mode For Reception")).toBe("[name] Mode For [name]");
    const names = read(["Kiosk Mode For Reception"], [], ["The change: Staff at reception can start kiosk mode."]);
    expect(shown("Kiosk Mode For Reception", names)).toBe("Kiosk Mode For Reception");
    // The brand's own names stay, and say nothing of the words beside them.
    expect(alone("Smart Slots For Every Clinic Lindqvist Runs")).toBe("Smart Slots For Every [name] [name] Runs");
  });

  it("keeps plain labels whole, in any case", () => {
    const labels = ["bug", "Backend", "Mobile App", "good first issue", "type: feature", "needs-design", "UI", "Smart Slots"];
    expect(alone("Fix sign in", ...labels)).toBe("Fix sign in (labels: bug, Backend, Mobile App, good first issue, type: feature, needs-design, UI, Smart Slots)");
    // Nor does a label make a name of a plain word elsewhere.
    expect(shown("App opens sooner on old phones", read(["App opens sooner on old phones"], ["Mobile App"]))).toBe("App opens sooner on old phones");
  });

  it("takes a name out of a label in any case, whether or not a title writes it", () => {
    expect(alone("Faster exports", "customer:okafor", "Priya", "requested-by-lindqvist", "Okafor Dental")).toBe("Faster exports (labels: customer:[name], [name], requested-by-[name], [name] [name])");
    // One a sentence writes in lower case is a plain word.
    const names = read(["Faster checkout on phones"], ["area:checkout", "kiosk"], ["The change: The kiosk remembers its place."]);
    expect(shown("Faster checkout on phones (labels: area:checkout, kiosk)", names)).toBe("Faster checkout on phones (labels: area:checkout, kiosk)");
  });

  it("lets a learning quote a plain label, and never a name a label holds", () => {
    const names = read(["Exports for Okafor Dental are faster"], ["Backend", "Mobile App", "customer:okafor", "priya"]);
    for (const rule of ["Leave out pull requests labelled Backend.", "Leave out what is labelled Mobile App.", "Mobile changes stay out.", "App changes go in.", "Write about exports."]) expect(articleNamesSomeone(rule, names), rule).toBe(false);
    for (const rule of ["Leave out what Okafor asked for.", "Leave out pull requests labelled customer:okafor.", "Leave out anything labelled okafor.", "Leave out anything labelled priya."]) expect(articleNamesSomeone(rule, names), rule).toBe(true);
  });
});
