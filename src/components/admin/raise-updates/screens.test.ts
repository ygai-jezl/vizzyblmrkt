import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NOW, block } from "@/lib/raise/docs/testing/fixtures";
import type { UpdateView, UpdatesOverview } from "@/lib/raise/updates/adminApi";
import type { RaiseUpdate } from "@/lib/raise/updates/types";
import { CHECK_WORDS, UPDATE_WORDS } from "@/lib/raise/updates/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: unknown }) => h("a", { href, ...rest }, children as never) };
});
const { UpdateEditor, typedCurrencies } = await import("./UpdateEditor");
const { UpdatesView } = await import("./UpdatesView");

const clean = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const mrr = block({ id: "mb_mrrmrrmr", meaning: "mrr", grain: "total", weeks: undefined, name: "Monthly recurring revenue", value: 6200, unit: "money", currency: "USD", display: "$6,200", periodWords: undefined, source: { kind: "connected", connector: "Stripe" } });
const update = (over: Partial<RaiseUpdate> = {}): RaiseUpdate => ({
  id: "ru_aaaaaaaaaaaa",
  tenantId: "ten_acme",
  kind: "update",
  status: "draft",
  month: "2026-11",
  title: "Acme, November 2026",
  intro: "Sharing shipped.",
  numbers: [{ block: mrr, was: { value: 5400, display: "$5,400", month: "2026-10" } }],
  wins: ["Shipped sharing."],
  hard: [],
  help: ["Intros to agencies."],
  version: 2,
  createdAt: NOW.toISOString(),
  createdBy: "usr_admin",
  updatedAt: NOW.toISOString(),
  updatedBy: "usr_admin",
  ...over,
});
const view = (over: Partial<UpdateView> = {}): UpdateView => ({
  update: update(),
  comparisonsStale: false,
  sendHash: "a".repeat(64),
  labels: { mb_mrrmrrmr: "Seen by YouGrow, from Stripe, 26 Nov" },
  checks: { blocks: [], warnings: [], passes: [] },
  from: { line: "Acme <hello@acme.example>", verified: true },
  privacyUrl: true,
  recipients: 4,
  waiting: 1,
  listSetUp: true,
  canAdmin: true,
  addable: [],
  typedAbout: [],
  currencies: ["GBP", "USD", "EUR"],
  moreCurrencies: false,
  ...over,
});
const editor = (v: UpdateView) => clean(renderToStaticMarkup(createElement(UpdateEditor, { initial: v, now: NOW })));

describe("the update page", () => {
  it("shows each number with its change and source, and Send for an admin", () => {
    const out = editor(view());
    expect(out).toContain("$6,200");
    expect(out).toContain("Up from $5,400 in the October update");
    expect(out).toContain("Seen by YouGrow, from Stripe, 26 Nov");
    expect(out).toContain(UPDATE_WORDS.goesTo(4));
    expect(out).toContain(UPDATE_WORDS.waitingNote(1));
    expect(out).toContain(UPDATE_WORDS.sendTest);
    expect(out).toContain(UPDATE_WORDS.send);
    expect(out).toContain("Acme <hello@acme.example>");
    expect(out).not.toContain(UPDATE_WORDS.fromHint);
  });

  it("says who a sent update couldn't go to while the brand was stopped, beside Finish sending", () => {
    const sent = { at: NOW.toISOString(), by: "usr_admin", recipients: 5, queued: 2, stopped: true as const, subject: "Acme, November 2026", from: "Acme <hello@acme.example>" };
    const out = editor(view({ update: update({ status: "sent", sent }) }));
    expect(out).toContain("3 people haven't had it, because this brand was stopped when it was due.");
    expect(out).toContain(UPDATE_WORDS.finishSending);
    expect(out).toMatch(/Sent .+ to 2 people\./);
    // Whoever may have had it is said apart, and nobody else is when that is everyone.
    expect(out).not.toContain("may have it already");
    const both = editor(view({ update: update({ status: "sent", sent: { ...sent, unsure: 1 } }) }));
    expect(both).toContain(UPDATE_WORDS.notSentStopped(2));
    expect(both).toContain(UPDATE_WORDS.maybeSentStopped(1));
    const unsure = editor(view({ update: update({ status: "sent", sent: { ...sent, unsure: 3 } }) }));
    expect(unsure).toContain(UPDATE_WORDS.maybeSentStopped(3));
    expect(unsure).not.toContain("had it, because this brand was stopped");
    const { stopped: _, ...whole } = sent;
    expect(editor(view({ update: update({ status: "sent", sent: { ...whole, queued: 5 } }) }))).not.toContain("this brand was stopped");
  });

  it("gives a member no Send, and says why", () => {
    const out = editor(view({ canAdmin: false }));
    expect(out).not.toContain(UPDATE_WORDS.sendTest);
    expect(out).toContain(UPDATE_WORDS.membersCantSend);
  });

  it("says Can't send yet with what stops it, and points to Sending when the domain isn't verified", () => {
    const out = editor(view({ update: update({ intro: "Closing at a $12m cap." }), privacyUrl: false, from: { line: "Acme <updates@yougrow.example>", verified: false } }));
    expect(out).toContain(UPDATE_WORDS.cantSendTitle);
    expect(out).toContain("Updates never offer shares or terms");
    expect(out).toContain(CHECK_WORDS.noPrivacy);
    expect(out).toContain(UPDATE_WORDS.fromHint);
  });

  it("asks for a save before Send when the comparisons moved since this draft was saved", () => {
    const out = editor(view({ comparisonsStale: true }));
    expect(out).toContain(UPDATE_WORDS.comparisonsMoved);
    expect(out).toMatch(/disabled="">Send…/);
  });

  it("reads only once sent", () => {
    const out = editor(view({ update: update({ status: "sent", sent: { at: NOW.toISOString(), by: "usr_admin", recipients: 3, queued: 3, subject: "Acme, November 2026", html: "", text: "", from: "Acme <hello@acme.example>" } }) }));
    expect(out).toContain(UPDATE_WORDS.sentReadOnly("26 Nov", 3));
    expect(out).not.toContain(UPDATE_WORDS.save);
    expect(out).not.toContain(UPDATE_WORDS.send);
    expect(out).toContain("disabled");
  });
});

