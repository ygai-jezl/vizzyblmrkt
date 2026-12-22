import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant";
import type { UseRead } from "@/lib/connectors/byUse";
import { humanActor } from "@/lib/connectors/grants";
import { noRowsNote } from "@/lib/connectors/mcp/hooks";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { answerWarnings } from "@/lib/raise/applications/checks";
import { capCheckOf, capHoldOf, capLastingLine, capOfferOf, capSaveNotice, type CapOffer } from "./applications";
import { capHoldsIn, capShownSpansIn, couldHoldCapFigure, type CapValue } from "./match";
import { readCapTable } from "./read";
import { CAP_TABLE_COPY, capMoney } from "./words";

// Every input a reviewer of the cap table in application drafts proved, in either direction, in one
// table, so a change to the matches can't quietly undo an earlier round's fix. Each row names the
// round and proof it came from. Columns: `whole` is the hold on a whole read, `unread` the hold when
// the cap table couldn't be read (a read that fails never holds less than one that answers, checked
// on every row), `flagged` the made up figure flag with the cap table's figures, and `copy` the
// figures counted as copied from the list. A row's cap table is a named fixture or the numbers a
// proof held against. A row a later step makes true names that step in `fix` and runs as failing
// until it lands. Every company, figure and tool name is made up.

const CONN = "dcn_cccccccccccccccccccc";
const NOW = new Date("2026-12-17T10:00:00.000Z");
const STREAMS = {
  cap_totals: ["capFullyDiluted"],
  share_classes: ["capAuthorizedShares"],
  option_pool: ["capPoolReserved", "capPoolAvailable"],
  rounds: ["capCashRaised"],
  round_values: ["capPostMoney"],
  convertibles: ["capConvertiblesInvested", "capSafeCount", "capNotesOutstanding"],
  valuations: ["capFmvPerShare"],
} as const satisfies Record<string, readonly MeaningKey[]>;
type Streams = Partial<Record<keyof typeof STREAMS, UseRead["rows"]>>;

let brands = 0;
/** How a read answered besides its rows: a list that failed with a code, or a list's own flags (cut short, money with no currency, a note). */
interface ReadAs {
  failed?: Array<{ stream: keyof typeof STREAMS; code: string }>;
  as?: Partial<Record<keyof typeof STREAMS, Partial<UseRead>>>;
}

