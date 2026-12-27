import { slide } from "@/lib/raise/docs/testing/fixtures";
import type { MetricBlock, Slide } from "@/lib/raise/docs/types";

/**
 * Made up decks for Your story's tests: Acme, a startup that fills clinics' empty bookings, and
 * Fernhill, a plant shop asking a lender for a loan. No real brand, person or number.
 */

/** Monthly revenue read from a connected tool. */
export const MRR: MetricBlock = {
  id: "mb_mrraaaaa",
  meaning: "mrr",
  grain: "month",
  months: 6,
  name: "Monthly recurring revenue",
  value: 31400,
  unit: "money",
  currency: "GBP",
  display: "£31,400",
  periodWords: "Nov 2026",
  connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa",
  source: { kind: "connected", connector: "Stripe" },
  asOf: "2026-12-02T09:00:00.000Z",
};
/** A chart over twelve weeks: its figure is their total, its name speaks of one week. */
export const LAUNCH_WEEKS: MetricBlock = {
  id: "mb_weeksaaa",
  meaning: "waitlistSignups",
  grain: "week",
  weeks: 12,
  name: "Sign-ups a week",
  value: 1240,
  unit: "count",
  display: "1,240",
  series: [
    { label: "19 Nov", value: 590 },
    { label: "26 Nov", value: 650 },
  ],
  periodWords: "12 weeks to 26 Nov",
  source: { kind: "insights" },
  asOf: "2026-11-26T10:00:00.000Z",
};
export const TYPED: MetricBlock = {
  id: "mb_typedaaa",
  meaning: "typed",
  grain: "total",
  name: "Clinics on a yearly plan",
  value: 61,
  unit: "count",
  display: "61",
  source: { kind: "typed" },
  asOf: "2026-12-01T09:00:00.000Z",
};
/** A number the deck still needs: no figure, so no line that names it can be used. */
export const MISSING: MetricBlock = { id: "mb_holeaaaa", meaning: "payingCustomers", grain: "total", name: "Paying customers", value: null, unit: "count", display: "", source: { kind: "typed" }, asOf: "2026-12-01T09:00:00.000Z" };

/** An investor deck: a cover with a line, a solution slide whose headline is only its label, and numbers on two slides. */
export function investorSlides(): Slide[] {
  return [
    slide({ id: "sl_cover000", section: "cover", headline: "Acme", points: ["Acme fills empty slots at small clinics", "Seed round"] }),
    slide({ id: "sl_problem0", section: "problem", headline: "Small clinics lose a day a week to missed bookings", blocks: [TYPED] }),
    slide({ id: "sl_solution", section: "solution", headline: "Our solution", points: ["Acme texts the next patient the moment a slot opens", "Set up in an afternoon"] }),
    slide({ id: "sl_traction", section: "traction", headline: "{{mb_mrraaaaa}} a month from 61 clinics", points: ["{{mb_holeaaaa}} of them pay"], blocks: [LAUNCH_WEEKS, MRR, MISSING] }),
    slide({ id: "sl_ask00000", section: "ask", headline: "We're raising £400,000 to reach 500 clinics", notes: "Say the valuation only if they ask" }),
  ];
}

/** A lender pack: what the money is for and how it repays, with its sales. */
export function lenderSlides(): Slide[] {
  return [
    slide({ id: "sl_cover001", section: "cover", headline: "Fernhill", points: ["A plant shop and nursery in Leeds since 2019"] }),
    slide({ id: "sl_sales000", section: "sales", headline: "Sales grew every spring for four years", blocks: [{ ...TYPED, id: "mb_salesaaa", name: "Sales last year", display: "£212,000", value: 212000, unit: "money", currency: "GBP" }] }),
    slide({ id: "sl_funds000", section: "use_of_funds", headline: "£40,000 pays for a second greenhouse" }),
    slide({ id: "sl_repay000", section: "repayment", headline: "Spring sales cover each month's payment twice over" }),
  ];
}
