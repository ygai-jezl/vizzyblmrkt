import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSite } from "@/lib/connectors/testing/siteActions";
import { LINK_TAGS_WORDS } from "@/lib/linkTags/words";
import { runResultWeeks } from "@/lib/results/tick";
import { KILN, ORDERS, seedKiln } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { seedPost, seedSignup, codeFor } from "@/lib/results/testing/week";
import { RESULT_WORDS as W } from "@/lib/results/words";
import { getTenantById } from "@/lib/tenant";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/** The top of Insights, from what is kept: the question until a brand has a number, then its week. */
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => null }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const tool = vi.hoisted(() => ({ readLiveFor: vi.fn() }));
vi.mock("@/lib/connectors/service", async (orig) => ({ ...(await orig<typeof import("@/lib/connectors/service")>()), ...tool }));

const { ResultSection } = await import("./ResultSection");

// Wednesday 18 November, on a tick the weeks are counted at: the week of 9 to 15 November is ready.
const NOW = new Date("2026-11-18T00:24:00.000Z");
const SIGNUPS = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at: "2026-10-05T09:00:00.000Z" };

let db: FakeFirestore;
async function section(over: { role?: "admin" | "member"; changing?: boolean; gone?: boolean } = {}) {
  const tenant = over.gone ? null : await getTenantById("ten_kiln", db as never);
  const markup = renderToStaticMarkup(await ResultSection({ ctx: { ...KILN, role: over.role ?? "admin" }, tenant, changing: over.changing ?? false }));
  return markup.replaceAll("&#x27;", "'");
}
const box = (html: string) => html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0] ?? null;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  oneNumberOn();
  db = new FakeFirestore();
  store.db = db;
  seedKiln(db);
  seedPost(db, "A team day in clay");
  seedSignup(db, "ana", { utm: { content: codeFor.post("A team day in clay") } });
  seedSignup(db, "bo");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the top of Insights", () => {
  it("asks what they want more of until they pick, with last week's sign-ups counted", async () => {
    const html = await section();
    expect(html).toContain(W.pickTitle);
    expect(html).toContain("2 last week");
    expect(html).not.toContain(W.keep);
    // A member is asked nothing they can't answer.
    expect(await section({ role: "member" })).toContain(W.member);
  });

  it("offers something on their site where the copy reads it, and asks no tool to open", async () => {
    expect(await section()).not.toContain(W.site);
    for (const on of ["CONNECTORS_ENABLED", "CONNECTORS_CHAT_ENABLED", "CONNECTOR_GA4_ENABLED", "CONNECTOR_GA4_ACTIONS_ENABLED"]) vi.stubEnv(on, "true");
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "made-up-identities");
    expect(await section()).toContain(`${W.siteHint("Google Analytics 4")}</span></span></label><a href="/admin/account/connections/google-analytics"`);
    await seedSite(KILN, db);
    // The number they have too: what the site marks is asked for once the page is there.
    for (const resultPick of [undefined, { ...ORDERS, at: SIGNUPS.at }]) {
      seedKiln(db, { resultPick });
      const html = await section({ changing: true });
      expect(html).toContain(W.siteHint("Google Analytics 4"));
      expect(html).not.toContain("/connections/google-analytics");
    }
    expect(tool.readLiveFor).not.toHaveBeenCalled();
  });

  it("shows the week once it has been counted, by the job that keeps it", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    expect(await section()).toContain("We're counting the week of 9 to 15 November now. It shows here soon.");
    expect(await runResultWeeks({ deadlineMs: Date.now() + 60_000 }, { db })).toMatchObject({ kept: 1 });
    const html = await section();
    expect(html).toContain("9 to 15 November");
    expect(html).toMatch(/text-4xl[^>]*>2</);
    expect(html).toContain("LinkedIn post: A team day in clay");
    expect(html).toContain("Came from it: 1");
  });

  it("asks again when an admin changes the number, and never a member", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    const html = await section({ changing: true });
    expect(html).toContain(W.pickTitle);
    expect(html).toContain(W.keep);
    expect(html).toMatch(/<input type="radio"[^>]*checked=""/);
    expect(await section({ role: "member", changing: true })).not.toContain(W.pickTitle);
  });

  it("says so when the brand or its weeks couldn't be read, and asks nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await section({ gone: true })).toContain(W.unread);
    seedKiln(db, { resultPick: SIGNUPS });
    const tenant = await getTenantById("ten_kiln", db as never);
    store.db = failingFirestore(db, { collections: ["result_weeks"] });
    const html = renderToStaticMarkup(await ResultSection({ ctx: KILN, tenant, changing: true })).replaceAll("&#x27;", "'");
    expect(html).toContain(W.unread);
    expect(html).not.toContain(W.pickTitle);
  });

  it("still asks when last week's sign-ups couldn't be counted, and says so beside them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const tenant = await getTenantById("ten_kiln", db as never);
    store.db = failingFirestore(db, { counts: true });
    const html = renderToStaticMarkup(await ResultSection({ ctx: KILN, tenant, changing: false })).replaceAll("&#x27;", "'");
    expect(html).toContain(W.notCounted);
    expect(html).not.toContain("0 last week");
  });
});

describe("the tick for tagging links", () => {
  it("isn't there while LINK_TAGS_ENABLED is off", async () => {
    expect(box(await section())).toBeNull();
  });

  it("is with the question, ticked or not", async () => {
    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    expect(await section()).toContain(LINK_TAGS_WORDS.toggle);
    expect(box(await section())).not.toContain("checked");
    seedKiln(db, { linkTags: { on: true }, resultPick: SIGNUPS });
    expect(box(await section({ changing: true }))).toContain("checked");
  });

  it("is with the week only while it is off, and for sign-ups and what is done on the site, which it helps to trace", async () => {
    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    for (const pick of [SIGNUPS, { ...ORDERS, at: SIGNUPS.at }]) {
      seedKiln(db, { resultPick: pick });
      expect(box(await section()), pick.name).not.toBeNull();
    }
    seedKiln(db, { resultPick: SIGNUPS, linkTags: { on: true } });
    expect(box(await section())).toBeNull();
    seedKiln(db, { resultPick: { ...SIGNUPS, number: { kind: "payments", connectionId: "dcn_stripe" } } });
    expect(box(await section())).toBeNull();
  });
});