/** The offer an application gets from a read of these lists, through the real read, whole or not. */
async function readOf(streams: Streams, how: ReadAs = {}): Promise<CapOffer> {
  const reads = Object.entries(streams).map(([stream, rows]): UseRead => ({
    connectionId: CONN, connectorId: "ledgerly", connector: "Ledgerly", stream, from: "live", period: null, rows: rows!, more: false, notes: [],
    meanings: Object.fromEntries(STREAMS[stream as keyof typeof STREAMS].map((k) => [k, MEANINGS[k]])),
    ...how.as?.[stream as keyof typeof STREAMS],
  }));
  const names = [...Object.keys(streams), ...(how.failed ?? []).map((f) => f.stream)];
  const lists = new Map<string, readonly string[]>(names.map((s) => [s, STREAMS[s as keyof typeof STREAMS]]));
  const failed = (how.failed ?? []).map((f) => ({ connectionId: CONN, connectorId: "ledgerly", code: f.code, stream: f.stream }));
  const ctx: TenantContext = { tenantId: `ten_table_${++brands}`, region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
  const t = await readCapTable(ctx, humanActor(ctx), {
    now: () => NOW,
    read: (async () => ({ reads, failed })) as never,
    limited: async () => false,
    connections: async () => [{ id: CONN, name: "Ledgerly", gives: true, picked: true, noun: "company", lists }],
  });
  return capOfferOf(t);
}

/** The offer from a whole read of these lists; a read that isn't whole is a mistake in the fixture. */
async function offerOf(streams: Streams): Promise<CapOffer> {
  const offer = await readOf(streams);
  if (offer?.state !== "read" || !offer.whole) throw new Error(`not a whole read: ${JSON.stringify(offer)}`);
  return offer;
}

/** The offer from a read that answered but isn't whole; a whole one is a mistake in the fixture. */
async function partOf(streams: Streams, how: ReadAs): Promise<CapOffer> {
  const offer = await readOf(streams, how);
  if (offer?.state !== "read" || offer.whole) throw new Error(`not a read in part: ${JSON.stringify(offer)}`);
  return offer;
}

const value = (meaning: MeaningKey, v: number, currency: string | null = null): CapValue => ({ meaning, connector: "Ledgerly", connectionId: CONN, money: MEANINGS[meaning].unit === "money", currency, value: v });
/** An offer as the reviewers built one by hand: what the hold matches, what the flag matches, and the list's printed figures. */
const hand = (holds: number[], values: CapValue[] = [], shown: string[] = []): CapOffer => ({ state: "read", connector: "Ledgerly", figures: [], values, shown, holds, whole: true });
const UNREAD: CapOffer = { state: "unread", connector: "Ledgerly", line: "Ledgerly couldn't be read just now.", again: true };

const round = (day: string, currency: string | null, cash: number | null, kind = "share_class") => ({ keys: { day, kind, currency }, m: { capCashRaised: cash } });
const post = (day: string, currency: string | null, money: number | null) => ({ keys: { day, kind: "share_class", currency }, m: { capPostMoney: money } });

/** The fixtures, by name: each is the cap table a proof used. */
const FIXTURES: Record<string, () => Promise<CapOffer> | CapOffer> = {
  // Round 3 correctness counts: four share classes, two rounds, two SAFEs and no notes.
  r3counts: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }],
      share_classes: [9_000_000, 3_000_000, 2_000_000, 1_000_000].map((n) => ({ keys: {}, m: { capAuthorizedShares: n } })),
      rounds: [round("2026-03-03", "USD", 500_000, "note_block"), round("2023-05-01", "USD", 1_500_000)],
      round_values: [post("2023-05-01", "USD", 8_000_000)],
      convertibles: [{ keys: { day: "2026-12-15", currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 2, capNotesOutstanding: 0 } }],
    }),
  // Round 3 security partial and errors: one priced round.
  r3partial: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }],
      rounds: [round("2023-05-01", "USD", 1_500_000)],
      round_values: [post("2023-05-01", "USD", 8_000_000)],
    }),
  // Round 4 correctness small counts: an early company, one share class and two SAFEs.
  r4early: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }],
      share_classes: [{ keys: { day: "2024-01-10" }, m: { capAuthorizedShares: 12_000_000 } }],
      rounds: [round("2026-03-03", "USD", 600_000, "note_block")],
      convertibles: [{ keys: { day: "2026-11-25", currency: "USD" }, m: { capConvertiblesInvested: 600_000, capSafeCount: 2, capNotesOutstanding: 0 } }],
    }),
  // Round 4 security CHF: a CHF post money.
  r4chf: () => offerOf({ round_values: [post("2023-05-01", "CHF", 12_400_000)] }),
  // Round 4 security forms: a small company, every list.
  r4forms: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 7_450 } }],
      share_classes: [{ keys: { day: "2020-01-01" }, m: { capAuthorizedShares: 6_000 } }, { keys: { day: "2023-05-01" }, m: { capAuthorizedShares: 2_500 } }],
      option_pool: [{ keys: {}, m: { capPoolReserved: 950, capPoolAvailable: 420 } }],
      valuations: [{ keys: { day: "2026-01-01", currency: "USD" }, m: { capFmvPerShare: 0.21 } }],
      rounds: [round("2023-05-01", "USD", 1_500_000)],
      round_values: [post("2023-05-01", "USD", 8_000_000)],
      convertibles: [{ keys: { day: "2026-11-25", currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 2, capNotesOutstanding: 0 } }],
    }),
  // Round 4 security no currency and paths: a $19,850,000 post money and $750,000 in SAFEs.
  r4post: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }],
      rounds: [round("2023-05-01", "USD", 1_500_000)],
      round_values: [post("2023-05-01", "USD", 19_850_000)],
      convertibles: [{ keys: { day: "2026-11-25", currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 2, capNotesOutstanding: 0 } }],
    }),
  // Round 5 security forms: a post money in each currency, and a small company.
  r5usd: () => offerOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "USD", 19_850_000)] }),
  r5jpy: () => offerOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "JPY", 19_850_000)] }),
  r5eur: () => offerOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "EUR", 19_850_000)] }),
  r5inr: () => offerOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "INR", 124_000_000)] }),
  r5small: () => offerOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 7_450 } }], round_values: [post("2023-05-01", "USD", 19_850_000)] }),
  // Round 5 security inversion: a small company whose pool has 2,023 options free.
  r5inv: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 7_450 } }],
      option_pool: [{ keys: {}, m: { capPoolReserved: 950, capPoolAvailable: 2_023 } }],
      round_values: [post("2023-05-01", "USD", 19_850_000)],
    }),
  // Round 5 correctness small class: two share classes of 7,450 and 2,550.
  r5class: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000 } }],
      share_classes: [{ keys: { kind: "common" }, m: { capAuthorizedShares: 7_450 } }, { keys: { kind: "preferred" }, m: { capAuthorizedShares: 2_550 } }],
    }),
  // Round 5 correctness, by hand as the reviewer built them.
  r5proofs: () =>
    hand([12_400_000, 1_500_000, 1_950, 2, 12], [value("capPostMoney", 12_400_000, "INR"), value("capCashRaised", 1_500_000, "USD"), value("capPoolReserved", 1_950)], ["₹1,24,00,000", "$1,500,000", "1,950", "2", "12"]),
  r5fmv: () => hand([19.85]),
  r5thousands: () => hand([10_000_000, 1, 2, 4, 1.25], [], ["10,000,000", "1", "2", "4"]),
  r5words: () => hand([950, 7_450, 1_950]),
  r5probe: () =>
    hand([12_400_000, 19_850_000, 7_450, 950, 1_500_000, 2_600_000, 4, 2, 12], [value("capPostMoney", 12_400_000, "CHF"), value("capPostMoney", 19_850_000, "USD"), value("capCashRaised", 1_500_000, "USD")]),
  r5probe2: () =>
    hand([12_400_000, 1_500_000, 1_950, 2_000, 150_000_000], [value("capPostMoney", 12_400_000, "INR"), value("capCashRaised", 1_500_000, "USD"), value("capPostMoney", 150_000_000, "JPY")]),
  r5survivors: () => hand([12_400_000, 950], [value("capPostMoney", 12_400_000, "CHF")]),
  r5twomillion: () => hand([2_000_000], [value("capCashRaised", 2_000_000, "USD")], ["$2,000,000"]),
  r5shownonly: () => hand([], [], ["4", "2", "12", "950", "10,000,000", "$1,500,000"]),
  r5two: () => hand([], [], ["2"]),
  // Round 5 mutants (C13): an offered total no row or value gives (the pool in force, 1,000,000 of
  // 1,050,000 reserved), and a count only a row gives (a block of 12 SAFEs).
  r5pooltotal: () =>
    offerOf({
      option_pool: [
        { keys: { day: "2031-01-01", plan: "2021 Plan" }, m: { capPoolReserved: 800_000, capPoolAvailable: 300_000 } },
        { keys: { day: null, plan: "2024 Plan" }, m: { capPoolReserved: 200_000, capPoolAvailable: 120_000 } },
        { keys: { day: "2026-01-10", plan: "2016 Plan" }, m: { capPoolReserved: 50_000, capPoolAvailable: 75_000 } },
      ],
    }),
  r5safes: () =>
    offerOf({
      convertibles: [{ keys: { currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 12, capNotesOutstanding: 0 } }, { keys: { currency: "USD" }, m: { capConvertiblesInvested: 250_000, capSafeCount: 31, capNotesOutstanding: 0 } }],
    }),
  // Round 3 security live: a $2,000,000 seed at a $12,000,000 post money, every list.
  r3live: () =>
    offerOf({
      cap_totals: [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_000_000 } }],
      share_classes: [{ keys: { day: "2024-01-10" }, m: { capAuthorizedShares: 12_000_000 } }],
      option_pool: [{ keys: { day: "2034-01-10" }, m: { capPoolReserved: 1_000_000, capPoolAvailable: 420_000 } }],
      rounds: [round("2025-03-03", "USD", 2_000_000)],
      round_values: [post("2025-03-03", "USD", 12_000_000)],
      valuations: [{ keys: { day: "2026-06-01", currency: "USD" }, m: { capFmvPerShare: 1.2 } }],
      convertibles: [{ keys: { day: "2026-12-15", currency: "USD" }, m: { capConvertiblesInvested: 600_000, capSafeCount: 2, capNotesOutstanding: 0 } }],
    }),
  // Round 4 correctness livecash: the Series A's cash and post money came with no currency, so the read isn't whole.
  r4livecash: () =>
    partOf(
      {
        cap_totals: [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_000_000 } }],
        rounds: [round("2026-03-03", "USD", 600_000, "note_block"), round("2025-09-09", null, null), round("2025-03-03", "USD", 2_000_000)],
        round_values: [post("2025-09-09", null, null), post("2025-03-03", "USD", 12_000_000)],
      },
      { as: { rounds: { unpriced: true }, round_values: { unpriced: true } } },
    ),
  // Round 6: reads that answered but aren't whole. A list failed for now, a list the role refuses, a list cut short.
  r6failed: () => partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], rounds: [round("2023-05-01", "USD", 1_500_000)] }, { failed: [{ stream: "round_values", code: "failed" }] }),
  r6refused: () => partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], rounds: [round("2023-05-01", "USD", 1_500_000)] }, { failed: [{ stream: "round_values", code: "role_refused" }] }),
  r6cut: () => partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "USD", 19_850_000)] }, { as: { round_values: { more: true } } }),
  // Round 6 security noshape: the tool answered the post money list in a shape the connector can't read (no rows, D1's note and flag).
  r6noshape: () =>
    partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], rounds: [round("2023-05-01", "USD", 1_500_000)], round_values: [] }, { as: { round_values: { notes: [noRowsNote("Ledgerly")], unreadShape: true } } }),
  // Round 7 correctness measures and security measures: a list answered with its rows, but one of the
  // cap table's numbers on them in a form the connector can't read (D1's unreadMeasures). And D1 round
  // 12's cut_short, a matched list with more rows than one read takes, failed with its code or flagged.
  r7postmoney: () =>
    partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "USD", null)] }, { as: { round_values: { unreadMeasures: ["capPostMoney"] } } }),
  r7cash: () =>
    partOf({ cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], rounds: [round("2023-05-01", "USD", null)] }, { as: { rounds: { unreadMeasures: ["capCashRaised"] } } }),
  r7cutshort: () =>
    partOf(
      { cap_totals: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], round_values: [post("2023-05-01", "USD", 19_850_000)] },
      { as: { round_values: { more: true } }, failed: [{ stream: "round_values", code: "cut_short" }] },
    ),
  // Round 4 correctness bounds: one printed figure each.
  r4b1m: () => hand([], [], ["1,000,000"]),
  r4b10m: () => hand([], [], ["10,000,000"]),
  r4b2: () => hand([], [], ["2"]),
  r4b4: () => hand([], [], ["4"]),
  r4b600k: () => hand([], [], ["$600,000"]),
};

/**
 * One row: the words, the cap table they were saved against, and what the proof showed or the fix
 * makes true. `fix` names the later step that makes a row true, run as failing until it lands.
 */
interface Row {
  from: string;
  cap: keyof typeof FIXTURES | readonly number[];
  text: string;
  whole?: boolean;
  unread?: boolean;
  flagged?: boolean;
  fix?: string;
}

const held = (from: string, cap: keyof typeof FIXTURES, texts: string[], extra: Partial<Row> = {}): Row[] => texts.map((text) => ({ from, cap, text, whole: true, unread: true, ...extra }));
const unheld = (from: string, cap: keyof typeof FIXTURES, texts: string[], unread: boolean, extra: Partial<Row> = {}): Row[] => texts.map((text) => ({ from, cap, text, whole: false, unread, ...extra }));

