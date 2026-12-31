import { describe, expect, it } from "vitest";
import { computeGrowth, type Growth, type GrowthSignals, type StageKey, type StageView } from "@/lib/nav/growth";
import type { ProfileAnswers } from "@/lib/types/businessProfile";
import { builderCard, nextActionOrder, nextActionStage, nextActionTitle } from "./homeOrder";

const ALL: StageKey[] = ["ready", "launch", "grow", "product", "retain"];
const LABEL: Record<StageKey, string> = { ready: "Get ready", launch: "Launch", grow: "Grow audience", product: "Launch product", retain: "Onboard & retain" };

/** A growth path with the given stages done, as computeGrowth marks them. */
function growth(done: StageKey[], keys: StageKey[] = ALL): Growth {
  const current = keys.find((k) => !done.includes(k)) ?? null;
  const stages: StageView[] = keys.map((key) => ({
    key,
    label: LABEL[key],
    status: done.includes(key) ? "done" : key === current ? "current" : "next",
    summary: "",
    steps: [],
  }));
  return { stages, current, firstRun: false, allRunning: current === null };
}

const pick = (g: Growth, answers: ProfileAnswers | null | undefined) => nextActionStage(g, answers)?.key ?? null;

describe("Your next action", () => {
  it("lists the current stage with no answers, as Home did before", () => {
    for (const answers of [undefined, null, {}]) {
      expect(pick(growth([]), answers)).toBe("ready");
      expect(pick(growth(["ready"]), answers)).toBe("launch");
    }
    expect(nextActionOrder({})).toBeNull();
  });

  it("leads with the waitlist for an idea, while Get ready is still current", () => {
    const g = growth([]);
    expect(g.current).toBe("ready");
    expect(pick(g, { stage: "idea" })).toBe("launch");
    expect(pick(g, { stage: "idea", want: "audience" })).toBe("launch");
    expect(pick(g, { stage: "launched", want: "waitlist" })).toBe("launch");
  });

  it("leads with a founder's page that waits to be published, whatever they answered or skipped, until its stage is done", () => {
    for (const answers of [undefined, {}, { run: "shop", stage: "established", want: "audience" }] satisfies Array<ProfileAnswers | undefined>) {
      expect(nextActionStage(growth([]), answers, true)?.key, JSON.stringify(answers)).toBe("launch");
    }
    // The idea's stage done all the same: the rest of the order they'd have had.
    expect(nextActionStage(growth(["launch"]), undefined, true)?.key).toBe("ready");
    expect(nextActionStage(growth(["launch"]), { want: "audience" }, true)?.key).toBe("grow");
    expect(nextActionStage(growth(ALL), undefined, true)).toBeNull();
  });

  it("leads with content for an audience", () => {
    expect(pick(growth([]), { run: "shop", stage: "established", want: "audience" })).toBe("grow");
  });

  it("leads with the product, then its journeys, for an app that wants customers", () => {
    const answers: ProfileAnswers = { run: "app", stage: "launched", want: "customers" };
    expect(pick(growth([]), answers)).toBe("product");
    expect(pick(growth(["product"]), answers)).toBe("retain");
    expect(pick(growth(["product", "retain"]), answers)).toBe("ready");
  });

  it("leads with sign-ups for a shop or a service that wants customers, and never with connecting an app", () => {
    for (const run of ["shop", "service"] as const) {
      const answers: ProfileAnswers = { run, stage: "established", want: "customers" };
      expect(nextActionOrder(answers)).toEqual(["launch", "ready", "grow", "product", "retain"]);
      expect(pick(growth([]), answers)).toBe("launch");
      expect(pick(growth(["launch"]), answers)).toBe("ready");
      // Nothing is hidden: once the rest is done, the product comes up.
      expect(pick(growth(["ready", "launch", "grow"]), answers)).toBe("product");
    }
  });

  it("keeps the growth path's order when the answers name no lead", () => {
    expect(pick(growth(["ready"]), { who: "solo" })).toBe("launch");
    expect(pick(growth(["ready", "launch", "grow"]), { run: "app", stage: "established" })).toBe("product");
  });

  it("skips a lead stage this copy doesn't have", () => {
    // Without lifecycle journeys there is no product stage: the next is the path's first not done.
    const g = growth([], ["ready", "launch", "grow"]);
    expect(pick(g, { run: "app", want: "customers" })).toBe("ready");
  });

  it("is null once every stage is done", () => {
    expect(pick(growth(ALL), { want: "audience" })).toBeNull();
    expect(pick(growth(ALL), undefined)).toBeNull();
  });

  it("works on the growth path itself: a new brand that wants a waitlist sees Launch's steps", () => {
    const signals: GrowthSignals = {
      activeLaunches: 0,
      firstLaunchId: null,
      welcomeEmailLive: false,
      signups: 0,
      workspaces: 0,
      firstWorkspaceId: null,
      postsScheduled: 0,
      newslettersSent: 0,
      lifecycle: true,
      products: 0,
      firstProductId: null,
      catalogReady: false,
      eventsReceived: false,
      journeys: 0,
      firstJourneyId: null,
      journeyPublished: false,
      journeyLive: false,
      setup: { domainVerified: false, senderDetails: false, logo: false, voice: false, emailStyle: false, knowledge: false, brandMapSaved: null, social: false, git: false },
    };
    const g = computeGrowth(signals, { ideas: true });
    expect(g.current).toBe("ready");
    const stage = nextActionStage(g, { who: "solo", run: "app", stage: "idea", want: "waitlist" });
    expect(stage?.key).toBe("launch");
    expect(stage?.status).toBe("next");
    expect(stage?.steps.length).toBeGreaterThan(0);
    expect(stage?.steps[0]?.label).toBe("Create an idea");
  });

  it("titles the card Your next action with the switch on, and as before with it off", () => {
    expect(nextActionTitle(true, { label: "Grow audience" })).toBe("Your next action");
    expect(nextActionTitle(false, { label: "Grow audience" })).toBe("Next for grow audience");
  });
});

