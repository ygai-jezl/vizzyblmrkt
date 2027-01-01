import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { IdeaOffer } from "@/lib/types/campaign";
import { IdeaChangeSchema, setIdea } from "./service";
import { stepChoices } from "./stepChoices";
import { countsOf, yesStepOf } from "./stepCounts";
import { AGAIN, BISCUITS, MADE, ORDERED, seedIdea, seedShop, THIMBLE } from "./testing/thimble";

let db: FakeFirestore;
const save = (offer: unknown, from: FirestoreLike = db) => setIdea(THIMBLE, "dog-biscuits", IdeaChangeSchema.parse({ offer }), { db: from, nowIso: MADE });
const stored = () => (db.raw("campaigns", "dog-biscuits")!.idea as { offer: IdeaOffer }).offer;

beforeEach(() => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED", "LIFECYCLE_ENABLED"]) vi.stubEnv(key, "true");
  db = new FakeFirestore();
  seedShop(db);
  seedIdea(db, "dog-biscuits", { idea: { status: "testing", offer: { ...BISCUITS, then: [{ id: "st_aaaaaaaa", label: "Ordered" }, { id: "st_bbbbbbbb", label: "Ordered again" }] } } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what a step can count", () => {
  it("is what the brand's own shop sends, with the other idea that counts it", async () => {
    seedIdea(db, "treats", { waitlistName: "Organic dog treats" });
    seedShop(db, { tenantId: "ten_other", name: "Another brand's shop" }, "pcn_other");
    expect(await stepChoices(THIMBLE, "dog-biscuits", db)).toEqual({
      state: "ready",
      actions: [
        { connectionId: ORDERED.connectionId, event: "biscuits.ordered", name: "Biscuits ordered", source: "Thimble shop", alsoIn: ["Organic dog treats"] },
        { connectionId: ORDERED.connectionId, event: "groom.booked", name: "Groom booked", source: "Thimble shop", alsoIn: [] },
      ],
    });
  });
  it("says what is in the way", async () => {
    seedShop(db, { catalog: { events: [] } });
    expect(await stepChoices(THIMBLE, "dog-biscuits", db)).toMatchObject({ state: "no_events", product: "Thimble shop" });
    seedShop(db, { status: "revoked" });
    expect(await stepChoices(THIMBLE, "dog-biscuits", db)).toMatchObject({ state: "no_product" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await stepChoices(THIMBLE, "dog-biscuits", failingFirestore(db, { collections: ["product_connections"] }))).toEqual({ state: "unread" });
    vi.stubEnv("LIFECYCLE_ENABLED", "false");
    expect(await stepChoices(THIMBLE, "dog-biscuits", db)).toEqual({ state: "none" });
  });
});

describe("saving what a step counts", () => {
  const two = (first: object = {}, second: object = {}) => [{ id: "st_aaaaaaaa", label: "Ordered", ...first }, { id: "st_bbbbbbbb", label: "Ordered again", ...second }];

  it("keeps it beside the step, and a save that doesn't name it leaves it alone", async () => {
    expect(await save({ then: two({ counts: ORDERED }, { counts: AGAIN }) })).toMatchObject({ ok: true, changed: true });
    expect(stored().then).toEqual(two({ counts: ORDERED }, { counts: AGAIN }));
    // A page opened before this was there sends the words alone.
    await save({ then: [{ id: "st_aaaaaaaa", label: "Bought a box" }, { id: "st_bbbbbbbb", label: "Ordered again" }] });
    expect(stored().then).toEqual(two({ label: "Bought a box", counts: ORDERED }, { counts: AGAIN }));
    await save({ then: two({ counts: null }) });
    expect(stored().then).toEqual(two({}, { counts: AGAIN }));
  });

  it("takes only what this brand's shop sends now, and lets one it had already be saved again", async () => {
    expect(await save({ then: two({ counts: { ...ORDERED, event: "biscuits.eaten" } }) })).toMatchObject({ ok: false, status: 400, error: "action_not_found" });
    seedShop(db, { tenantId: "ten_other" }, "pcn_other");
    expect(await save({ then: two({ counts: { ...ORDERED, connectionId: "pcn_other" } }) })).toMatchObject({ ok: false, error: "action_not_found" });
    await save({ then: two({ counts: ORDERED }) });
    seedShop(db, { status: "revoked" });
    expect(await save({ then: two({ counts: AGAIN }) })).toMatchObject({ ok: true });
    expect(await save({ then: two({ counts: { ...ORDERED, event: "groom.booked" } }) })).toMatchObject({ ok: false, error: "action_not_found" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await save({ then: two({ counts: { ...ORDERED, event: "groom.booked" } }) }, failingFirestore(db, { collections: ["product_connections"] }))).toMatchObject({ ok: false, error: "actions_unread" });
    expect(stored().then![0]!.counts).toEqual(AGAIN);
  });

  it("keeps the step that is the yes while the idea has it", async () => {
    await save({ then: [{ id: "st_aaaaaaaa", label: "Ordered" }, { id: "st_bbbbbbbb", label: "Ordered again", isYes: true }] });
    expect(stored().yes).toEqual({ ...BISCUITS.yes, step: "st_bbbbbbbb" });
    await save({ yes: { count: 40, words: "people come back" } });
    expect(stored().yes).toEqual({ count: 40, words: "people come back", step: "st_bbbbbbbb" });
    expect(yesStepOf(stored())?.label).toBe("Ordered again");
    await save({ then: [{ id: "st_aaaaaaaa", label: "Ordered" }, { label: "Told a friend", isYes: true }] });
    expect(yesStepOf(stored())?.label).toBe("Told a friend");
    await save({ then: [{ id: "st_aaaaaaaa", label: "Ordered" }] });
    expect(stored().yes).toEqual({ count: 40, words: "people come back" });
    expect(yesStepOf(stored())?.label).toBe("Ordered");
  });

  it("is refused while the switch is off, and what was picked before stays", async () => {
    await save({ then: two({ counts: ORDERED }) });
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "false");
    expect(await save({ then: two({ counts: AGAIN }) })).toMatchObject({ ok: false, error: "signals_off" });
    expect(await save({ then: two({ label: "Bought" }) })).toMatchObject({ ok: true });
    expect(stored().then![0]).toEqual({ id: "st_aaaaaaaa", label: "Bought", counts: ORDERED });
  });
});

it("knows what an app's own two words count, and no others", () => {
  expect(countsOf({ label: "Signed up" }, "app")).toEqual({ kind: "app", stage: "signedUp" });
  expect(countsOf({ label: "Activated" }, "app")).toEqual({ kind: "app", stage: "activated" });
  expect(countsOf({ label: "Activated", counts: ORDERED }, "app")).toEqual(ORDERED);
  for (const run of ["shop", "service", null, undefined] as const) expect(countsOf({ label: "Signed up" }, run)).toBeNull();
});
