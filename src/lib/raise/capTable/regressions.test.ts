import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant";
import type { UseRead } from "@/lib/connectors/byUse";
import { humanActor } from "@/lib/connectors/grants";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { answerWarnings } from "@/lib/raise/applications/checks";
import { capCheckOf, capHoldOf, capOfferOf, type CapOffer } from "./applications";
import { capShownSpansIn, type CapValue } from "./match";
import { readCapTable } from "./read";
import { capMoney } from "./words";

// Every input a reviewer of the cap table in application drafts proved, in either direction, in one
// table, so a change to the matches can't quietly undo an earlier round's fix. Each row names the
// round and proof it came from. Columns: `whole` is the hold on a whole read, `unread` the hold when
// the cap table couldn't be read (a read that fails never holds less than one that answers, checked
// on every row), `flagged` the made up figure flag with the cap table's figures, and `copy` the
// figures counted as copied from the list. Every company, figure and tool name is made up.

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
/** The offer an application gets from a whole read of these lists, through the real read. */
async function offerOf(streams: Streams): Promise<CapOffer> {
  const reads = Object.entries(streams).map(([stream, rows]): UseRead => ({
    connectionId: CONN, connectorId: "ledgerly", connector: "Ledgerly", stream, from: "live", period: null, rows: rows!, more: false, notes: [],
    meanings: Object.fromEntries(STREAMS[stream as keyof typeof STREAMS].map((k) => [k, MEANINGS[k]])),
  }));
  const lists = new Map<string, readonly string[]>(Object.keys(streams).map((s) => [s, STREAMS[s as keyof typeof STREAMS]]));
  const ctx: TenantContext = { tenantId: `ten_table_${++brands}`, region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
  const t = await readCapTable(ctx, humanActor(ctx), {
    now: () => NOW,
    read: (async () => ({ reads, failed: [] })) as never,
    limited: async () => false,
    connections: async () => [{ id: CONN, name: "Ledgerly", gives: true, picked: true, noun: "company", lists }],
  });
  const offer = capOfferOf(t);
  if (offer?.state !== "read" || !offer.whole) throw new Error(`not a whole read: ${JSON.stringify(t)}`);
  return offer;
}

const value = (meaning: MeaningKey, v: number, currency: string | null = null): CapValue => ({ meaning, connector: "Ledgerly", connectionId: CONN, money: MEANINGS[meaning].unit === "money", currency, value: v });
/** An offer as the reviewers built one by hand: what the hold matches, what the flag matches, and the list's printed figures. */
const hand = (holds: number[], values: CapValue[] = [], shown: string[] = []): CapOffer => ({ state: "read", connector: "Ledgerly", figures: [], values, shown, holds, whole: true });
const UNREAD: CapOffer = { state: "unread", connector: "Ledgerly", line: "Ledgerly couldn't be read just now.", again: true };

const round = (day: string, currency: string, cash: number, kind = "share_class") => ({ keys: { day, kind, currency }, m: { capCashRaised: cash } });
const post = (day: string, currency: string, money: number) => ({ keys: { day, kind: "share_class", currency }, m: { capPostMoney: money } });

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
};

/**
 * One row: the words, the cap table they were saved against, and what the proof showed or the fix
 * makes true. `fix` names the round 5 item that makes a row true, run as failing until it lands.
 */