describe("Home's Base44 card", () => {
  const SENDING = { label: "Settings › Sending", href: "/admin/account" };
  const SETUP = { domainVerified: false, senderDetails: false, logo: false, voice: false, emailStyle: null, knowledge: false, brandMapSaved: true, social: false, git: false };
  const base = { eventsReceived: false, firstLaunchId: "c1", setup: { ...SETUP, siteOnBase44: false } };

  it("is null while Built with Base44 is off", () => {
    expect(builderCard({ ...base, setup: { ...SETUP, siteOnBase44: true } }, SENDING)).toBeNull();
  });

  it("shows for a product built with Base44 until it sends its first sign up", () => {
    const view = builderCard({ ...base, base44: { productId: "pcn_1", sent: false } }, SENDING)!;
    expect(view.rows.map((r) => [r.key, r.href])).toEqual([
      ["waitlist", "/admin/launches/c1/widget"],
      ["signups", "/admin/products/pcn_1"],
      ["welcome", null],
    ]);
    expect(view.domain).toBeNull();
    expect(builderCard({ ...base, base44: { productId: "pcn_1", sent: true } }, SENDING)).toBeNull();
  });

  it("shows for a brand map site on base44.app before any product, with the domain note", () => {
    const s = { ...base, firstLaunchId: null, setup: { ...SETUP, siteOnBase44: true }, base44: { productId: null, sent: false } };
    const view = builderCard(s, SENDING)!;
    expect(view.rows.map((r) => r.href)).toEqual(["/admin/launches/new", "/admin/products", null]);
    expect(view.domain).toEqual({ text: expect.stringContaining("Settings › Sending"), href: "/admin/account" });
    // A verified sending domain drops the note; another product's first sign up drops the card.
    expect(builderCard({ ...s, setup: { ...s.setup, domainVerified: true } }, SENDING)!.domain).toBeNull();
    expect(builderCard({ ...s, eventsReceived: true }, SENDING)).toBeNull();
  });

  it("stays away from a brand with nothing built on Base44", () => {
    expect(builderCard({ ...base, base44: { productId: null, sent: false } }, SENDING)).toBeNull();
  });
});