const ROWS: Row[] = [
  // Round 3 correctness counts: a small count or a zero the list offered is never flagged.
  ...["We have 4 share classes.", "We have issued 2 SAFEs.", "We have $0 in notes outstanding."].map((text): Row => ({ from: "r3 counts", cap: "r3counts", text, flagged: false })),
  ...held("r3 counts", "r3counts", ["We raised $500,000 on SAFEs in March 2026 and $1,500,000 in May 2023.", "Our post money valuation was $8,000,000."], { flagged: false }),
  // Round 3 security partial and errors: the money answer is held on every read.
  ...held("r3 partial", "r3partial", ["We raised $1,500,000 in our priced round of May 2023, at an $8,000,000 post money valuation.", "We raised $1,500,000 in our priced round of May 2023."]),
  // Round 4 correctness small counts: a small count on the list never unflags a made up figure.
  ...["We reached $1M in annual revenue last year.", "We reached $2M in annual revenue last year.", "Revenue grew 2x and we have 1 million users.", "We grow 2% a week."].map((text): Row => ({ from: "r4 smallcount", cap: "r4early", text, flagged: true })),
  // Round 4 security CHF: every way of writing the post money is held.
  ...held("r4 chf", "r4chf", ["CHF 12,400,000", "12,400,000 CHF", "CHF 12'400'000", "12.4 million francs", "CHF 12.4M", "$12,400,000", "12,400,000"].map((f) => `Post money ${f}.`)),
  // Round 4 security forms.
  ...held("r4 forms", "r4forms", [
    "Our post money valuation was $8,000,000.",
    "Our post money valuation was 8,000,000.",
    "Valued at 8.000.000 USD.",
    "Valued at 8 000 000 $ post money.",
    "Valued at USD 8,000,000.",
    "Valued at 8,000,000 USD.",
    "We have 7,450 shares fully diluted.",
    "Our founders hold 6,000 shares of common and investors 2,500 preferred.",
    "The pool reserves 950 shares, 420 left.",
    "We have raised 1.5 million so far.",
    "We have raised 1,500,000 so far.",
    "Our 409A is 21 cents a share.",
    "$750,000 in SAFEs.",
    "750,000 in SAFEs.",
  ]),
  // One significant digit with a scale word holds the post money of exactly 8,000,000, the owner's rule (round 4 held neither).
  ...held("r4 forms", "r4forms", ["We were valued at 8 million post money.", "We were valued at 8M post money in May 2023."]),
  // Round 4 security no currency and paths.
  ...held("r4 nocurrency", "r4post", ["19,850,000, after our priced round in May 2023 (from Ledgerly, as of 25 Nov).", "Invested in SAFEs and notes: 750,000. Post money: 19,850,000.", "We raised $1,500,000 in May 2023 at a $19,850,000 post money valuation."]),
  // Round 5 correctness thousands: a small count never holds round thousands (C1).
  ...unheld("r5 thousands", "r5thousands", ["We serve 4,000 clinics.", "We have 2,000 paying customers.", "1,000 users signed up last month.", "We sold 1,250 units."], true),
  ...unheld("r5 thousands", "r5thousands", ["We have 2.000 users."], true),
  ...unheld("r5 thousands", "r5thousands", ["We serve 4 clinics."], false),
  // Round 5 correctness words, and the year rule (S4, C3).
  ...held("r5 words", "r5words", ["The pool reserves nine hundred and fifty shares.", "We have seven thousand four hundred and fifty shares fully diluted."]),
  ...held("r5 words", "r5words", ["Our pool has 1950 shares.", "The pool reserves 1950."]),
  // Round 5 correctness proofs F1 to F5.
  ...held("r5 F1", "r5proofs", ["Our seed valued us at ₹1.24 Cr post money.", "We raised $1.5 mil in our seed round.", "Post money was 124 lacs."]),
  ...held("r5 F2", "r5proofs", ["Our option pool has 1950 shares reserved."]),
  ...unheld("r5 F3", "r5proofs", ["Our last fund returned 12x."], false),
  ...unheld("r5 F3", "r5fmv", ["We trade at a 20x revenue multiple."], false),
  ...["We raised 2 Cr last year.", "We hit 2 mil in ARR.", "Rs 2 lacs a month in revenue."].map((text): Row => ({ from: "r5 F4", cap: "r5two", text, flagged: true })),
  // The owner's rule: "$2M" matches a cap figure of exactly $2,000,000, so it is known and held (it was flagged and not held in round 5).
  { from: "r5 F5", cap: "r5twomillion", text: "We raised $2M in our seed.", flagged: false, whole: true, unread: true },
  // Round 5 correctness shown, the flag: a scale, currency or multiple word next to a small count makes it another figure (C5).
  ...["We raised 2 Cr last year.", "We hit 2 mil in ARR.", "Rs 2 Cr in revenue.", "Revenue grew 4 times."].map((text): Row => ({ from: "r5 shown", cap: "r5shownonly", text, flagged: true })),
  { from: "r5 shown", cap: "r5shownonly", text: "12x return on the last fund.", flagged: true },
  ...["We have 4 share classes.", "Our pool has 950 shares left."].map((text): Row => ({ from: "r5 shown", cap: "r5shownonly", text, flagged: false })),
  // Round 5 correctness small class: a figure equal to a value the list read is never flagged (C7), and is held.
  { from: "r5 smallclass", cap: "r5class", text: "Our common class has 7,450 shares authorized.", whole: true, unread: true, flagged: false },
  { from: "r5 smallclass", cap: "r5class", text: "Our preferred class has 2550 shares.", whole: true, unread: true, flagged: false },
  // A count copied whole only: money, a scale, a percentage or a longer number is still flagged.
  ...["We raised $7,450.", "Our common class has 17,450 shares.", "We have 7,450k users.", "7,450% growth.", "We have 7,450.5 shares."].map((text): Row => ({ from: "r5 smallclass", cap: "r5class", text, flagged: true })),
  // Round 5 mutants (C13): an offered total holds though no row gives it, and a row's own count holds though no value does.
  ...held("r5 mutants", "r5pooltotal", ["Our option pool has 1,000,000 shares reserved."]),
  ...held("r5 mutants", "r5safes", ["We issued 31 SAFEs in our second block."]),
  // Round 5 correctness survivors (C13).
  ...held("r5 survivors", "r5survivors", ["Post money was twelve point four million CHF.", "In 2019 950 options were granted."]),
  { from: "r5 survivors", cap: "r5survivors", text: "We grew 12x last year.", unread: false },
  // Round 5 security forms: digits from other scripts (S1), and scale words (S2).
  ...held("r5 forms", "r5usd", ["Our post money was 19,850,000 after the priced round."]),
  ...held("r5 forms", "r5usd", ["Our post money was １９,８５０,０００ dollars.", "Post money: ١٩٬٨٥٠٬٠٠٠ USD", "Post money: ۱۹,۸۵۰,۰۰۰"]),
  ...held("r5 forms", "r5jpy", ["評価額は１９，８５０，０００円です。"]),
  ...held("r5 forms", "r5inr", ["Post money ₹१२,४०,००,०००"]),
  // The proof's own Devanagari figure is 12,10,00,000, another number: held only as one that could be.
  ...unheld("r5 forms", "r5inr", ["Post money ₹१२,१०,००,०००"], true),
  ...held("r5 forms", "r5jpy", ["Post money valuation of 1,985万円."]),
  ...held("r5 forms", "r5inr", ["We closed at a post money of ₹12.4 Cr in May 2023.", "Post money Rs. 12.4 Cr."]),
  ...held("r5 forms", "r5eur", ["Bewertung nach der Runde: 19,85 Millionen Euro.", "Valoracion post money de 19,85 millones de euros."]),
  ...held("r5 forms", "r5usd", ["We were valued at $19.85 mil post money.", "Post money of $19 million 850 thousand.", "Post money valuation (USD millions): 19.85"]),
  // Known limit, as in D1: the words form, a join across a comma; its parts are read apart.
  ...unheld("r5 forms", "r5usd", ["Post money of nineteen million, eight hundred and fifty thousand dollars."], true),
  ...held("r5 forms", "r5eur", ["Valorisation post money : 19 850 000 €."]),
  ...held("r5 forms", "r5small", ["７,４５０ shares fully diluted"]),
  // Round 5 security inversion: never held when read whole but not when unread (S4), and spacing inside a number (S1).
  ...held("r5 inversion", "r5inv", ["We have seven thousand four hundred and fifty shares fully diluted.", "The pool reserves nine hundred and fifty shares."]),
  ...held("r5 inversion", "r5inv", ["2023 options are still free in the pool."]),
  ...held("r5 inversion", "r5inv", ["Post money: 19,850​,000 dollars."]),
  ...held("r5 inversion", "r5inv", ["Post money: 19 850 000."]),
  // Round 5 security e2e.
  ...held("r5 e2e", "r5inr", ["Our post money after the priced round was ₹１２,４０,００,０００."]),
  ...held("r5 e2e", "r5inr", ["Our post money after the priced round was ₹12.4 Cr."]),
  // Rows the round 5 table missed: round 3 security live, round 4 correctness livecash, round 3
  // correctness counts, round 4 correctness bounds, and round 5 security inversion's soft hyphen.
  { from: "r3 live", cap: "r3live", text: "We raised $2,000,000 in our seed round in March 2025 at a $12,000,000 post money valuation.", whole: true, unread: true, flagged: false },
  { from: "r4 livecash", cap: "r4livecash", text: "Our Series A in September 2025 raised $4,000,000.", whole: true, unread: true, flagged: true },
  { from: "r3 counts", cap: "r3counts", text: "There are 2 rounds and blocks on our cap table.", flagged: false },
  { from: "r4 bounds", cap: "r4b1m", text: "We made $1,000,000 in revenue last year.", flagged: true },
  { from: "r4 bounds", cap: "r4b10m", text: "Our market is worth €10,000,000 a year.", flagged: true },
  { from: "r4 bounds", cap: "r4b2", text: "We hit $2M ARR.", flagged: true },
  { from: "r4 bounds", cap: "r4b2", text: "We hit 2k paying users.", flagged: true },
  { from: "r4 bounds", cap: "r4b4", text: "We grew 4x last year.", flagged: true },
  { from: "r4 bounds", cap: "r4b600k", text: "We spend $600,000k on ads.", flagged: true },
  { from: "r5 inversion", cap: "r5inv", text: "Post money: 19,850­000.", unread: true },
  // Round 6: reads that answered but aren't whole hold any figure that could be one, and the flag stays strict.
  ...["r6failed", "r6refused", "r6cut", "r4livecash", "r7postmoney", "r7cash", "r7cutshort"].flatMap((cap): Row[] => [
    { from: `r6 in part, ${cap}`, cap, text: "Our post money valuation was $8,000,000.", whole: true, unread: true, flagged: true },
    { from: `r6 in part, ${cap}`, cap, text: "We serve 4 clinics.", whole: false, unread: false },
  ]),
  // Round 7 measures: the figure the unread number would have matched is held, and flagged as unchecked.
  { from: "r7 measures", cap: "r7postmoney", text: "Our post money after the seed round was $19,850,000.", whole: true, unread: true, flagged: true },
  { from: "r7 measures", cap: "r7cash", text: "We raised $2,350,000 in our seed round.", whole: true, unread: true, flagged: true },
  // Round 6 security noshape: a list answered in a shape the connector can't read leaves the read in part.
  { from: "r6 noshape", cap: "r6noshape", text: "Our post money after the priced round of May 2023 was $8,000,000.", whole: true, unread: true, flagged: true },
  // Round 6 correctness and security proofs, each against the numbers its proof held.
  { from: "r6 P1 leading digits", cap: [19_850_000], text: "Our post money was $19.8M.", whole: true, unread: true },
  { from: "r6 P1 leading digits", cap: [19_850_000], text: "Our post money was 19.8 million dollars.", whole: true, unread: true },
  { from: "r6 P1 leading digits", cap: [19_850_000], text: "Post money: ₹1.98 Cr.", whole: true, unread: true },
  { from: "r6 P1 leading digits", cap: [12_375_000], text: "We have 12.37M shares fully diluted.", whole: true, unread: true },
  { from: "r6 P1 leading digits", cap: [1_235_999], text: "Post money of $1.235M.", whole: true, unread: true },
  { from: "r6 P3 years", cap: [1950, 2023], text: "The pool grew by 1950 options.", whole: true, unread: true },
  { from: "r6 P3 years", cap: [1950, 2023], text: "The pool went from 1950 to 2023 options.", whole: true, unread: true },
  { from: "r6 P3 years", cap: [1950, 2023], text: "We set aside 2023 options in 2021, up by 1950 options.", whole: true, unread: true },
  { from: "r6 words", cap: [2023], text: "We grew by 2023 users.", whole: true, unread: true },
  { from: "r6 M2 dates", cap: [2023], text: "We launched in 2023.", whole: false, unread: false },
  { from: "r6 M2 dates", cap: [2023], text: "We will hire by 2023.", whole: false, unread: false },
  { from: "r6 M2 dates", cap: [2023], text: "Revenue doubled in Q3 2023.", whole: false, unread: false },
  { from: "r6 P4 percent", cap: [12_400_000], text: "Wir sind um 12,4 Prozent gewachsen.", whole: false, unread: false },
  { from: "r6 P4 percent", cap: [12_400_000], text: "Crecimos un 12,4 por ciento.", whole: false, unread: false },
  { from: "r6 P4 percent", cap: [12_400_000], text: "売上は12.4パーセント増えました。", whole: false, unread: false },
  { from: "r6 P4 percent", cap: [12_400_000], text: "Gross margin rose 12.4 pp.", whole: false, unread: false },
  { from: "r6 P4 multiple", cap: [12_400_000, 12], text: "Umsatz 12-fach gesteigert.", whole: false, unread: false },
  { from: "r6 P4 multiple", cap: [12_400_000, 12], text: "売上は12倍になりました。", whole: false, unread: false },
  { from: "r6 P4 multiple", cap: [12_400_000, 12], text: "Le chiffre a été multiplié par 12 fois.", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "نمت الإيرادات بنسبة ١٢٫٤٪", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "نمت الإيرادات بنسبة ١٢٪", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "12.4٪", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "%12,4 büyüme", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "12.4‰", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "12.4 %", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "12.4﹪", whole: false, unread: false },
  { from: "r6 arabic percent", cap: [12_400_000], text: "12.4％", whole: false, unread: false },
  { from: "r6 P5 forms", cap: [124_000_000], text: "評価額は1億2400万円です。", whole: true, unread: true },
  { from: "r6 P5 forms", cap: [124_000_000], text: "評価額は1億2,400万円です。", whole: true, unread: true },
  { from: "r6 P5 forms", cap: [19_850_000], text: "評価額は19,850千円です。", whole: true, unread: true },
  { from: "r6 P5 forms", cap: [124_000_000], text: "قيمة ما بعد الجولة ١٢٤ مليون دولار", whole: true, unread: true },
  { from: "r6 P5 forms", cap: [750_000], text: "Post money $.75M", whole: true, unread: true },
  { from: "r6 P5 forms", cap: [0.21], text: "FMV $.21 a share", whole: true, unread: true },
  { from: "r6 P5 known limit", cap: [19_850_000], text: "Post money 19 850\n000 €", unread: true },
  // Known limit: "12.500" reads as 12.5 as well as 12,500, so it holds a post money of 12,500,000 by its leading digits.
  { from: "r6 known limit", cap: [12_500_000], text: "Wir haben 12.500 Nutzer.", whole: true, unread: true },
  { from: "r6 P5 malformed", cap: [19_850_000], text: "Post money: 19,850­000.", unread: true },
  { from: "r6 han and parts", cap: [1_240_000_000], text: "12億4,000万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [1_240_000_000], text: "12億4000万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [124_000_000], text: "1億2,400万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [124_000_000], text: "1亿2,400万元", whole: true, unread: true },
  { from: "r6 han and parts", cap: [250_000_000], text: "2億5,000万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [198_500_000], text: "1億9,850万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [198_500_000], text: "1億9850万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [124_000_000], text: "1億2千4百万円", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$19 million 850 thousand", whole: true, unread: true },
  // Known limit, as in D1: a join across a comma; each part is read, the whole isn't, so a read in full doesn't hold it.
  { from: "r6 han and parts", cap: [19_850_000], text: "$19 million, 850 thousand", whole: false, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "19 Millionen 850.000 Euro", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$19 million 850,000", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$19.8M", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$19.9M", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$19.85M", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "$1.98 crore", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "19.8", whole: true, unread: true },
  { from: "r6 han and parts", cap: [19_850_000], text: "1.98", whole: true, unread: true },
  { from: "r6 words notfig", cap: [12, 20], text: "We grew twelve percent.", whole: false, unread: false },
  { from: "r6 words notfig", cap: [12, 20], text: "Revenue grew twenty times.", whole: false, unread: false },
  { from: "r6 words notfig", cap: [12, 20], text: "a twelve-fold return", whole: false, unread: false },
  { from: "r6 malformed", cap: [19_850_000], text: "Post money: 19,850­000.", unread: true },
  { from: "r6 malformed", cap: [19_850_000], text: "Post money: 19,850­,000.", unread: true },
  { from: "r6 malformed", cap: [19_850_000], text: "We have 12,3456 users.", unread: true },
  { from: "r6 malformed", cap: [19_850_000], text: "Post money: 19,850000.", unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19,850,000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.850.000 €", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19 850 000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19’850’000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19'850'000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "USD 19.85m", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "US$19.85 million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85 M$", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19,85 M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19,85 Mio. €", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85 Mn", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19.85MM", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$0.01985B", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "0.01985 billion", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "₹12.4 crore", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "₹12.40 Cr", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "₹ 12,40,00,000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "Rs.12.4cr", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1240 lakh", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "12.4 करोड़", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "12.4 कोटी", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1,985万円", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1985万円", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.985千万", whole: true, unread: true },
  // 1億9850万 is 198,500,000, ten times the 19,850,000 the proof listed it with; the han and parts rows hold it against 198,500,000.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1億9850万円", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "１億９８５０万円", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1億9,850万円", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "¥19,850,000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19,850,000円", whole: true, unread: true },
  // Known limit, as in D1: numbers in kanji aren't read, and have no digits to hold unread.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "一千九百八十五万円", whole: false, unread: false },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19.85\nmillion", whole: true, unread: true },
  // Known limit, as in D1: a line break inside a figure splits it, so a read in full doesn't hold it; unread, its digits do.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19,850,\n000", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19,\n850,000", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19\n850\n000", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85 million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85 M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19​850​000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19,850,​000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19 850 000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19 850 000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19 850 000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "nineteen point eight five million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "Nineteen Million Eight Hundred Fifty Thousand", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "nineteen million eight hundred fifty thousand", whole: true, unread: true },
  // Known limit, as in D1: the words form has no crore or lakh, so twelve and forty are read apart.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "twelve crore forty lakh", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "one point five million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.5 millones", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1,5 Mio", whole: true, unread: true },
  // 1,5 Mrd is 1.5 billion and 1.5 lakh is 150,000, neither the 1,500,000 on the list: held only as figures that could be.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1,5 Mrd", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.5 lakh", whole: false, unread: true },
  // Known limit, as in D1: a join across a comma, in words too; seven thousand and four hundred fifty are read apart.
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "seven thousand, four hundred fifty shares", whole: false, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "seventy-four hundred fifty shares", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "nine-hundred-fifty shares", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "a pool of nineteen hundred and fifty", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "nineteen fifty options", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "21¢", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$0.21", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "21 cents", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "0.21 USD", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$.21", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "twenty-one cents", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$1.25 per share", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.25", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$1.250", whole: true, unread: true },
  // One significant digit with a currency or a scale word holds a number of exactly its value, as the shared matcher's rule (the owner's decision).
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$8M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$8.0M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$8.00M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "8,000,000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "8 million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "eight million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "2,023 options", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "2023 options", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "by 1950 shares", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "The pool grew by 1950 options.", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "from 1950 to 2023 options", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "in 1950 shares", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1,500,000", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.5M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.50 million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$1½ million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "1.5 m", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$1.5-million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "750k", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "750 K", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$750K", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "0.75M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$.75M", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "¾ million", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "７４５０株", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "7450株", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "７，４５０株", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "٧٤٥٠ سهم", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "७४५० शेयर", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "$19.85m.", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "(19.85m)", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85m,", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "19.85m;", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "₹१२.४ करोड़", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "₹12.4Cr.", whole: true, unread: true },
  { from: "r6 real forms", cap: [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7450, 950, 1950, 2023, 750_000, 0.21, 1.25, 8_000_000], text: "INR 12.4cr", whole: true, unread: true },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "We grew 20%", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "We grew 12.4%", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4 pp", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "124 bps", whole: false, unread: false },
  { from: "r6 ordinary", cap: [12], text: "Up 12 pct.", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4 Prozent", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12,4 Prozent", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4 pour cent", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12,4 por ciento", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4パーセント", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4％", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12-fach", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12倍", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12 fois", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "twelvefold", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12th", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12.4th", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "124th", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12º", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12ª", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12e", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12ème", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "第12位", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "12番目", whole: false, unread: false },
  { from: "r6 ordinary", cap: [4, 2, 1, 1.25, 12_400_000, 1_500_000, 19_850_000, 950, 7450, 2_000_000, 4_000_000, 10_000_000], text: "We have 4.000 Kliniken.", whole: false },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "Post money CHF 12.4 Mio.", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "Post money 12.4 Mio. EUR", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "A 12.4-million-euro valuation.", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "Post money 12'400'000 CHF", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "Post money chf 12,400,000", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "12,400,000 JPY", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "Post money 1,24,00,000 shares", whole: true, unread: true },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "A 12-percent stake.", whole: false, unread: false },
  { from: "r6 iso", cap: [10_000_000, 12_400_000, 600_000, 4], text: "We are 12 pc up.", whole: false, unread: false },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "We raised $750,000 in SAFEs.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Hemos levantado 750 mil euros en SAFEs.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Captamos R$ 750 mil em SAFEs.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Abbiamo raccolto 750 mila euro con i SAFE.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Wir haben 750 Tausend Euro über SAFEs eingesammelt.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Nous avons levé 750 mille euros en BSA AIR.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "We haalden 750 duizend euro op met SAFEs.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Vi tog in 750 tusen euro i SAFE.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Vi hentet 750 tusen euro i SAFE.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Vi rejste 750 tusind euro i SAFE.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Keräsimme 750 tuhatta euroa SAFE-sopimuksilla.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Zebraliśmy 750 tys. euro w SAFE.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "SAFE로 75만 유로를 모았습니다.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "기업가치는 1억 2,400만 원입니다.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Post money var 12 millioner euro.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Post money oli 12 miljoonaa euroa.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Wycena post money to 12 milionów euro.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Post money var 12 Mkr.", whole: true, unread: true },
  { from: "r6 langs", cap: [12_000_000, 124_000_000, 1_000_000, 420_000, 750_000, 2], text: "Restam 420 mil opções no pool.", whole: true, unread: true },
  { from: "r6 ko", cap: [120_000_000], text: "기업가치는 1억 2천만 원입니다.", whole: true, unread: true },
  { from: "r6 ko", cap: [120_000_000], text: "기업가치 1억2천만원", whole: true, unread: true },
  { from: "r6 ko", cap: [120_000_000], text: "評価額は1億2千万円", whole: true, unread: true },
  { from: "r6 ko", cap: [750_000_000], text: "750 mil", whole: true, unread: true },
  { from: "r6 ko", cap: [750_000], text: "750 mil", whole: true, unread: true },
  // Known limit, as in D1: numbers in kanji aren't read, and have no digits to hold unread.
  { from: "r6 kanji", cap: [124_000_000], text: "評価額は一億二千四百万円です。", whole: false, unread: false },
  { from: "r6 kanji", cap: [19_850_000], text: "評価額は千九百八十五万ドル", whole: false, unread: false },
  { from: "r6 kanji header", cap: [19_850_000], text: "Post money (USD thousands): 19,850", whole: true, unread: true },
  { from: "r6 kanji name", cap: [19_850_000], text: "Seed round at 19,850,000", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "Our post money was $19,850,000.", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "Post money: 19,850,‎000 USD", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "التقييم ١٩٬٨٥٠‏٬٠٠٠", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "19,850؜,000", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "19,850,﻿000", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "19,⁦850⁩,000", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "19,850,​​000", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "۱۹،۸۵۰،۰۰۰", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "Temos 420 mil opções livres no pool.", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "Quedan 420 mil opciones en el pool.", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "Im Pool sind noch 420 Tausend Optionen frei.", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "Il reste 420 mille options dans le pool.", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "Restano 420 mila opzioni.", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "В пуле 420 тыс. опционов", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "期權池剩餘42萬股", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "옵션 풀에 42만 주가 남아 있습니다", whole: true, unread: true },
  { from: "r6 forms6", cap: [124_000_000], text: "기업가치 1억 2,400만 달러", whole: true, unread: true },
  { from: "r6 forms6", cap: [120_000_000], text: "Post money of Rs 12 Crs.", whole: true, unread: true },
  { from: "r6 forms6", cap: [120_000_000], text: "Post money of ₹12 Crs.", whole: true, unread: true },
  { from: "r6 forms6", cap: [1_500_000], text: "We raised 15 lakhs.", whole: true, unread: true },
  { from: "r6 forms6", cap: [1_500_000], text: "We raised between 1.5 and 2 million.", whole: true, unread: true },
  { from: "r6 forms6", cap: [1_500_000], text: "Wir haben 1,5 bis 2 Millionen eingesammelt.", whole: true, unread: true },
  { from: "r6 forms6", cap: [1_500_000], text: "1.5〜2M raised", whole: true, unread: true },
  { from: "r6 forms6", cap: [0.0125], text: "Der Preis je Aktie lag bei 0,0125 €.", whole: true, unread: true },
  { from: "r6 forms6", cap: [1.2345], text: "Preis je Aktie: 1,2345 EUR", whole: true, unread: true },
  { from: "r6 forms6", cap: [1.235], text: "Preis je Aktie: 1,235 EUR", whole: true, unread: true },
  { from: "r6 forms6", cap: [0.0125], text: "Price per share was $0.0125.", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "nineteen million 850 thousand dollars post money", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "420 grand left in the pool", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "420k options left", whole: true, unread: true },
  // Known limit, as in D1: a line break inside a figure splits it.
  { from: "r6 forms6", cap: [19_850_000], text: "Post money $19,850\n,000", whole: false, unread: true },
  { from: "r6 forms6", cap: [2023], text: "2023 options are still free in the pool", whole: true, unread: true },
  { from: "r6 forms6", cap: [2023], text: "We have granted all but 2023 options by now", whole: true, unread: true },
  { from: "r6 forms6", cap: [2023], text: "Options left from 2023 grants: none", whole: true, unread: true },
  { from: "r6 forms6", cap: [19_850_000], text: "Post money 19, 850, 000", whole: true, unread: true },
  // " x" after a grouped number of seven or more digits at the end of a cell is no multiple, and "pc" after four digits is pieces (D1 round 11); "12 x" and "12 pc" still hold nothing.
  { from: "r6 forms6", cap: [19_850_000], text: "Post money | 19,850,000 x", whole: true, unread: true },
  { from: "r6 forms6", cap: [7450], text: "Common: 7,450 pc", whole: true, unread: true },
  { from: "r6 forms6", cap: [124_000_000], text: "पोस्ट मनी ₹१२.४ करोड़", whole: true, unread: true },
  { from: "r6 forms6", cap: [120_000_000], text: "पोस्ट मनी ₹१२ करोड़", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "التقييم ١٢ مليون دولار", whole: true, unread: true },
  { from: "r6 forms6", cap: [120_000_000], text: "評価額は12千万円", whole: true, unread: true },
  { from: "r6 forms6", cap: [420_000], text: "420 K. options", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "12 Mio. EUR", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000_000], text: "12 Mrd. EUR", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000_000], text: "12 milliards d'euros", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000_000], text: "12 miliardi", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "Valuasi 12 juta USD", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "Định giá 12 triệu USD", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "Değerleme 12 milyon dolar", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "12 miljoen euro", whole: true, unread: true },
  { from: "r6 forms6", cap: [12_000_000], text: "12 millions d'euros", whole: true, unread: true },
];

