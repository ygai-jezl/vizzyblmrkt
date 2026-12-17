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

/**
 * The match's deps for a test, reading CAP_READ: a new read each call, so no test shares another's
 * memory. Carta is offered, gives the cap table and members may read it, so each place is named; a
 * test of a member who can't passes its own access.
 */
export const capTable = (over: Partial<CapMatchDeps> = {}): CapMatchDeps => ({
  offered: () => true,
  read: async () => CAP_READ,
  access: async () => ({ connectors: ["Carta"], members: true }),
  ...over,
});

/** Access for a member who can't read the cap table Carta gives. */
export const CAP_ADMINS_ONLY: Pick<CapMatchDeps, "access"> = { access: async () => ({ connectors: ["Carta"], members: false }) };

/** The words for any matched figure: the same whichever it is, so nothing read is given away. */
export const CAP_MATCH_WORDS = "That number matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.";