describe("the Updates tab", () => {
  const overview = (over: Partial<UpdatesOverview> = {}): UpdatesOverview => ({ list: null, updates: [], canAdmin: true, ...over });
  const tab = (o: UpdatesOverview, granted = true) => clean(renderToStaticMarkup(createElement(UpdatesView, { initial: o, granted, now: NOW })));

  it("offers Set up updates to an admin, and tells a member an admin does it", () => {
    expect(tab(overview())).toContain(UPDATE_WORDS.setUp);
    const member = tab(overview({ canAdmin: false }));
    expect(member).toContain(UPDATE_WORDS.setUpAdminsOnly);
    expect(member).not.toContain(`>${UPDATE_WORDS.setUp}</button>`);
  });

  it("shows the link with who joined, and each update with its state", () => {
    const out = tab(overview({ list: { id: "ul-abcdefghij0123456789", url: "https://app.example/waitlist/ul-abcdefghij0123456789?t=ten_acme", confirmed: 4, waiting: 1, unsubscribed: 0, optedOut: 2 }, updates: [{ id: "ru_bbbbbbbbbbbb", title: "Acme, October 2026", month: "2026-10", status: "sent", version: 3, updatedAt: NOW.toISOString(), sentAt: NOW.toISOString(), recipients: 3 }] }));
    expect(out).toContain("https://app.example/waitlist/ul-abcdefghij0123456789?t=ten_acme");
    expect(out).toContain(UPDATE_WORDS.confirmed(4));
    expect(out).toContain(UPDATE_WORDS.waiting(1));
    expect(out).toContain(UPDATE_WORDS.optedOut(2));
    expect(out).toContain(UPDATE_WORDS.sentLine("26 Nov", 3));
    expect(out).toContain(UPDATE_WORDS.draftThisMonth);
    expect(tab(overview(), false)).not.toContain(UPDATE_WORDS.draftThisMonth);
    expect(tab(overview(), false)).toContain("Your plan doesn't include the Raise kit.");
  });
});

describe("a typed amount's currency", () => {
  it("keeps USD, GBP and EUR in their order, then adds the more the update offers", () => {
    expect(typedCurrencies(["GBP", "USD", "EUR"])).toEqual(["USD", "GBP", "EUR"]);
    expect(typedCurrencies(undefined)).toEqual(["USD", "GBP", "EUR"]);
    expect(typedCurrencies(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"])).toEqual(["USD", "GBP", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]);
  });
});

describe("the page's own terms check", () => {
  it("catches a cap in crore only when the view says more currencies are on", () => {
    const line = "Closing at a ₹40 crore cap.";
    expect(editor(view({ update: update({ intro: line }), moreCurrencies: true }))).toContain(CHECK_WORDS.terms(line));
    expect(editor(view({ update: update({ intro: line }) }))).not.toContain(CHECK_WORDS.terms(line));
  });
});
