import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import { numberKeys } from "@/lib/metrics/meanings";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { AGENT_IDEAS_MAX, AGENT_WORDS, agentIdeas } from "./agentView";
import { mergeOffer } from "./offer";
import { madeUp, SEVEN_IDEAS } from "./testing/sevenIdeas";
import { wordsKey } from "./wordsKey";

// What Vizzy is told an idea is: the team's lines as they wrote them, only this brand's, never a person.

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "agent", userId: "usr_member" };
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;

let db: FakeFirestore;
type View = Record<string, unknown>;
const read = async (ask = {}, ctx = ACME) => (await agentIdeas(ctx, ask, db)) as { status: number; refs?: string[]; body: { ideas: View[]; more?: string; note: string; teamOnly?: string } };
const seed = (key: string, over: Record<string, unknown> = {}, idea: Record<string, unknown> = {}) => {
  const m = madeUp(key);
  const id = (over.id as string) ?? key;
  db.seed("campaigns", id, { id, tenantId: ACME.tenantId, waitlistName: m.name, createdAt: day(1), idea: { status: "testing", statusBy: "usr_ana", offer: mergeOffer(undefined, { ...m.offer, looked: wordsKey(m.offer, m.name) }, { userId: "usr_ana", nowIso: day(1) }, m.name), ...idea }, ...over } as never);
};

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("what Vizzy reads of an idea", () => {
  it("is its lines, what it can prove, and what the team counts", async () => {
    seed("biscuits", {}, { hypothesis: "Owners will pay more for vegan." });
    const r = await read();
    expect(r.body.ideas).toEqual([
      {
        id: "biscuits",
        name: "Vegan dog biscuits",
        url: "/admin/launches/biscuits",
        status: "Testing",
        takesSignUps: true,
        whatItIs: "Biscuits for dogs, baked with peas and oats",
        whoItsFor: "Owners whose dogs can't eat meat",
        whoItsForFrom: "Who this idea is for, in its founder's own words.",
        whatItCosts: "£12 a box",
        canProve: [{ word: "vegan", proof: "Every ingredient is a plant, and it's on the label." }],
        cannotProveYet: [],
        aYesIs: "30 people order a box",
        thenWeCount: "Ordered, then Ordered again",
        notSaidYet: [],
        hypothesis: "Owners will pay more for vegan.",
        outcome: null,
      },
    ]);
    expect(r.body).toMatchObject({ teamOnly: AGENT_WORDS.teamOnly, note: AGENT_WORDS.readOnly });
    expect(r.refs).toEqual([expect.stringMatching(/^cl:[0-9a-f]{12}$/)]);
  });

  it("keeps a claim nothing proves apart, and says what to do about it", async () => {
    seed("milkshakes");
    expect((await read()).body.ideas[0]).toMatchObject({ whatItIs: "Organic milkshakes in glass bottles", canProve: [], cannotProveYet: ["organic"], cannotProveYetUse: AGENT_WORDS.notProven });
    seed("shirts", { createdAt: day(2) }, { offer: { what: "Organic shirts" } });
    expect((await read()).body.ideas[0]).toMatchObject({ claimsNotChecked: AGENT_WORDS.unchecked });
  });

  it("names the lines nobody has said, and whose words stand in for who it's for", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "");
    seed("festival");
    db.seed("campaigns", "bare", { id: "bare", tenantId: ACME.tenantId, waitlistName: "Bare", createdAt: day(2), idea: {} } as never);
    const [bare, festival] = (await read()).body.ideas;
    expect(bare).toMatchObject({ status: null, whatItIs: null, whoItsFor: null, whoItsForFrom: expect.stringMatching(/^Nobody has picked/), aYesIs: null, notSaidYet: ["What it is", "Who it's for", "What it costs", "A yes is", "Then we count"] });
    expect(festival).toMatchObject({ whoItsFor: null, whatItCosts: "£90 for the weekend", notSaidYet: ["Who it's for"] });
  });

  it("holds for all seven kinds of idea, with every number in words and nobody named", async () => {
    SEVEN_IDEAS.forEach((i, n) => seed(i.key, { createdAt: day(n + 1) }));
    const { body } = await read();
    expect(body.ideas.map((i) => i.id)).toEqual(SEVEN_IDEAS.map((i) => i.key).reverse());
    expect([...numberKeys(body)]).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/usr_|example\.com|statusBy|"by"/);
  });
});

describe("which ideas", () => {
  it("is this brand's newest, without lists, archived ones or the investor list, and says how many are left out", async () => {
    for (let n = 0; n < AGENT_IDEAS_MAX + 2; n++) seed("biscuits", { id: `i${n}`, createdAt: day(n + 1) });
    seed("app", { id: "a_list", createdAt: day(30) }, { justAList: true });
    seed("app", { id: "archived", createdAt: day(30), archivedAt: day(30) });
    seed("app", { id: "investors", createdAt: day(30), linkOnly: true });
    seed("app", { id: "theirs", createdAt: day(30), tenantId: "ten_other" });
    const { body } = await read();
    expect(body.ideas).toHaveLength(AGENT_IDEAS_MAX);
    expect(body.ideas[0]!.id).toBe(`i${AGENT_IDEAS_MAX + 1}`);
    expect(body.more).toBe("2 older ideas are left out. Ask for one by its id.");
  });

  it("finds one by its id, never another brand's or the investor list", async () => {
    seed("biscuits");
    seed("app", { id: "a_list" }, { justAList: true });
    seed("app", { id: "archived", archivedAt: day(3) });
    seed("app", { id: "investors", linkOnly: true });
    seed("app", { id: "theirs", tenantId: "ten_other" });
    expect((await read({ idea: "biscuits" })).body.ideas.map((i) => i.id)).toEqual(["biscuits"]);
    expect((await read({ idea: "archived" })).body.ideas).toHaveLength(1);
    expect((await read({ idea: "a_list" })).body.ideas).toEqual([expect.objectContaining({ note: AGENT_WORDS.aList })]);
    for (const idea of ["theirs", "investors", "nothing"]) expect(await read({ idea })).toEqual({ status: 404, body: { error: "not_found" } });
  });

  it("says when there are none", async () => {
    expect(await read()).toEqual({ status: 200, body: { ideas: [], note: AGENT_WORDS.none } });
  });

  it("keeps to house style", () => {
    for (const w of Object.values(AGENT_WORDS)) expect(dashesIn(typeof w === "function" ? w(1) : w)).toEqual([]);
  });
});
