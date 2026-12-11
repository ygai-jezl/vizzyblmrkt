import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { applyToRecord, type ConsentEntry, type ConsentItem, type ConsentRecord, type ConsentStop } from "@/lib/ontology/consent";
import { consentCard, consentChangeWords, consentProof, marketingWithdrawn, personReach, personReachOf, proofSummary, type ConsentNames } from "./view";
import { CONSENT_WORDS, consentFootnote, howText, REACH_REASON, REACH_WORDS, reachLine, stopStandsText, WHY_LABEL, WHY_SENTENCE, whereText } from "./words";
import { readRecord } from "@/lib/ontology/consent";

/** The mockup's two people, made up: Priya on an idea and a product, and Tom at a bakery with no product. */

const NAMES: ConsentNames = {
  brand: "Acme",
  ideas: new Map([
    ["audits", "Agency audits"],
    ["bake", "Friday bake list"],
  ]),
  products: new Map([["pc_app", "Acme app"]]),
  unnamedIdea: "An idea",
};

function entry(over: Partial<ConsentEntry>): ConsentEntry {
  return {
    purpose: "marketing_email",
    scope: "idea:audits",
    state: "granted",
    basis: "consent",
    how: "confirmed_by_email",
    source: "confirm_link",
    at: "2026-09-03T10:00:00.000Z",
    firstAt: null,
    agreedAt: null,
    textVersion: null,
    eventId: "ev_1",
    refs: null,
    recordedBy: null,
    note: null,
    ...over,
  };
}
const unsubscribed: ConsentStop = { stop: "brand", how: "unsubscribed", source: "one_click", at: "2026-10-20T08:00:00.000Z", eventId: "ev_2", refs: null, recordedBy: null, note: null };

function recordOf(...items: ConsentItem[]): ConsentRecord {
  return items.reduce<ConsentRecord>((r, i) => applyToRecord(r, i).record, {});
}

const priya = recordOf(
  entry({}),
  unsubscribed,
  entry({ at: "2026-11-02T10:14:00.000Z", how: "confirmed_on_site", source: "site_confirm", eventId: "ev_3" }),
  entry({ purpose: "product_email", scope: "product:pc_app", how: "your_app", source: "your_app", at: "2026-11-12T09:00:00.000Z", eventId: "ev_4" }),
);

describe("the Consent card", () => {
  it("lists each place with how, when, the state and a proof, then all of the brand and transactional", () => {
    const card = consentCard({ record: priya, names: NAMES, launches: [{ campaignId: "audits", status: "verified_active" }], products: ["pc_app"] });
    expect(card.rows.map((r) => [r.purpose, r.place, r.state, r.proof])).toEqual([
      ["Marketing email", "Agency audits", "Agreed", true],
      ["Marketing email", "All of Acme", "Not yet", false],
      // The product's grant came after their unsubscribe from everything, so it stands.
      ["Product email", "Acme app", "Agreed", true],
      ["Transactional", "Everywhere", "Always", false],
    ]);
    expect(card.rows[0]).toMatchObject({ how: "Signed up on your site, then confirmed", at: "2026-11-02T10:14:00.000Z", firstAt: "2026-09-03T10:00:00.000Z", tone: "green" });
    expect(card.rows[1]).toMatchObject({ how: "Never asked", tone: "neutral" });
    expect(card.footnote).toBe(consentFootnote("Acme"));
    expect(card.stops).toEqual([{ text: "Unsubscribed from everything", detail: "one click in their inbox", at: "2026-10-20T08:00:00.000Z" }]);
  });

  it("lists an unsubscribe as it happened, keeps each place's own agreement, and shows someone waiting as Not confirmed", () => {
    const record = recordOf(entry({ scope: "idea:audits" }), unsubscribed);
    const card = consentCard({ record, names: NAMES, launches: [{ campaignId: "audits", status: "verified_active" }, { campaignId: "bake", status: "unverified" }], products: [] });
    expect(card.rows.find((r) => r.place === "Agency audits")).toMatchObject({ state: "Agreed", at: "2026-09-03T10:00:00.000Z" });
    expect(card.stops.map((st) => st.text)).toEqual(["Unsubscribed from everything"]);
    expect(card.rows.find((r) => r.place === "Friday bake list")).toMatchObject({ state: "Not confirmed", how: CONSENT_WORDS.notConfirmedHow, proof: false });
  });

  it("a bakery customer: no product row, the newsletter agreed, offers not yet", () => {
    const tom = recordOf(entry({ scope: "idea:bake", how: "confirmed_on_site", source: "site_confirm", textVersion: "3" }));
    const card = consentCard({ record: tom, names: { ...NAMES, brand: "Loaf Lane" }, launches: [{ campaignId: "bake", status: "verified_active" }], products: [] });
    expect(card.rows.map((r) => `${r.purpose}: ${r.place}: ${r.state}`)).toEqual([
      "Marketing email: Friday bake list: Agreed",
      "Marketing email: All of Loaf Lane: Not yet",
      "Transactional: Everywhere: Always",
    ]);
  });

  it("names a product that said nothing, what the product says no to, and a product's one-click as a stop", () => {
    const appNo = entry({ purpose: "product_email", scope: "product:pc_other", state: "withdrawn", basis: null, how: "unsubscribed_in_app", source: "your_app", eventId: "ev_no" });
    const record = recordOf(entry({}), appNo, { ...unsubscribed, stop: "topic:onboarding", how: "unsubscribed_topic", eventId: "ev_t" });
    const card = consentCard({ record, names: NAMES, launches: [], products: ["pc_app"] });
    expect(card.rows.find((r) => r.place === "Acme app")).toMatchObject({ how: CONSENT_WORDS.appSaidNothing, state: "Not yet", tone: "neutral" });
    expect(card.rows.find((r) => r.key === "product_email|product:pc_other")).toMatchObject({ state: "Your app says no", how: "Unsubscribed in your app", tone: "red" });
    expect(card.stops.map((st) => st.text)).toEqual(["Unsubscribed from onboarding emails"]);
  });
});

