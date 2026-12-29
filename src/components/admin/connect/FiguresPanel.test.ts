import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import type { ApprovedRow, FigureOffer } from "@/lib/brandFigures/offers";
import { FiguresLists, exampleOf, type FiguresView } from "./FiguresPanel";
import { errorText } from "./api";

// What we can say: what each person sees of a made-up product's figures.
const offer: FigureOffer = {
  kind: "first_week", event: "booking_made", step: null, value: 38, part: 24, base: 64, thing: null, from: "2026-10-01", to: "2026-11-30", number: "38%",
  words: "of new people did “Booking made” in their first week",
  line: "38% of new people did “Booking made” in their first week",
  counted: "24 of the 64 people who signed up in October and November 2026 (UTC) had a booking_made event within 7 days. Deleted accounts aren't counted.",
  note: "Acme's own data, 64 sign ups in October and November 2026",
  last: null,
};
const approved: ApprovedRow = {
  id: "bfg_1", kind: "who", value: 140, example: "140 clinics took a booking (Acme's own data, November 2026).", line: "140 clinics took a booking in November 2026", counted: "Different clinics with a booking_made event, 1 to 30 November 2026.", words: "clinics took a booking", period: "November 2026",
  approvedBy: "Sam Admin", approvedAt: "2026-12-02T10:00:00.000Z", until: "2027-11-30", tooOld: false, articles: [{ ref: "ws_1/cp_1", title: "Empty slots", at: "2026-12-03T10:00:00.000Z" }, { ref: "ws_1/cp_2", title: "No shows", at: "2026-12-04T10:00:00.000Z" }], newer: null, noNewer: null,
};
const view = (over: Partial<FiguresView> = {}): FiguresView => ({
  product: "Acme app", approved: [approved], waiting: [offer], notYet: [{ key: "waiting", name: "“Waiting list opened”", tooFew: true, why: "Only 7 clinics in November 2026. YouGrow offers a figure from 10." }], notes: [], live: true, failed: false, approvedCount: 1, max: 20, canApprove: true, ...over,
});
const text = (v: FiguresView) =>
  renderToStaticMarkup(createElement(FiguresLists, { view: v, connectionId: "pcn_1", onOpenCatalog: () => undefined, onChanged: async () => undefined }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("What we can say", () => {
  it("shows an admin what is approved, by whom and where it is used, what waits, and why the rest can't", () => {
    const t = text(view());
    expect(t).toContain("140 clinics took a booking in November 2026 Approved Withdraw");
    expect(t).toContain("Approved by Sam Admin on 2 Dec 2026. In 2 articles");
    expect(t).toContain("38% of new people did “Booking made” in their first week Approve");
    expect(t).toContain("“Waiting list opened” Too few Only 7 clinics in November 2026.");
    expect(dashesIn(t)).toEqual([]);
  });

  it("shows a member the same lists with nothing to press", () => {
    const t = text(view({ canApprove: false }));
    expect(t).toContain("140 clinics took a booking");
    expect(t).not.toMatch(/Withdraw |Approve /);
    expect(t).toContain("Only an admin can approve or withdraw a figure.");
  });

  it("offers a newer month beside the approved one, which stays in use", () => {
    const t = text(view({ approved: [{ ...approved, newer: { ...offer, line: "152 clinics took a booking in December 2026" } }], waiting: [] }));
    expect(t).toContain("Articles keep using the approved one until you approve it. 152 clinics took a booking in December 2026 Approve");
    expect(text(view({ approved: [{ ...approved, tooOld: true }] }))).toContain("Too old for new articles");
  });

  it("never lets a failed read look like nothing to offer", () => {
    const empty = { approved: [], waiting: [], notYet: [] };
    expect(text(view({ ...empty, failed: true }))).toContain("Some figures couldn't be counted this time");
    expect(text(view({ ...empty, failed: true }))).not.toContain("Nothing to offer yet");
    expect(text(view(empty))).toContain("Nothing to offer yet. YouGrow counts the things named in the Catalog once Acme app has sent a whole month of them.");
    expect(text(view({ notes: ["Acme app sends no sign up date, so YouGrow can't count what people do in their first week."] }))).toContain("sends no sign up date");
  });

  it("folds a long list of what can't be offered yet", () => {
    const notYet = Array.from({ length: 9 }, (_, i) => ({ key: String(i), name: `“Thing ${i}”`, tooFew: false, why: "Too many." }));
    const t = text(view({ notYet }));
    expect(t).toContain("“Thing 5”");
    expect(t).not.toContain("“Thing 6”");
    expect(t).toContain("Show all 9 that can't be offered yet");
  });

  it("shows how an article could say it, and says each refusal in plain words", () => {
    expect(exampleOf(offer, "of new clinics took a booking in their first week")).toBe("38% of new clinics took a booking in their first week (Acme's own data, 64 sign ups in October and November 2026).");
    for (const error of ["brand_figures_disabled", "figure_changed", "figure_gone", "figure_unreadable", "too_many_figures"]) {
      const said = errorText({ error });
      expect(said, error).not.toBe(error);
      expect(dashesIn(said), error).toEqual([]);
    }
  });
});