/** Round 5 correctness probes: each form against the probe's cap numbers, whole and unread. */
const PROBE: Array<[string, boolean, boolean, string?]> = [
  ["12,400,000 CHF", true, true], ["CHF 12.4M", true, true], ["12.4 million francs", true, true], ["$12,400,000", true, true], ["19,850,000", true, true],
  ["12.4M", true, true], ["12.4m", true, true], ["12.4 Mio.", true, true], ["12.4-million", true, true], ["12.4 mn", true, true], ["12.4mm", true, true],
  ["12.4 bn", true, true], ["$0.0124bn", true, true], ["0.0124 billion", true, true],
  ["12 400 000", true, true], ["12'400'000", true, true], ["12.400.000", true, true], ["12,400,000.00", true, true], ["1,24,00,000", true, true], ["1.24 crore", true, true], ["124 lakh", true, true],
  ["12,4 Mio. EUR", true, true], ["12,4M", true, true], ["€12,4M", true, true],
  ["$19.85M", true, true], ["$19.9M", true, true], ["$20M", true, true], ["19.85 million", true, true],
  ["nineteen point eight five million", true, true], ["twelve point four million", true, true], ["twelve point four million francs", true, true], ["twelve point four million CHF", true, true],
  // Known limit, as in D1: a line break inside a figure splits it.
  ["$12,400,\n000", false, true], ["12,400,\n000", false, true], ["$12.4\nmillion", true, true], ["12.4\nM", true, true],
  ["1.5e6", true, true], ["1.5E6", true, true], ["$1.5e6", true, true],
  ["between $1.4M and $1.6M", false, true], ["$1.4M-$1.5M", true, true], ["1.4-1.5M", true, true], ["1.5-2M", true, true], ["$1.5–2M", true, true],
  ["7,450 shares", true, true], ["950 shares", true, true], ["7450", true, true], ["7.45k", true, true], ["7.45 thousand", true, true],
  ["2023", false, true], ["in 2023 we", false, false], ["20%", false, false], ["3x", false, false], ["12-percent", false, false], ["12 pc", false, false], ["12 percent", false, false],
  ["12x", false, false], ["12 x", false, false], ["12 times", false, false], ["12th", false, false],
  ["12 employees", true, true], ["12-person team", true, true], ["12pc", false, false], ["12 PC", false, false], ["12 pcs", true, true], ["12 pieces", true, true],
  ["4 clinics", false, false], ["2 SAFEs", false, false], ["1,500,000", true, true], ["1.5 million", true, true], ["one and a half million", true, true], ["1.5M users", true, true],
  ["$1.5 million", true, true], ["USD 1.5M", true, true], ["1.50M", true, true], ["1.500M", true, true],
  ["1950", false, true], ["in 1950", false, false], ["950", true, true], ["9.5 hundred", true, true],
  ["12.4m²", true, true], ["12.4 mi", true, true], ["12.4km", true, true], ["12.4 kg", true, true], ["12.4 mins", true, true], ["12.4ms", true, true], ["12.4 MB", true, true],
];
const PROBE2: Array<[string, boolean, boolean, string?]> = [
  ["₹1.24 Cr", true, true], ["Rs 1.24 Cr", true, true], ["1.24 Cr.", true, true], ["1.24cr", true, true], ["₹124 L", true, true], ["124L", true, true],
  ["124 lac", true, true], ["124 lacs", true, true], ["124 lacs INR", true, true], ["1.24 crore", true, true],
  ["$1.5 mil", true, true], ["1.5mil", true, true], ["1.5 mill", true, true], ["$1.5 Mil.", true, true], ["1.5 mln", true, true], ["1.5 Mn", true, true], ["$1.5MM", true, true],
  ["¥150M", true, true], ["150 million yen", true, true], ["JPY 150m", true, true], ["1.5 oku", false, true], ["1.5億", true, true], ["¥1.5億", true, true],
  ["12 400 000", true, true], ["CHF 12 400 000", true, true], ["12_400_000", false, true], ["12 400 000", true, true],
  ["1950 shares", true, true], ["1950", true, true], ["2000 shares", true, true], ["$2000", true, true], ["2000 CHF", true, true], ["2000 francs", true, true], ["1,950 shares", true, true],
  ["12.4 M€", true, true], ["12,4 M€", true, true], ["12,4 Mio €", true, true], ["€12,4 Mio.", true, true],
  ["1.5 to 2 million", true, true], ["1.5 or 2 million", true, true], ["$1.5M to $2M", true, true], ["1.5M–2M", true, true],
  ["1.5 millió", false, true], ["1,5 milhão", true, true], ["1,5 millones", true, true], ["1,5 milioni", true, true], ["1,5 Millionen", true, true],
  // Known limit, as in D1: Hungarian isn't a brand language, so "millió" is no scale and 1.5 is held only as a figure that could be.
  ["12.4m.", true, true], ["12.4M+", true, true], ["~12.4M", true, true], ["12.4M-ish", true, true],
];
// D1 round 11 and 11b rows that touch the hold, read through the shared reader as it now reads them.
ROWS.push(
  ...([
    ["Im Pool sind 410.000 Optionen frei.", [410_000], true, true],
    ["Fully diluted: 10.24 mln shares", [10_240_000], true, true],
    ["10,24 mln akcji", [10_240_000], true, true],
    ["Valued at 19,85 MSEK", [19_850_000], true, true],
    ["Bewertung (Mio. USD): 19,85", [19_850_000], true, true],
    ["We raised 12 grand.", [12_000], true, true],
    // Lenient on purpose: "grand" before a word is no scale to the reader, but the hold asks again as money, where it is.
    ["We opened 12 grand openings.", [12_000], true, true],
    ["Pool reserved 1, 500, 000", [1_500_000], true, true],
    ["Unit 12, 410 Old Street", [12_410], false, true],
    ["Fully diluted | 10,240,000 x", [10_240_000], true, true],
    ["Grew 10,240,000 x faster", [10_240_000], false, false],
    // A phone number is never one of the cap table's figures, but while the cap table can't be read any run of two digits holds
    // unless the reader's own percentage, multiple or ordinal words sit beside it (round 7 security plusrun).
    ["Call +1 415 555 0100", [4_155_550_100, 415, 555], false, true],
    ["Exercise price: $2 a share", [2], true, true],
    ["Strike price: 2 per share", [2], false, false],
    ["Chapter 10 \u2014 15 million users", [10_000_000], false, true],
  ] as Array<[string, number[], boolean, boolean]>).map(([text, cap, whole, unread]): Row => ({ from: "D1 round 11", cap, text, whole, unread })),
);
// Round 7 security plusrun, plus7 and plus7b: a plus sign before a space-grouped figure, the thousands mark in Swedish, French,
// Norwegian, Danish, Finnish and Polish. Since D1's round 12 the reader reads thousands groups after a plus sign itself, and the
// hold takes its reading; a run it still takes for a phone number the hold weighs all the same, read and unread. Only the
// reader's own percentage, multiple or ordinal words beside a run let it go.
ROWS.push(
  ...([
    ["Optionspoolen ökade med +420 000 optioner.", [420_000], true, true],
    ["Le pool a augmenté de +420 000 options.", [420_000], true, true],
    ["Puljen økte med +420 000 opsjoner.", [420_000], true, true],
    ["Pula opcji wzrosła o +420 000.", [420_000], true, true],
    ["+750 000 € levés en BSA AIR.", [750_000], true, true],
    ["Vi tog in +750 000 kr i SAFE.", [750_000], true, true],
    ["Post money: +19 850 000 USD", [19_850_000], true, true],
    ["Pool + 420 000 optioner", [420_000], true, true],
    ["Pool (+420 000)", [420_000], true, true],
    ["Pool +420 000 st", [420_000], true, true],
    ["+€750 000 raised", [750_000], true, true],
    ["+12 500 nya aktier", [12_500], true, true],
    ["Neue Aktien +12 500", [12_500], true, true],
    ["Tel. 420 000", [420_000], true, true],
    ["We grew +12 x last year.", [12], false, false],
    ["We came +12th.", [12], false, false],
  ] as Array<[string, number[], boolean, boolean]>).map(([text, cap, whole, unread]): Row => ({ from: "r7 plusrun", cap, text, whole, unread })),
);
ROWS.push(...PROBE.map(([text, whole, unread, fix]): Row => ({ from: "r5 probe", cap: "r5probe", text, whole, unread, ...(fix ? { fix } : {}) })));
ROWS.push(...PROBE2.map(([text, whole, unread, fix]): Row => ({ from: "r5 probe2", cap: "r5probe2", text, whole, unread, ...(fix ? { fix } : {}) })));