describe("the Consent card in F1: what was recorded, never a promise about sends", () => {
  it("shows each place's own last change, and the stops as history beneath, never a cross effect", () => {
    const withdraw: ConsentStop = { stop: "marketing", how: "withdrawn", source: "hand", at: "2026-11-21T10:00:00.000Z", eventId: "ev_w", refs: null, recordedBy: "u_admin", note: null };
    const record = recordOf(entry({}), entry({ scope: "brand", how: "in_person", source: "hand", at: "2026-11-20T10:00:00.000Z", eventId: "ev_b" }), unsubscribed, withdraw);
    const card = consentCard({ record, names: NAMES, launches: [{ campaignId: "audits", status: "verified_active" }], products: [] });
    // The idea's own agreement stands as recorded: sends to it follow today's checks, not the record.
    expect(card.rows.find((r) => r.place === "Agency audits")).toMatchObject({ state: "Agreed", tone: "green" });
    // The team's Withdraw is a change on all of the brand: that row says so.
    expect(card.rows.find((r) => r.place === "All of Acme")).toMatchObject({ state: "Withdrawn", tone: "red" });
    expect(card.stops.map((s) => s.text)).toEqual(["Withdrawn from all marketing email", "Unsubscribed from everything"]);
    expect(card).not.toHaveProperty("reach");
  });
});

describe("the Proof", () => {
  const history: ConsentItem[] = [
    entry({ at: "2026-11-02T10:14:00.000Z", how: "confirmed_on_site", source: "site_confirm", eventId: "ev_3" }),
    unsubscribed,
    entry({ eventId: "ev_1", textVersion: "1" }),
  ];

  it("says who, when, how, where and the history, newest first, with agreeing again", () => {
    const proof = consentProof({ key: "marketing_email|idea:audits", record: priya, history, names: NAMES, who: "priya@example.com", people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: false })!;
    expect(proof).toMatchObject({
      title: "Marketing email · Agency audits",
      state: "Agreed",
      since: "2026-11-02T10:14:00.000Z",
      who: "priya@example.com",
      how: "Signed up on your site, then confirmed",
      where: "A form on your site, then the Confirm page",
      words: null,
      withdraw: false,
    });
    expect(proof.history.map((h) => h.text)).toEqual([
      "Agreed again, confirmed on your site",
      "Unsubscribed from everything, one click in their inbox",
      "Agreed, confirmed by email (version 1)",
    ]);
  });

  it("keeps the place's own agreement with the unsubscribe in its history, and offers Withdraw only where B did", () => {
    const record = recordOf(entry({}), unsubscribed);
    const stopped = consentProof({ key: "marketing_email|idea:audits", record, history: [unsubscribed, entry({})], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: false })!;
    expect(stopped).toMatchObject({ state: "Agreed", since: "2026-09-03T10:00:00.000Z", how: "Joined, then confirmed by email", who: CONSENT_WORDS.noAddress, withdraw: false });
    expect(stopped.history.map((h) => h.text)).toEqual(["Unsubscribed from everything, one click in their inbox", "Agreed, confirmed by email"]);
    const hand = consentProof({ key: "marketing_email|brand", record, history: [], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: true, elsewhere: true })!;
    expect(hand).toMatchObject({ withdraw: true, elsewhere: true });
    const product = consentProof({ key: "product_email|product:pc_app", record: priya, history, names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: true, elsewhere: false })!;
    expect(product.withdraw).toBe(false);
    expect(consentProof({ key: "transactional|brand", record: priya, history, names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: false })).toBeNull();
  });

  it("names who on the team recorded it, with their note", () => {
    const hand = entry({ scope: "brand", how: "in_person", source: "hand", recordedBy: "u_admin", note: "At the stand", eventId: "ev_h" });
    const proof = consentProof({ key: "marketing_email|brand", record: recordOf(hand), history: [hand], names: NAMES, who: "sam@example.com", people: { u_admin: "Maya Patel" }, awaitingConfirm: false, handAgreed: false, elsewhere: false })!;
    expect(proof).toMatchObject({ how: "Recorded by your team: Told me in person", by: "Maya Patel", note: "At the stand", where: "Recorded on their page" });
  });
});

