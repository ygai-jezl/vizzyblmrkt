import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PASTE_KEEP_WORDS,
  budgetWords,
  columnsInOneWords,
  conflictWords,
  createNewWords,
  existingFieldWords,
  fillsWords,
  investorsHereWords,
  keepAddWords,
  keepRowNoteLine,
  linkedinOnlyWords,
  namesLeftWords,
  optionBudgetWords,
  overflowWords,
  showInvestorsWords,
  firmFieldWords,
  PASTE_COLUMN_WORDS,
  PASTE_WORDS,
  peopleFieldWords,
  unnamedColumnWords,
  widerWords,
} from "@/lib/crm/paste/words";
import type { AgentActionId } from "@/lib/types/agentAction";
import { LIST_MESSAGES, LIST_WORDS, pasteJoinsLine } from "@/lib/lists/words";
import { PasteKeepPreview } from "./PasteKeepPreview";
import { PasteListSheet } from "./PasteListSheet";
import { choicesToSend, columnChip, initialChoices, newFieldCounts, type PasteBatchView } from "./pasteApi";

/** A keep-all card with made-up people and firms. */

const noop = () => undefined;
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

const item = (over: Partial<NonNullable<PasteBatchView["keep"]>["items"][number]>) => ({
  id: "c0",
  headers: ["Title"],
  object: "person" as const,
  kind: "new" as const,
  fieldLabel: null,
  why: "",
  label: "Title",
  type: "text" as const,
  typeLabel: "text",
  options: 0,
  ticked: true,
  filled: 2,
  example: "Partner",
  vizzy: true,
  vizzyNote: null,
  defaultUse: "new" as const,
  conflicts: 0,
  optionBudgets: { existing: null, new: null },
  vizzyToggle: false,
  vizzyDefault: false,
  ...over,
});

const VIEW: PasteBatchView & { keep: NonNullable<PasteBatchView["keep"]> } = {
  id: "aa_0123456789abcdef0123456789abcdef" as AgentActionId,
  rev: 1,
  expiresAt: "2026-12-11T10:00:00.000Z",
  source: "A test list",
  rows: [
    { row: 2, kind: "person", name: "Jo Example", contact: "linkedin.com/in/jo-example", fields: 2, firm: "meadowseed.test", here: false, reach: "linkedin" },
    { row: 2, kind: "company", name: "Meadow Seed Fund", contact: "meadowseed.test", fields: 3, here: false },
  ],
  counts: { read: 1, people: 1, companies: 1, left: 0, already: 0 },
  columns: { read: [{ header: "First Name", as: "First name" }, { header: "Personal Linkedin URL", as: "LinkedIn" }, { header: "Title", as: "Title" }], left: [] },
  notes: [],
  keep: {
    items: [
      item({}),
      item({ id: "c1", headers: ["Fund HQ"], object: "company", kind: "ask", fieldLabel: "HQ city", why: "Fund HQ and HQ city both name where it is based.", label: "Headquarters", vizzy: false, vizzyNote: "No: Vizzy can't read company fields yet", defaultUse: "existing", conflicts: 2 }),
      item({
        id: "c2",
        headers: ["Sectors"],
        object: "company",
        kind: "existing",
        fieldLabel: "Sectors",
        why: "Same name as your field Sectors.",
        label: "Sectors",
        type: "multi_select",
        typeLabel: "multi select",
        vizzy: false,
        vizzyNote: "No: Vizzy can't read company fields yet",
        defaultUse: "existing",
        optionBudgets: { existing: { field: "Sectors", now: 48, adds: 2, limit: 50, overflow: ["New C"] }, new: null },
      }),
      item({ id: "c3", headers: ["Notes 2"], label: "Notes 2", ticked: false, filled: 1 }),
    ],
    budget: { person: { live: 9, adds: 1, limit: 100 }, company: { live: 12, adds: 0, limit: 100 } },
    fills: { people: 0, companies: 2, values: 5 },
    linkedinOnly: 1,
    cut: false,
    notes: [{ row: 3, note: "same_linkedin" }],
  },
};