interface Row {
  from: string;
  cap: keyof typeof FIXTURES;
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
  // One significant digit is never held, on any read: "8 million", and a year in a date.
  ...unheld("r4 forms", "r4forms", ["We were valued at 8 million post money.", "We were valued at 8M post money in May 2023."], false),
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
  { from: "r5 F5", cap: "r5twomillion", text: "We raised $2M in our seed.", flagged: true, whole: false, unread: false },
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
  ...held("r5 forms", "r5usd", ["We were valued at $19.85 mil post money.", "Post money of $19 million 850 thousand.", "Post money valuation (USD millions): 19.85", "Post money of nineteen million, eight hundred and fifty thousand dollars."]),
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
  ["$12,400,\n000", true, true], ["12,400,\n000", true, true], ["$12.4\nmillion", true, true], ["12.4\nM", true, true],
  ["1.5e6", true, true], ["1.5E6", true, true], ["$1.5e6", true, true],
  ["between $1.4M and $1.6M", false, true], ["$1.4M-$1.5M", true, true], ["1.4-1.5M", true, true], ["1.5-2M", true, true], ["$1.5–2M", true, true],
  ["7,450 shares", true, true], ["950 shares", true, true], ["7450", true, true], ["7.45k", true, true], ["7.45 thousand", true, true],
  ["2023", false, true], ["in 2023 we", false, false], ["20%", false, false], ["3x", false, false], ["12-percent", false, false], ["12 pc", false, false], ["12 percent", false, false],
  ["12x", false, false], ["12 x", false, false], ["12 times", false, false], ["12th", false, false],
  ["12 employees", true, true], ["12-person team", true, true], ["12pc", false, false], ["12 PC", false, false], ["12 pcs", true, true], ["12 pieces", true, true],
  ["4 clinics", false, false], ["2 SAFEs", false, false], ["1,500,000", true, true], ["1.5 million", true, true], ["one and a half million", true, true], ["1.5M users", true, true],
  ["$1.5 million", true, true], ["USD 1.5M", true, true], ["1.50M", true, true], ["1.500M", true, true],
  ["1950", false, true], ["in 1950", false, false], ["950", true, true], ["9.5 hundred", false, true],
  ["12.4m²", true, true], ["12.4 mi", true, true], ["12.4km", true, true], ["12.4 kg", true, true], ["12.4 mins", true, true], ["12.4ms", true, true], ["12.4 MB", true, true],
];
const PROBE2: Array<[string, boolean, boolean, string?]> = [
  ["₹1.24 Cr", true, true], ["Rs 1.24 Cr", true, true], ["1.24 Cr.", true, true], ["1.24cr", true, true], ["₹124 L", true, true], ["124L", true, true],
  ["124 lac", true, true], ["124 lacs", true, true], ["124 lacs INR", true, true], ["1.24 crore", true, true],
  ["$1.5 mil", true, true], ["1.5mil", true, true], ["1.5 mill", true, true], ["$1.5 Mil.", true, true], ["1.5 mln", true, true], ["1.5 Mn", true, true], ["$1.5MM", true, true],
  ["¥150M", true, true], ["150 million yen", true, true], ["JPY 150m", true, true], ["1.5 oku", false, true], ["1.5億", true, true], ["¥1.5億", true, true],
  ["12 400 000", true, true], ["CHF 12 400 000", true, true], ["12_400_000", false, true],
  ["1950 shares", true, true], ["1950", true, true], ["2000 shares", true, true], ["$2000", true, true], ["2000 CHF", true, true], ["2000 francs", true, true], ["1,950 shares", true, true],
  ["12.4 M€", true, true], ["12,4 M€", true, true], ["12,4 Mio €", true, true], ["€12,4 Mio.", true, true],
  ["1.5 to 2 million", true, true], ["1.5 or 2 million", true, true], ["$1.5M to $2M", true, true], ["1.5M–2M", true, true],
  ["1.5 millió", true, true], ["1,5 milhão", true, true], ["1,5 millones", true, true], ["1,5 milioni", true, true], ["1,5 Millionen", true, true],
  ["12.4m.", true, true], ["12.4M+", true, true], ["~12.4M", true, true], ["12.4M-ish", true, true],
];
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
  ["₹15,00,000 crore", []], ["CHF 1,500,000 million", []], ["$1,500,000\nmillion", []], ["2\nmillion", []], ["2 million", []], ["2–million", []],
  ["2½", []], ["2¹", []], ["2²", []], ["4/5", []], ["0.2", []], ["2.0", []], ["2,5", []], ["2'5", []],
  ["$2", []], ["€2", []], ["2€", []], ["2 €", []], ["2$", []], ["2 $", []], ["USD 2", []], ["usd 2", []], ["Usd 2", []], ["Fr. 2", []], ["SFr 2", []], ["kr 2", []], ["2 kr", []], ["R 2", []], ["R2", []],
  ["$1,500,000 CAD", []], ["CA$1,500,000", []], ["NZ$1,500,000", []], ["INR 15,00,000", []],
  // Words that aren't a currency, and copies as printed, still count.
  ["4 NEW classes", ["4"]], ["2 CEO", ["2"]], ["12 VCs", ["12"]],
  ["C$1,500,000", ["C$1,500,000"]], ["₹15,00,000", ["₹15,00,000"]], ["CHF 1,500,000", ["CHF 1,500,000"]],
  // Round 4 correctness bounds.
  ["We made $1,000,000 in revenue last year.", []], ["Our market is worth €10,000,000 a year.", []], ["We hit $2M ARR.", []], ["We hit 2k paying users.", []], ["We grew 4x last year.", []],
  // Round 5 correctness survivors (C13): a sign and a space, a sign after, a longer number.
  ["Our market is € 10,000,000 a year.", []], ["Our market is 10,000,000€ a year.", []], ["We have 1,420,000 users.", []],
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
      const offer = offers.get(row.cap)!;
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