describe("each change on the timeline", () => {
  it("says what happened and how", () => {
    expect(consentChangeWords(entry({}), NAMES)).toEqual({ text: "Agreed to Agency audits emails", detail: "confirmed by email", tone: "green" });
    expect(consentChangeWords(unsubscribed, NAMES)).toEqual({ text: "Unsubscribed from everything", detail: "one click in their inbox", tone: "red" });
    expect(consentChangeWords({ ...unsubscribed, how: "reported_spam", source: "spam_report" }, NAMES).text).toBe("Marked an email as spam");
    expect(consentChangeWords({ ...unsubscribed, stop: "marketing", how: "withdrawn", source: "hand" }, NAMES)).toMatchObject({ text: "Withdrawn from all marketing email", detail: "recorded by your team" });
    expect(consentChangeWords({ ...unsubscribed, stop: "topic:onboarding" }, NAMES).text).toBe("Unsubscribed from onboarding emails");
    expect(consentChangeWords(entry({ scope: "brand", source: "before_f" }), NAMES)).toEqual({ text: "Agreed to all your marketing email", detail: "from before this record began", tone: "green" });
    expect(consentChangeWords(entry({ purpose: "product_email", scope: "product:pc_app", state: "withdrawn", how: "unsubscribed_in_app", source: "your_app" }), NAMES).text).toBe("No longer agreed to Acme app emails");
  });
});