/**
 * What counts as copied from the list: the shown figures, and the copies each words hold (an empty
 * list when nothing does). Round 4 correctness bounds and round 5 correctness shown and survivors.
 */
const SHOWN = ["10,000,000", "4", "1,000,000", "420,000", "$1,500,000", "$2,600,000", "$19,850,000", "12", "2", "$750,000", "950", "CHF 1,500,000", "C$1,500,000", "₹15,00,000"];
const COPIES: Array<[string, string[], string?]> = [
  // A scale, a currency or a multiple next to it makes it another figure.
  ["Rs 2 Cr", []], ["We raised 2 Cr last year.", []], ["2 mil in ARR", []], ["2 lacs", []], ["2 L", []], ["2 bil", []], ["2 bln", []], ["2 Mrd", []],
  ["12x return", []], ["12 times revenue", []], ["4 times", []], ["2 x", []],
  ["2 francs", []], ["2 rupees", []], ["2 yen", []],
  ["₹15,00,000 crore", []], ["CHF 1,500,000 million", []], ["$1,500,000\nmillion", []], ["2\nmillion", []], ["2 million", []], ["2 million", []], ["2–million", []],
  ["2½", []], ["2¹", []], ["2²", []], ["4/5", []], ["0.2", []], ["2.0", []], ["2,5", []], ["2'5", []],
  ["$2", []], ["€2", []], ["2€", []], ["2 €", []], ["2$", []], ["2 $", []], ["USD 2", []], ["usd 2", []], ["Usd 2", []], ["Fr. 2", []], ["SFr 2", []], ["kr 2", []], ["2 kr", []], ["R2", []],
  ["$1,500,000 CAD", []], ["CA$1,500,000", []], ["NZ$1,500,000", []], ["INR 15,00,000", []],
  // Words that aren't a currency, and copies as printed, still count. "R" is the rand only with a scale, a group mark or two decimals (D1 round 11), so "R 2" is the 2 printed.
  ["R 2", ["2"]],
  ["4 NEW classes", ["4"]], ["4 SAFEs", ["4"]], ["2 CEO", ["2"]], ["12 VCs", ["12"]],
  ["C$1,500,000", ["C$1,500,000"]], ["₹15,00,000", ["₹15,00,000"]], ["CHF 1,500,000", ["CHF 1,500,000"]],
  // Round 4 correctness bounds.
  ["We made $1,000,000 in revenue last year.", []], ["Our market is worth €10,000,000 a year.", []], ["We hit $2M ARR.", []], ["We hit 2k paying users.", []], ["We grew 4x last year.", []],
  // Round 5 correctness survivors (C13): a sign and a space, a sign after, a longer number.
  ["Our market is € 10,000,000 a year.", []], ["Our market is 10,000,000€ a year.", []], ["We have 1,420,000 users.", []],
];