describe("PasteKeepPreview", () => {
  it("says a column is the firm's name when it fills a field too, and never says a field twice", () => {
    const supplier = item({ id: "c4", headers: ["Supplier"], object: "company", kind: "existing", fieldLabel: "Supplier", label: "Supplier", filled: 2, example: "Harbour Row" });
    const read = [{ header: "Website", as: "Web address" }, { header: "Supplier", as: "Company name", example: "Harbour Row" }, { header: "Supplier", as: "Supplier" }];
    const out = html(createElement(PasteKeepPreview, { view: { ...VIEW, columns: { read, left: [] }, keep: { ...VIEW.keep, items: [supplier] } }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(out).toContain(columnChip(read[1]!));
    // Two chips: the field is in the table below, once.
    expect(out.match(/<span class="rounded border /g)).toHaveLength(2);
  });

  it("lists the columns nobody keeps, and says nothing of them when there are none", () => {
    const draw = (left: string[]) => html(createElement(PasteKeepPreview, { view: { ...VIEW, columns: { ...VIEW.columns, left } }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(draw([])).not.toContain(PASTE_WORDS.columnsLeft);
    const out = draw(["Name", "Name", "\u260e"]);
    expect(out.split(`>${PASTE_WORDS.columnsLeft}</span>`)[1]!.match(/line-through">[^<]+</g)).toEqual(['line-through">Name<', 'line-through">Name<', 'line-through">\u260e<']);
  });

  it("shows where each column goes, asks about close matches, and counts against the limits", () => {
    const out = html(createElement(PasteKeepPreview, { view: VIEW, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    for (const w of [
      PASTE_KEEP_WORDS.whereTitle,
      PASTE_KEEP_WORDS.closeMatch,
      existingFieldWords("HQ city"),
      createNewWords("Headquarters"),
      "Fund HQ and HQ city both name where it is based.",
      PASTE_KEEP_WORDS.yourField,
      PASTE_KEEP_WORDS.mostlyEmpty,
      budgetWords("person", 9, 100, 1),
      budgetWords("company", 12, 100, 0),
      fillsWords(VIEW.keep.fills)!,
      linkedinOnlyWords(1)!,
      PASTE_KEEP_WORDS.reachLinkedIn,
      PASTE_KEEP_WORDS.addsPersonFirm,
      keepAddWords(1, 1, 1, 5),
      optionBudgetWords("Sectors", 48, 50, 2),
      overflowWords(["New C"]),
      conflictWords(2, ["Fund HQ"]),
      keepRowNoteLine(3, "same_linkedin"),
      "No: Vizzy can't read company fields yet",
    ]) {
      expect(out).toContain(w);
    }
  });

  it("starts from the card's own answers, and sends only what differs", () => {
    const c = initialChoices(VIEW.keep);
    expect(c).toEqual({
      c0: { use: "new", label: "Title" },
      c1: { use: "existing", label: "Headquarters" },
      c2: { use: "existing", label: "Sectors" },
      c3: { use: "skip", label: "Notes 2" },
    });
    expect(newFieldCounts(VIEW.keep, c)).toEqual({ person: 1, company: 0 });
    const changed = { ...c, c1: { use: "new" as const, label: "  Base  " }, c0: { use: "new" as const, label: "Title" } };
    expect(choicesToSend(VIEW.keep, changed)).toEqual({ c0: { use: "new" }, c1: { use: "new", label: "Base" }, c2: { use: "existing" }, c3: { use: "skip" } });
  });

  it("the box says every column is kept when the switch is on", () => {
    expect(html(createElement(PasteListSheet, { open: true, onClose: noop, keepAll: true }))).toContain(PASTE_KEEP_WORDS.lead);
  });

  it("shows it is working while Add runs: a status line in the card's words and the clock", () => {
    const out = html(createElement(PasteKeepPreview, { view: VIEW, skipped: [], warning: null, busy: true, adding: true, onAdd: noop, onDismiss: noop }));
    expect(out).toContain('role="status"');
    expect(out).toContain("Adding 1 person and 1 firm");
    expect(out).toContain("0 s");
    expect(html(createElement(PasteKeepPreview, { view: VIEW, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }))).not.toContain('role="status"');
  });
});

describe("PasteKeepPreview, a place on a list with people and firms", () => {
  const show = (items: ReturnType<typeof item>[]) =>
    html(createElement(PasteKeepPreview, { view: { ...VIEW, keep: { ...VIEW.keep, items } }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));

  it("says which rows each field takes, and how many columns are in it", () => {
    const place = { headers: ["City", "Country"], example: "Leeds" };
    const out = show([item({ ...place, id: "c0", label: "Location", rows: "people" }), item({ id: "c1", object: "company", headers: ["City"], label: "City", example: "Leeds", rows: "firms" })]);
    const rowOf = (label: string) => out.split("</tr>").find((r) => r.includes(`value="${label}"`))!;
    expect(rowOf("Location")).toContain(PASTE_KEEP_WORDS.rowsPeople);
    expect(rowOf("Location")).not.toContain(PASTE_KEEP_WORDS.rowsFirms);
    expect(rowOf("Location")).toContain(`${PASTE_KEEP_WORDS.newPeopleField}, ${columnsInOneWords(2)}`);
    expect(rowOf("City")).toContain(PASTE_KEEP_WORDS.rowsFirms);
    expect(rowOf("City")).not.toContain(PASTE_KEEP_WORDS.rowsPeople);
    expect(rowOf("City")).toContain(PASTE_KEEP_WORDS.newCompaniesField);
    expect(rowOf("City")).not.toContain("columns in one");
    expect(show([item({ ...place, label: "Location" })])).not.toContain(PASTE_KEEP_WORDS.rowsPeople);
    // Any two that share a new field, not only a place.
    expect(show([item({ object: "company", headers: ["AUM", "Fund size"], label: "Fund size" })])).toContain(`${PASTE_KEEP_WORDS.newCompaniesField}, ${columnsInOneWords(2)}`);
  });

  it("says when a person's column has nobody to keep it on, and never for a column that is just empty", () => {
    const title = show([item({ ticked: false, filled: 0, nobody: true, example: "Partner" })]);
    expect(title).toContain(PASTE_KEEP_WORDS.nobodyToKeep);
    expect(title).not.toContain(PASTE_KEEP_WORDS.mostlyEmpty);
    const yours = show([item({ kind: "existing", fieldLabel: "Title", why: "Same name as your field Title.", defaultUse: "existing", filled: 0, nobody: true, example: null })]);
    expect(yours).toContain(PASTE_KEEP_WORDS.nobodyToKeep);
    const empty = show([item({ ticked: false, filled: 0, example: null })]);
    expect(empty).toContain(PASTE_KEEP_WORDS.mostlyEmpty);
    expect(empty).not.toContain(PASTE_KEEP_WORDS.nobodyToKeep);
  });
});

describe("PasteKeepPreview, firms with no name", () => {
  it("says how many go in without one and what to do, and nothing when none do", () => {
    const show = (namesLeft?: number) => html(createElement(PasteKeepPreview, { view: { ...VIEW, keep: { ...VIEW.keep, ...(namesLeft ? { namesLeft } : {}) } }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(show(3)).toContain(namesLeftWords(3));
    expect(show(1)).toContain(namesLeftWords(1));
    expect(namesLeftWords(1)).not.toBe(namesLeftWords(3));
    expect(show()).not.toContain("with no name");
  });
});

describe("PasteKeepPreview after a refused name", () => {
  it("marks each column whose new name is in use, with where to type a name of its own", () => {
    const out = html(createElement(PasteKeepPreview, { view: VIEW, skipped: [], warning: null, busy: false, clash: ["c1"], onAdd: noop, onDismiss: noop }));
    expect(out).toContain(PASTE_KEEP_WORDS.renameHere);
    expect(out.split(PASTE_KEEP_WORDS.renameHere)).toHaveLength(2);
  });
});

describe("PasteKeepPreview into a list", () => {
  it("says which list and stage everyone joins, and adds only to the list when nobody is new", () => {
    const list = { listId: "lst_000000000001", stage: null, existing: 2, name: "Conference contacts", stageName: "Met" };
    const out = html(createElement(PasteKeepPreview, { view: { ...VIEW, list }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(out).toContain(pasteJoinsLine("Conference contacts", "Met", 2));
    expect(out).toContain(LIST_MESSAGES.consent);
    expect(out).toContain(keepAddWords(1, 1, 1, 5));

    const onlyHere: typeof VIEW = { ...VIEW, list, rows: [], counts: { ...VIEW.counts, people: 0, companies: 0 }, keep: { ...VIEW.keep, items: [], fills: { people: 0, companies: 0, values: 0 }, linkedinOnly: 0 } };
    expect(html(createElement(PasteKeepPreview, { view: onlyHere, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }))).toContain(LIST_WORDS.addToNamed("Conference contacts"));
  });
});

describe("PasteKeepPreview, a list of investors", () => {
  const nothingNew = { rows: [], counts: { ...VIEW.counts, people: 0, companies: 0 }, keep: { ...VIEW.keep, items: [], fills: { people: 0, companies: 0, values: 0 }, linkedinOnly: 0 } };
  const show = (over: Partial<typeof VIEW>) => html(createElement(PasteKeepPreview, { view: { ...VIEW, ...over }, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));

  it("says which firms here already will show, beside what else it adds", () => {
    const out = show({ investors: 12 });
    expect(out).toContain(investorsHereWords(12));
    expect(out).toContain(keepAddWords(1, 1, 1, 5));
    for (const none of [show({}), show({ investors: 0 })]) expect(none).not.toContain("Find investors");
  });

  it("names its button for them when that is all there is, and for the list when it joins one", () => {
    expect(show({ ...nothingNew, investors: 2 })).toContain(`>${showInvestorsWords(2)}</button>`);
    const list = { listId: "lst_000000000001", stage: null, existing: 2, name: "Conference contacts", stageName: "Met" };
    expect(show({ ...nothingNew, investors: 2, list })).toContain(LIST_WORDS.addToNamed("Conference contacts"));
  });
});

describe("PasteKeepPreview, Vizzy reads on a new text field", () => {
  it("shows a box the admin can change before Add, and sends it only when it differs", () => {
    const notes = item({ id: "c9", headers: ["Notes"], object: "company", label: "Notes", vizzy: false, vizzyToggle: true, vizzyDefault: false });
    const view = { ...VIEW, keep: { ...VIEW.keep, items: [notes] } };
    const out = html(createElement(PasteKeepPreview, { view, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(out).toContain(`aria-label="${PASTE_KEEP_WORDS.colVizzy}: Notes"`);
    const choices = initialChoices(view.keep);
    expect(choices.c9).toMatchObject({ use: "new", vizzyReads: false });
    expect(choicesToSend(view.keep, choices).c9).toEqual({ use: "new" });
    expect(choicesToSend(view.keep, { c9: { ...choices.c9!, vizzyReads: true } }).c9).toEqual({ use: "new", vizzyReads: true });
  });

  it("with the column check, warns of a missing name, shows the column with no name and asks about a People field (PASTE_COLUMN_CHECK_ENABLED)", () => {
    const view = {
      ...VIEW,
      columns: { read: [{ header: "Company Name", as: "Firm name", example: "Meadow Seed Fund" }, { header: "First Name", as: "First name" }], left: [] },
      keep: {
        ...VIEW.keep,
        items: [
          item({ id: "c0", headers: ["Total Number of Investments"], object: "company", kind: "ask", fieldObject: "person", fieldLabel: "Total Number of Investments", label: "Investments made", type: "number", typeLabel: "number", defaultUse: "new", example: "155" }),
        ],
        unnamed: [{ column: 16, example: "SaaS, Software" }],
        wider: { names: 15, cells: 16 },
      },
    };
    const out = html(createElement(PasteKeepPreview, { view, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    for (const w of [PASTE_COLUMN_WORDS.checkTitle, widerWords(16, 15, [16]), unnamedColumnWords(16), "SaaS, Software", PASTE_COLUMN_WORDS.leftUntilNamed, PASTE_COLUMN_WORDS.peopleQuestion, firmFieldWords("Investments made"), peopleFieldWords("Total Number of Investments"), "Meadow Seed Fund"]) {
      expect(out).toContain(w);
    }
    // The firm is picked to start with, and nothing new is made on People.
    expect(initialChoices(view.keep).c0?.use).toBe("new");
    expect(newFieldCounts(view.keep, initialChoices(view.keep))).toEqual({ person: 0, company: 1 });
    expect(newFieldCounts(view.keep, { c0: { use: "existing", label: "Investments made" } })).toEqual({ person: 0, company: 0 });
    // The People radio reaches the route as use "existing"; the firm, as the card started.
    expect(choicesToSend(view.keep, { c0: { use: "existing", label: "Investments made" } }).c0).toEqual({ use: "existing" });
    expect(choicesToSend(view.keep, initialChoices(view.keep)).c0).toEqual({ use: "new" });
  });

  it("without the column check, shows none of it", () => {
    const out = html(createElement(PasteKeepPreview, { view: VIEW, skipped: [], warning: null, busy: false, onAdd: noop, onDismiss: noop }));
    expect(out).not.toContain(PASTE_COLUMN_WORDS.checkTitle);
    expect(out).not.toContain(PASTE_COLUMN_WORDS.leftUntilNamed);
    expect(out).not.toContain(PASTE_COLUMN_WORDS.peopleQuestion);
  });
});