describe("with the consent check on (F2): whether they can be emailed, from the record", () => {
  it("says yes, some, or why not, as every send asks it", () => {
    // Priya confirmed her idea again after unsubscribing from everything; her product's later word never lifts her own stop.
    expect(personReach({ consents: priya })).toEqual({ ok: true, why: null, some: true });
    expect(personReach({ consents: recordOf(entry({}), unsubscribed) })).toEqual({ ok: false, why: "unsubscribed", some: false });
    expect(personReach({ consents: recordOf(entry({}), { ...unsubscribed, stop: "marketing", how: "withdrawn", source: "hand" }, entry({ purpose: "product_email", scope: "product:pc_app", how: "your_app", source: "your_app", eventId: "ev_p" })) })).toEqual({ ok: true, why: null, some: true });
    expect(personReach({ consents: priya, optOuts: { blocked: "hard_bounce" } })).toEqual({ ok: false, why: "bounced", some: false });
    expect(personReach({ campaigns: [{ campaignId: "audits", status: "unverified" }] })).toEqual({ ok: false, why: "not_confirmed", some: false });
    expect(personReach({})).toEqual({ ok: false, why: "never_agreed", some: false });
  });

  it("a product user who gets only service emails reads Some, never Not yet; a bounced address reads why", () => {
    expect(personReachOf({ entries: [], stops: [], addressBlock: null }, ["pc_app"])).toEqual({ ok: true, why: null, some: true });
    expect(personReachOf({ entries: [], stops: [], addressBlock: null }, [])).toEqual({ ok: false, why: "never_agreed", some: false });
    expect(personReachOf({ entries: [], stops: [], addressBlock: "hard_bounce" }, ["pc_app"])).toEqual({ ok: false, why: "bounced", some: false });
    // Their own unsubscribe from everything stops the service emails too.
    expect(personReachOf({ entries: [], stops: [unsubscribed], addressBlock: null }, ["pc_app"])).toEqual({ ok: false, why: "unsubscribed", some: false });
  });

  it("a Withdraw stands until any marketing agreement after it, a product's marketing class one too", () => {
    const withdraw = { ...unsubscribed, stop: "marketing" as const, how: "withdrawn", source: "hand" as const };
    const product = entry({ purpose: "product_email", scope: "product:pc_app", how: "your_app", source: "your_app", at: "2026-11-01T00:00:00.000Z", eventId: "ev_p" });
    expect(marketingWithdrawn([entry({})], [withdraw])).toBe(true);
    expect(marketingWithdrawn([entry({}), product], [withdraw])).toBe(false);
  });

  it("offers Withdraw on any marketing row while their marketing email stands, and says what it stops", () => {
    const live = consentProof({ key: "marketing_email|idea:audits", record: priya, history: [], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: true, live: true })!;
    expect(live).toMatchObject({ withdraw: true, withdrawStops: true });
    const withdrawn = recordOf(entry({}), { ...unsubscribed, stop: "marketing", how: "withdrawn", source: "hand" });
    expect(consentProof({ key: "marketing_email|brand", record: withdrawn, history: [], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: true, elsewhere: false, live: true })).toMatchObject({ withdraw: false });
    expect(consentProof({ key: "product_email|product:pc_app", record: priya, history: [], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: false, live: true })).toMatchObject({ withdraw: false });
    // Off: as F1 had it.
    expect(consentProof({ key: "marketing_email|idea:audits", record: priya, history: [], names: NAMES, who: null, people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: true })).not.toHaveProperty("withdrawStops");
  });

  it("sums up the change behind an answer: purpose, place, how and the day, never an address", () => {
    const rec = readRecord(priya);
    expect(proofSummary(rec, "ev_3", NAMES)).toEqual({ purpose: "Marketing email", place: "Agency audits", how: "Signed up on your site, then confirmed", on: "2026-11-02" });
    expect(proofSummary(readRecord(recordOf(entry({}), unsubscribed)), "ev_2", NAMES)).toEqual({ purpose: "Marketing email and product email", place: "All of Acme", how: "Unsubscribed from everything", on: "2026-10-20" });
    expect(proofSummary(rec, null, NAMES)).toBeNull();
    expect(proofSummary(rec, "ev_unknown", NAMES)).toBeNull();
  });
});