/** Round 6 correctness copy: the copies counted against a list that shows these figures and has read two share classes' counts. */
const SHOWN6 = ["10,000,000", "4", "1,000,000", "420,000", "$1,500,000", "12", "2", "950", "CHF 1,500,000"];
const COUNTS6 = [7_450, 2_550];
const COPIES6: Array<[string, string[], string?]> = [
  ["12× return", []],
  ["a 12× multiple", []],
  ["4× growth", []],
  ["2 hundred", []],
  ["2 grand", []],
  ["12 hundred", []],
  ["2 dozen", []],
  ["4 Prozent", []],
  ["12 Prozent", []],
  ["12 por ciento", []],
  ["12 pour cent", []],
  ["12-fach", []],
  ["12倍", []],
  ["10,000,000 dólares", []],
  ["10,000,000 Franken", []],
  ["10,000,000 libras", []],
  ["10,000,000 euro", []],
  ["10,000,000 Euro", []],
  ["10,000,000 rubles", []],
  ["10,000,000 рублей", []],
  ["10,000,000 ريال", []],
  ["10,000,000 درهم", []],
  ["10,000,000 元", []],
  ["Euro 10,000,000", []],
  ["Rupees 10,000,000", []],
  ["-$1,500,000", []],
  ["−$1,500,000", []],
  ["-420,000", []],
  ["$1,500,000 MM", []],
  ["$1,500,000 mm", []],
  ["$1,500,000mm", []],
  ["17,450 shares", []],
  ["7,4500", []],
  ["4/4 rounds", []],
  ["4th", []],
  ["4 th", []],
  ["12 million", []],
  ["12 Mio", []],
  ["12 lakh", []],
  ["12 crore", []],
  ["12 bn", []],
  ["12 B", []],
  ["12 M", []],
  ["12 m", []],
  ["12 K", []],
  ["12 k users", []],
  ["12 km", []],
  ["CHF 1,500,000.-", ["CHF 1,500,000"]],
  ["CHF 1,500,000.–", ["CHF 1,500,000"]],
  ["$1,500,000.", ["$1,500,000"]],
  ["7 450 shares", ["7 450"]],
  ["7 450 shares", ["7 450"]],
  ["7.450 Aktien", ["7.450"]],
  ["7'450 shares", ["7'450"]],
  ["７,４５０ shares", ["７,４５０"]],
  ["7450 shares", ["7450"]],
  ["7,450 shares", ["7,450"]],
  ["rounds: 4.", ["4"]],
  ["4 rounds and 2 SAFEs", ["4", "2"]],
  // Round 7 correctness test gap (m_copy_inner_off): the part of a number in two parts is never a copy on its own, though it
  // is printed whole ("1 million 420,000" is 1,420,000 to the reader); the same figure on its own is.
  ["Pool: 1 million 420,000 options", []],
  ["Pool: two million 420,000 options", []],
  ["Pool: 1 million and 420,000 options", ["420,000"]],
  // Round 7 correctness nit: one end of a range is no copy of a count ("4-5 rounds"); a spaced hyphen is no range, as the reader reads it.
  ["4-5 rounds", []],
  ["4\u20135 rounds", []],
  ["4 - 5 rounds", ["4"]],
];

