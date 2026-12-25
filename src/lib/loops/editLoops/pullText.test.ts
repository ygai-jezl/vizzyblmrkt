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

  it("keeps the plain word a title starts with when a name comes straight after it", () => {
    expect(alone("Fix Stripe webhook retries")).toBe("Fix [name] webhook retries");
    expect(alone("Sync Okafor Dental's contacts")).toBe("Sync [name] [name]'s contacts");
    // So it stays on every other title of the set, and a learning may say it.
    const names = read(["Fix Stripe webhook retries", "Fix sign in on small screens"]);
    expect(shown("Fix sign in on small screens", names)).toBe("Fix sign in on small screens");
    expect(articleNamesSomeone("Fix pull requests stay out.", names)).toBe(false);
    // Its other words still say how they are written, as any title's do.
    expect(shown("Kiosk mode opens sooner", read(["Kiosk mode opens sooner", "Fix the kiosk on phones"]))).toBe("Kiosk mode opens sooner");
    // A title in lower case throughout says nothing of them.
    expect(shown("Okafor asked for it", read(["Okafor asked for it", "fix exports for okafor"]))).toBe("[name] asked for it");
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

  it("reads a shop called Target as the name it is", () => {
    const names = read(["Target: fix the export"], ["target"], ["Target asked for it."]);
    expect(shown("Target: fix the export (labels: target)", names)).toBe("[name]: fix the export (labels: [name])");
    expect(articleNamesSomeone("Write about what Target asked for.", names)).toBe(true);
  });

  it("reads a possessive on a label as the name it is", () => {
    const names = read(["Tidier appointment list", "Shorter queue for walk ins"], ["Priya's queue", "clinic’s own"], ["The change: Each clinic sorts its own queue."]);
    expect(shown("Tidier appointment list (labels: Priya's queue, clinic’s own)", names)).toBe("Tidier appointment list (labels: [name]'s queue, clinic’s own)");
    expect(articleNamesSomeone("Leave out what Priya asked for.", names)).toBe(true);
    expect(articleNamesSomeone("Leave out the queue work for each clinic.", names)).toBe(false);
  });

  it("never takes a path, a handle or a key as proof that a name is a plain word", () => {
    for (const quoted of ["clinics/okafor-dental/export.ts", "clinics/okafor-dental", "src/okafor-dental/WeeklyReport.tsx", "customer:okafor-dental.", "@okafor_dental"]) {
      const names = read(["Okafor asked for a weekly report", "Faster exports"], ["Okafor Dental"], [`The words: ${quoted}`]);
      expect(shown("Okafor asked for a weekly report (labels: Okafor Dental)", names), quoted).toBe("[name] asked for a weekly report (labels: [name] [name])");
      expect(articleNamesSomeone("Leave out what Okafor asked for.", names), quoted).toBe(true);
    }
    // What a sentence goes on to say after one is read as before.
    const names = read(["Exports hold every row"], ["kiosk"], ["The words: clinics/okafor/export.ts. Exports hold every row, on a kiosk too."]);
    expect(shown("Exports hold every row (labels: kiosk)", names)).toBe("Exports hold every row (labels: kiosk)");
  });

  it("takes out a customer made of plain words once a sentence writes it as a name, on a label in any case", () => {
    for (const label of ["First Round", "first round"]) {
      const names = read(["Faster exports for First Round"], [label]);
      expect(shown(`Faster exports for First Round (labels: ${label})`, names), label).toBe("Faster exports for [name] [name] (labels: [name] [name])");
      expect(articleNamesSomeone("Write about exports for First Round.", names), label).toBe(true);
    }
    // One no sentence writes that way is a plain label.
    expect(alone("Faster exports", "First Round")).toBe("Faster exports (labels: First Round)");
  });

  it("reads a label in a script without capitals by whether a title writes it", () => {
    expect(alone("ログインの不具合を修正", "不具合", "山田")).toBe("ログインの不具合を修正 (labels: 不具合, [name])");
    expect(alone("Faster exports", "山田太郎", "UI")).toBe("Faster exports (labels: [name], UI)");
    expect(articleNamesSomeone("山田の依頼は入れない", read(["Faster exports"], ["山田"]))).toBe(true);
  });

  it("lets a learning quote a plain label, and never a name a label holds", () => {
    const names = read(["Exports for Okafor Dental are faster"], ["Backend", "Mobile App", "customer:okafor", "priya"]);
    for (const rule of ["Leave out pull requests labelled Backend.", "Leave out what is labelled Mobile App.", "Mobile changes stay out.", "App changes go in.", "Write about exports."]) expect(articleNamesSomeone(rule, names), rule).toBe(false);
    for (const rule of ["Leave out what Okafor asked for.", "Leave out pull requests labelled customer:okafor.", "Leave out anything labelled okafor.", "Leave out anything labelled priya."]) expect(articleNamesSomeone(rule, names), rule).toBe(true);
  });
});