describe("the words", () => {
  const LIVE = new Set<string>([CONSENT_WORDS.recordHintLive, CONSENT_WORDS.withdrawAsk, CONSENT_WORDS.withdrawHint, CONSENT_WORDS.withdrawService]);
  it("promise nothing a send doesn't do: only the check's own words say what a Withdraw stops", () => {
    for (const line of Object.values(CONSENT_WORDS).filter((l) => !LIVE.has(l))) expect(line, line).not.toMatch(/stops (all of )?(their|your) marketing|can then reach/i);
    expect(CONSENT_WORDS.withdrawHint).toMatch(/stops all of your marketing email/);
  });

  it("count who gets a send, with at least past 20,000", () => {
    expect(reachLine({ get: 412, total: 450, atLeast: false }, "on the waitlist")).toBe("412 of 450 on the waitlist get it");
    expect(reachLine({ get: 20000, total: 25310, atLeast: true }, "on the waitlist")).toBe("At least 20,000 of 25,310 on the waitlist get it");
    expect(REACH_WORDS.sendButton(412, false)).toBe("Send to 412");
  });

  it("keep house style", () => {
    const all = [
      ...Object.values(CONSENT_WORDS),
      ...Object.values(WHY_LABEL),
      ...Object.values(WHY_SENTENCE),
      ...Object.values(REACH_REASON),
      REACH_WORDS.inviteTitle,
      REACH_WORDS.cancel,
      REACH_WORDS.footnote,
      REACH_WORDS.atLeastNote,
      REACH_WORDS.nobody,
      REACH_WORDS.loadFailed,
      REACH_WORDS.sendButton(412, false),
      REACH_WORDS.sendTitle("Week 8 update"),
      REACH_WORDS.inviteButton(12),
      stopStandsText("unsubscribed", "21 Nov 2026"),
      stopStandsText("spam", "21 Nov 2026"),
      consentFootnote("Acme"),
      ...["signed_up", "confirmed_by_email", "confirmed_on_site", "your_app", "unsubscribed_in_app", "no_basis", "withdrawn", "unsubscribed", "unsubscribed_topic", "reported_spam", "in_person", "zzz"].map((h) => howText(h, "soft_opt_in")),
      ...(["sign_up_form", "confirm_link", "site_confirm", "your_app", "hand", "unsubscribe_link", "one_click", "spam_report", "mailchimp", "before_f"] as const).map((s) => whereText(s, "Acme app")),
    ];
    for (const line of all) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("the Proof's words (CONSENT_WORDING_ENABLED, F3)", () => {
  const WORDS: Record<string, { text: string; since: string | null }> = {
    "2": { text: "Get early access and updates about Agency audits. Unsubscribe any time.", since: "2026-10-28T09:00:00.000Z" },
    "d1.newsletter": { text: "Get Friday bake list emails from Acme. Unsubscribe any time.", since: null },
  };
  const base = { history: [], names: NAMES, who: "priya@example.com", people: {}, awaitingConfirm: false, handAgreed: false, elsewhere: false, wording: true, wordsFor: (v: string) => WORDS[v]?.text ?? null, sinceFor: (v: string) => WORDS[v]?.since ?? null };
  const confirmedOnSite = (over: Partial<ConsentEntry>) => recordOf(entry({ how: "confirmed_on_site", source: "site_confirm", textVersion: "2", ...over }));

  it("shows the exact words they saw, by version, with when that version came in", () => {
    const p = consentProof({ ...base, key: "marketing_email|idea:audits", record: confirmedOnSite({ formVersion: "d1.newsletter" }) })!;
    expect(p.words).toEqual({ version: "2", text: WORDS["2"]!.text, since: "2026-10-28T09:00:00.000Z" });
    expect(p.ownForm).toEqual({ version: "d1.newsletter", text: WORDS["d1.newsletter"]!.text });
    expect(p).not.toHaveProperty("wordsMissing");
  });

  it("says when their own form sent no words, or words YouGrow doesn't have", () => {
    expect(consentProof({ ...base, key: "marketing_email|idea:audits", record: confirmedOnSite({ formVersion: null }) })!.ownForm).toEqual({ version: null, text: null });
    expect(consentProof({ ...base, key: "marketing_email|idea:audits", record: confirmedOnSite({ formVersion: "77" }) })!.ownForm).toEqual({ version: "77", text: null });
    const gone = consentProof({ ...base, key: "marketing_email|idea:audits", record: confirmedOnSite({ textVersion: "9", formVersion: null }) })!;
    expect(gone.words).toBeNull();
    expect(gone.wordsMissing).toBe("9");
  });

  it("says nothing of an own form for sign-ups on YouGrow's forms, or records from before F3", () => {
    expect(consentProof({ ...base, key: "marketing_email|idea:audits", record: recordOf(entry({ textVersion: "2" })) })).not.toHaveProperty("ownForm");
    expect(consentProof({ ...base, key: "marketing_email|idea:audits", record: confirmedOnSite({}) })).not.toHaveProperty("ownForm");
  });

  it("says where the offers box was ticked for all of the brand's marketing, naming the idea whose form had it", () => {
    const box = recordOf(entry({ scope: "brand", how: "signed_up", source: "sign_up_form", textVersion: "d1.offers", refs: { signupId: "sig_1" } }));
    expect(consentProof({ ...base, key: "marketing_email|brand", record: box, offersIdea: "Agency audits" })!.where).toBe("The sign-up form for Agency audits (the offers box)");
    const confirmedBox = recordOf(entry({ scope: "brand", source: "confirm_link", textVersion: "d1.offers", refs: { signupId: "sig_1" } }));
    expect(consentProof({ ...base, key: "marketing_email|brand", record: confirmedBox, offersIdea: "Agency audits" })!.where).toBe(
      "The sign-up form for Agency audits (the offers box), then the link in their confirmation email",
    );
    // Without the idea (off, or a grant not from a sign-up): as before.
    expect(consentProof({ ...base, key: "marketing_email|brand", record: box })!.where).toBe("The sign-up form for All of Acme");
  });

  it("with the switch off, is the Proof as before", () => {
    const off = consentProof({ ...base, wording: undefined, wordsFor: undefined, sinceFor: undefined, key: "marketing_email|idea:audits", record: confirmedOnSite({ formVersion: null }) })!;
    expect(off.words).toBeNull();
    expect(off).not.toHaveProperty("ownForm");
    expect(off).not.toHaveProperty("wordsMissing");
  });

  it("its words follow the house style", async () => {
    const { WORDING_WORDS } = await import("./words");
    for (const [k, v] of Object.entries(WORDING_WORDS)) {
      const text = typeof v === "function" ? v("4") : v;
      expect(dashesIn(text), k).toEqual([]);
      expect(aiTellsIn(text), k).toEqual([]);
    }
  });
});