const offers = new Map<string, CapOffer>();
beforeAll(async () => {
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) vi.stubEnv(k, "true");
  for (const [name, make] of Object.entries(FIXTURES)) offers.set(name, await make());
});
afterAll(() => vi.unstubAllEnvs());

// The check an application's page and Vizzy's save make (capCheckOf).
const flaggedIn = (text: string, o: CapOffer) => answerWarnings(text, "Tell us about your company.", undefined, [], capCheckOf(o)).some((w) => w.code === "figures");

describe("every input a reviewer proved", () => {
  for (const row of ROWS) {
    const name = `${row.from}: ${JSON.stringify(row.text)}${row.fix ? ` (until ${row.fix})` : ""}`;
    (row.fix ? it.fails : it)(name, () => {
      const offer = typeof row.cap === "string" ? offers.get(row.cap)! : hand([...row.cap]);
      const whole = capHoldOf(offer).decide(row.text);
      const unread = capHoldOf(UNREAD).decide(row.text);
      if (row.whole !== undefined) expect(whole, "whole").toBe(row.whole);
      if (row.unread !== undefined) expect(unread, "unread").toBe(row.unread);
      if (row.flagged !== undefined) expect(flaggedIn(row.text, offer), "flagged").toBe(row.flagged);
      // A read that fails never holds less than one that answers.
      if (whole) expect(unread, "unread holds whatever a whole read holds").toBe(true);
    });
  }

  for (const [text, copies, fix] of COPIES) {
    (fix ? it.fails : it)(`copy: ${JSON.stringify(text)}${fix ? ` (until ${fix})` : ""}`, () => {
      expect(capShownSpansIn(text, SHOWN).map((s) => text.slice(s.at, s.end))).toEqual(copies);
    });
  }

  const shown6 = capCheckOf({ state: "read", connector: "Ledgerly", figures: [], values: [], shown: SHOWN6, holds: [], counts: COUNTS6, whole: true })!.shown;
  for (const [text, copies, fix] of COPIES6) {
    (fix ? it.fails : it)(`r6 copy: ${JSON.stringify(text)}${fix ? ` (until ${fix})` : ""}`, () => {
      expect(capShownSpansIn(text, shown6).map((s) => text.slice(s.at, s.end))).toEqual(copies);
    });
  }

  // Round 3 correctness currency and round 5 correctness copies: every printed figure, copied whole, is never flagged.
  for (const more of ["true", "false"]) {
    it(`a figure printed in any currency and copied whole is never flagged (more currencies ${more})`, () => {
      vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", more);
      for (const cur of ["USD", "GBP", "EUR", "CAD", "AUD", "NZD", "INR", "SGD", "CHF", "JPY", "SEK", "BRL", "ALL", null]) {
        for (const n of [1_500_000, 12_400_000, 950, 0, 12.5]) {
          const shown = capMoney(n, cur);
          const check = { values: [], shown: [shown], unchecked: null };
          for (const text of [`We raised ${shown} in our seed.`, `We raised ${shown}.`, `(${shown})`, `${shown}, from our seed.`, `Raised: ${shown}\nNext question.`]) {
            expect(answerWarnings(text, "How much?", undefined, [], check).filter((w) => w.code === "figures"), `${cur} ${text}`).toEqual([]);
          }
        }
      }
    });
  }

  // Round 3 correctness currency hold: the list's figures in each currency, copied, are held and never flagged.
  for (const cur of ["USD", "INR", "CHF", "JPY"]) {
    it(`r3 currencyhold: figures copied from a list in ${cur}`, async () => {
      const offer = await offerOf({ rounds: [round("2023-05-01", cur, 1_500_000)], round_values: [post("2023-05-01", cur, 8_000_000)] });
      const text = `We raised ${capMoney(1_500_000, cur)} and our post money was ${capMoney(8_000_000, cur)}.`;
      expect(capHoldOf(offer).decide(text)).toBe(true);
      expect(flaggedIn(text, offer)).toBe(false);
    });
  }
});