describe("Home's card for whichever builder it is (Work task 85)", () => {
  const SENDING = { label: "Settings › Sending", href: "/admin/account" };
  const SETUP = { domainVerified: false, senderDetails: false, logo: false, voice: false, emailStyle: null, knowledge: false, brandMapSaved: true, social: false, git: false };
  const base = { eventsReceived: false, firstLaunchId: "c1", setup: SETUP };
  const none = { productId: null, sent: false };

  it("is Lovable's for a product built with it, in Lovable's words, until its first sign up", () => {
    const view = builderCard({ ...base, lovable: { productId: "pcn_9", sent: false } }, SENDING)!;
    expect(view.title).toBe("Grow your Lovable app");
    expect(view.rows.map((r) => [r.key, r.href])).toEqual([
      ["waitlist", "/admin/launches/c1/widget"],
      ["signups", "/admin/products/pcn_9"],
      ["welcome", null],
    ]);
    expect(JSON.stringify(view)).not.toContain("Base44");
    expect(builderCard({ ...base, lovable: { productId: "pcn_9", sent: true } }, SENDING)).toBeNull();
  });

  it("is Lovable's for a brand map site on lovable.app, with where to add a domain", () => {
    const s = { ...base, setup: { ...SETUP, siteOnLovable: true }, lovable: none };
    expect(builderCard(s, SENDING)!.domain).toEqual({ text: "A lovable.app address can't send email. Add a domain you own in Settings › Sending so your emails come from you.", href: "/admin/account" });
    expect(builderCard({ ...s, eventsReceived: true }, SENDING)).toBeNull();
    // Lovable's switch off: the fact alone shows nothing.
    expect(builderCard({ ...base, setup: { ...SETUP, siteOnLovable: true } }, SENDING)).toBeNull();
  });

  it("goes by the product connected last when a brand has one of each", () => {
    const OLDER = "2026-10-01T09:00:00.000Z";
    const NEWER = "2026-12-01T09:00:00.000Z";
    const card = (base44: { sent: boolean; connectedAt: string }, lovable: { sent: boolean; connectedAt: string }) =>
      builderCard({ ...base, base44: { productId: "pcn_b", ...base44 }, lovable: { productId: "pcn_l", ...lovable } }, SENDING);
    // Both waiting: the newer one's card, whichever builder it is.
    const waiting = card({ sent: false, connectedAt: OLDER }, { sent: false, connectedAt: NEWER })!;
    expect(waiting.title).toBe("Grow your Lovable app");
    expect(waiting.rows[1]!.href).toBe("/admin/products/pcn_l");
    expect(card({ sent: false, connectedAt: NEWER }, { sent: false, connectedAt: OLDER })!.title).toBe("Grow your Base44 app");
    // The newer one waits while the older sends: the newer one's card.
    expect(card({ sent: true, connectedAt: OLDER }, { sent: false, connectedAt: NEWER })!.title).toBe("Grow your Lovable app");
    // The newer one sends: no card, even with an old one that never did.
    expect(card({ sent: false, connectedAt: OLDER }, { sent: true, connectedAt: NEWER })).toBeNull();
  });

  it("puts a product that is connected before an address, whichever builder each is", () => {
    const s = { ...base, setup: { ...SETUP, siteOnBase44: true }, base44: none, lovable: { productId: "pcn_9", sent: false } };
    expect(builderCard(s, SENDING)!.title).toBe("Grow your Lovable app");
    expect(builderCard({ ...s, lovable: none }, SENDING)!.title).toBe("Grow your Base44 app");
  });

  it("is n8n's in two steps, with no waitlist or domain: a workflow has no pages", () => {
    const view = builderCard({ ...base, n8n: { productId: "pcn_7", sent: false } }, SENDING)!;
    expect(view.title).toBe("Grow your n8n product");
    expect(view.rows.map((r) => [r.key, r.href])).toEqual([
      ["signups", "/admin/products/pcn_7"],
      ["welcome", null],
    ]);
    expect(view.lead).toMatch(/^Two steps/);
    expect(view.domain).toBeNull();
    expect(builderCard({ ...base, n8n: { productId: "pcn_7", sent: true } }, SENDING)).toBeNull();
  });

  it("is no one's with nothing built on any", () => {
    expect(builderCard({ ...base, base44: none, lovable: none, n8n: none }, SENDING)).toBeNull();
    expect(builderCard(base, SENDING)).toBeNull();
  });
});
