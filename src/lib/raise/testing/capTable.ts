import type { UseResult } from "@/lib/connectors/byUse";
import type { CapMatchDeps } from "@/lib/raise/capTableMatch";

/** A made up company's cap table as readByUse gives it: $19,850,000 post money and 10,000,000 fully diluted shares. */
export const CAP_READ: UseResult = {
  reads: [
    { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream: "round_values", from: "live", period: null, rows: [{ keys: { currency: "USD" }, m: { capPostMoney: 19_850_000 } }], more: false, notes: [], meanings: {} },
    { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream: "cap_totals", from: "live", period: null, rows: [{ keys: {}, m: { capFullyDiluted: 10_000_000 } }], more: false, notes: [], meanings: {} },
  ],
  failed: [],
};

/** The match's deps for a test, reading CAP_READ: a new read each call, so no test shares another's. */
export const capTable = (): CapMatchDeps => ({ read: async () => CAP_READ });

export const POST_MONEY_WORDS = "That's your post money valuation from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.";