// Round 6 security perf and correctness timing: the longest answer a save takes, in every shape the reviewers
// timed, is read in well under a second by each reading (the bound is generous for a loaded machine).
// Round 7 measures: each read in part says why on the application's page, and the save's notice comes with it.
describe("a read in part says why", () => {
  for (const [cap, line] of [
    ["r6cut", CAP_TABLE_COPY.cut("Ledgerly")],
    ["r6noshape", CAP_TABLE_COPY.shape("Ledgerly")],
    ["r7postmoney", CAP_TABLE_COPY.shape("Ledgerly")],
    ["r7cash", CAP_TABLE_COPY.shape("Ledgerly")],
    ["r4livecash", CAP_TABLE_COPY.unpriced("Ledgerly")],
  ] as const) {
    it(cap, () => {
      const offer = offers.get(cap)!;
      expect(offer.state === "read" && offer.line).toBe(line);
      // Round 8 M5: each lasts until someone acts on it, so the notice points to the line, never "just now".
      expect(capSaveNotice(offer)).toBe(CAP_TABLE_COPY.saveLastingNotice("Ledgerly"));
      expect(capLastingLine(offer)).toBe(line);
    });
  }
});

describe("long answers stay quick", () => {
  const most = 5_500;
  const fill = (unit: string) => unit.repeat(Math.ceil(most / unit.length)).slice(0, most);
  const shapes: Record<string, string> = {
    years: fill("in 2023 "),
    bareYears: fill("2023 "),
    spaces: ("in" + " ".repeat(most - 6) + "2023"),
    digits: fill("1 "),
    fours: fill("4 "),
    words: fill("one "),
    groups: fill("1,"),
    counts: fill("7,450 "),
    shown: fill("$1,500,000 "),
    mixed: fill("12.4 million 850 thousand "),
  };
  const numbers = [19_850_000, 124_000_000, 12_400_000, 1_500_000, 7_450, 2023, 950, 420_000, 4, 2];
  const shownList = ["4", "7,450", "7450", "$1,500,000", "2"];
  for (const [shape, text] of Object.entries(shapes)) {
    it(`${shape}: ${text.length} characters`, () => {
      for (const [reading, run] of [
        ["holds", () => capHoldsIn(text, numbers)],
        ["could hold", () => couldHoldCapFigure(text)],
        ["copies", () => capShownSpansIn(text, shownList)],
        ["warnings", () => answerWarnings(text, "Q?", undefined, [], { values: [], shown: shownList, unchecked: null })],
      ] as Array<[string, () => unknown]>) {
        const at = performance.now();
        run();
        expect(performance.now() - at, reading).toBeLessThan(1_000);
      }
    });
  }
});
