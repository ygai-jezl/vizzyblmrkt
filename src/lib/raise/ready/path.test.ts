import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomReadyCard } from "@/components/admin/raise-deck/RoomReadyCard";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc } from "@/lib/raise/docs/store";
import { archiveStage, boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { roomAdminChange } from "@/lib/raise/room/api";
import { isRoomPathEnabled } from "@/lib/raise/room/flags";
import { roomLinkRequest } from "@/lib/raise/room/sendApi";
import { roomDocId } from "@/lib/raise/room/store";
import { investorSlides, lenderSlides } from "@/lib/raise/room/story/testing/deck";
import { changeStory } from "@/lib/raise/room/story/store";
import { roomView } from "@/lib/raise/room/types";
import { roomAgentRead, type RoomForVizzy } from "@/lib/raise/room/vizzy";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { roomPath, type RoomPathFacts, type RoomPathStepKey } from "./path";
import { readRoomPath, type RoomPathRead } from "./read";
import { ROOM_PATH_WORDS as W, roomPathForVizzy, roomPathLines } from "./words";

/** Get your room ready (RAISE_ROOM_PATH_ENABLED): each step from what is there, in made-up brands. */

const NOW = new Date("2026-12-27T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const ON = ["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "RAISE_ROOM_STORY_ENABLED", "RAISE_ROOM_PATH_ENABLED"];
const yes = async () => true;

const facts = (more: Partial<RoomPathFacts> = {}): RoomPathFacts => ({ kit: "investor", files: { ready: 0, counted: 19 }, story: "none", decks: [], board: { setUp: false, people: "none", only: null }, ...more });
const deck = (audience: "investor" | "lender" = "investor", more: Record<string, unknown> = {}) => ({ id: "rd_one", title: "Fernhill seed", version: 6, audience, ...more });
const states = (f: RoomPathFacts) => Object.fromEntries(roomPath(f).steps.map((s) => [s.key, s.state])) as Partial<Record<RoomPathStepKey, string>>;

let db: FakeFirestore;
let w: BoardWorld;

beforeEach(async () => {
  reasonsOn(ON);
  db = new FakeFirestore();
  w = await boardWorld(db, { ctx: ACME });
});
afterEach(() => vi.unstubAllEnvs());

const newDeck = async (audience: "investor" | "lender" = "investor", title = "Fernhill seed", ctx = ACME) => {
  const r = await createRaiseDoc(ctx, { audience, stage: audience === "lender" ? "loan" : "seed", title, slides: audience === "lender" ? lenderSlides() : investorSlides(), note: "First draft", by: "vizzy", sources: [], outline: audience === "lender" ? "lender_loan" : "investor_seed" }, { db, now: () => NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const room = async (body: Record<string, unknown>) => {
  const r = await roomAdminChange(ACME, body, { db, now: () => NOW, granted: yes, log: () => {} });
  expect(r.status).toBe(200);
};
const link = async (personId: string, op: "make" | "off" = "make") => {
  const r = await roomLinkRequest(ACME, { op, personId }, { db, now: () => NOW, granted: yes, origin: "https://app.example.test", loadTenant: async (id) => ({ id, tenantName: "Fernhill" }) as unknown as Tenant });
  expect(r.status).toBe(200);
};
const read = async (ctx = ACME) => await readRoomPath(ctx, { db });
const path = async (ctx = ACME) => {
  const r = await read(ctx);
  if (r?.state !== "path") throw new Error(`no path: ${r?.state}`);
  return r.path;
};
const stateOf = async (key: RoomPathStepKey) => (await path()).steps.find((s) => s.key === key)?.state;

describe("the switch", () => {
  it("needs data room links and the board, and only exactly true turns it on", async () => {
    expect(isRoomPathEnabled()).toBe(true);
    for (const [k, v] of [["RAISE_ROOM_LINKS_ENABLED", "false"], ["RAISE_PIPELINE_ENABLED", "false"], ["RAISE_ROOM_PATH_ENABLED", "yes"]] as const) {
      vi.stubEnv(k, v);
      expect(isRoomPathEnabled(), k).toBe(false);
      expect(await read(), k).toBeNull();
      vi.stubEnv(k, "true");
    }
  });
});

describe("the steps", () => {
  it("start with the deck, and the link waits for someone to send it to", () => {
    expect(states(facts())).toEqual({ deck: "todo", story: "todo", files: "todo", person: "todo", link: "later" });
    expect(roomPath(facts()).next).toBe("deck");
  });

  it("move on from the files once one is ready, and come back to them only when nothing else is left", () => {
    const done = { decks: [deck()], story: "shown" as const };
    expect(roomPath(facts(done)).next).toBe("files");
    expect(roomPath(facts({ ...done, files: { ready: 1, counted: 19 } })).next).toBe("person");
    expect(roomPath(facts({ ...done, files: { ready: 1, counted: 19 }, board: { setUp: true, people: "more", only: null } })).next).toBe("link");
    // The board can't be read, so the files are what is left to do.
    expect(roomPath(facts({ ...done, files: { ready: 1, counted: 19 }, board: null })).next).toBe("files");
    expect(states(facts({ files: { ready: 14, counted: 14 } })).files).toBe("done");
    // Every item marked Not needed leaves nothing missing.
    expect(states(facts({ files: { ready: 0, counted: 0 } })).files).toBe("done");
  });

  it("can be done in any order", () => {
    const p = roomPath(facts({ board: { setUp: true, people: "one", only: "ct_1" } }));
    expect(p.steps.map((s) => s.state)).toEqual(["todo", "todo", "todo", "done", "todo"]);
    expect(p.next).toBe("deck");
  });

  it("leave the story out on a copy without it", () => {
    expect(roomPath(facts({ story: null })).steps.map((s) => s.key)).toEqual(["deck", "files", "person", "link"]);
  });

  it("count only a deck for this kind of raise, and never a fund's own copy", () => {
    expect(states(facts({ decks: [deck("investor", { fund: "Meadow Seed Fund" })] })).deck).toBe("todo");
    const lender = roomPath(facts({ decks: [deck("lender")] }));
    expect(lender).toMatchObject({ deck: null, otherDeck: true });
    expect(roomPathLines(lender)[0]).toMatchObject({ detail: W.deck.other.investor, action: W.open.room });
    expect(states(facts({ kit: "funding", decks: [deck("lender")] })).deck).toBe("done");
    // A copy for a fund isn't "a deck for the other kind" either.
    expect(roomPath(facts({ kit: "funding", decks: [deck("investor", { fund: "Meadow Seed Fund" })] })).otherDeck).toBe(false);
  });

  it("say what couldn't be read, and never call it done or missing", () => {
    const p = roomPath(facts({ decks: null, board: null, story: "shown", files: { ready: 19, counted: 19 } }));
    expect(p.steps.map((s) => s.state)).toEqual(["unread", "done", "done", "unread", "later"]);
    expect(p.next).toBeNull();
    expect(roomPathLines(p)[0]).toMatchObject({ detail: W.stepUnread, href: null });
    expect(p.boardToSetUp).toBe(false);
  });
});

describe("what is there", () => {
  it("a new brand has nothing done, and each step ticks and unticks with what is there", async () => {
    expect((await path()).steps.map((s) => s.state)).toEqual(["todo", "todo", "todo", "todo", "later"]);

    const d = await newDeck();
    expect((await path()).deck).toEqual({ id: d.id, title: "Fernhill seed", version: 1 });
    // Only a fund's own copy is left: that isn't the brand's deck.
    expect((await copyRaiseDoc(ACME, d.id, { by: "usr_admin", fund: "Meadow Seed Fund", look: "clean" }, { db, now: () => NOW })).ok).toBe(true);
    await deleteRaiseDoc(ACME, d.id, { db });
    expect(await stateOf("deck")).toBe("todo");

    const story = (on: boolean) => changeStory(ACME, () => ({ kit: "investor", on, parts: { what: "Fernhill runs plant shops" }, numbers: [], at: NOW.toISOString(), by: "usr_admin" }) as never, NOW.toISOString(), { db });
    expect((await story(false)).ok).toBe(true);
    expect(await path()).toMatchObject({ storyWritten: true });
    expect(await stateOf("story")).toBe("todo");
    expect((await story(true)).ok).toBe(true);
    expect(await stateOf("story")).toBe("done");

    const pat = await w.add({ email: "pat@example.com", first: "Pat", stage: "passed" });
    expect(await stateOf("person")).toBe("todo");
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    expect(await path()).toMatchObject({ onlyPerson: jo });
    expect(await stateOf("person")).toBe("done");
    expect(await stateOf("link")).toBe("todo");
    await w.add({ email: "sam@example.com", first: "Sam", stage: "contacted" });
    expect((await path()).onlyPerson).toBeNull();
    expect(pat).not.toBe(jo);

    await link(jo);
    expect(await read()).toBeNull();
    await link(jo, "off");
    expect(await stateOf("link")).toBe("todo");
  });

  it("files are done once nothing is missing, as an investor sees them", async () => {
    const items = roomView(null).items;
    for (const i of items.slice(1)) await room({ op: "item", id: i.id, status: "not_needed" });
    expect((await path()).files).toEqual({ ready: 0, counted: 1 });
    await room({ op: "item", id: items[0]!.id, status: "ready", link: "https://drive.example.test/one" });
    expect(await stateOf("files")).toBe("done");
  });

  it("a board that isn't set up comes first, and another brand's things never count", async () => {
    await archiveStage(ACME, db);
    const p = await path();
    expect(p.boardToSetUp).toBe(true);
    expect(roomPathLines(p).find((l) => l.key === "person")).toMatchObject({ detail: W.person.setUp.investor, href: "/admin/account/data-model", action: W.open.setUp });
    await newDeck("investor", "Someone else's", OTHER);
    expect(await stateOf("deck")).toBe("todo");
  });

  it("a room that doesn't read says so, and isn't taken for an empty one", async () => {
    db.seed("raise_docs", roomDocId("ten_acme"), { tenantId: "ten_acme", kind: "room", kit: "investor", items: "broken", custom: [], updatedAt: NOW.toISOString() });
    expect(await read()).toEqual({ state: "unread" });
  });

  it("uses the decks the page has read, and says so when it couldn't", async () => {
    await newDeck();
    const r = (await readRoomPath(ACME, { db, decks: null })) as Extract<RoomPathRead, { state: "path" }>;
    expect(r.path.steps[0]).toEqual({ key: "deck", state: "unread" });
  });
});

describe("the card", () => {
  const html = (r: RoomPathRead, isAdmin = true) => renderToStaticMarkup(createElement(RoomReadyCard, { read: r, isAdmin }));
  const of = (f: Partial<RoomPathFacts> = {}): RoomPathRead => ({ state: "path", path: roomPath(facts(f)) });

  it("marks the next step, and opens each from its own button", () => {
    const h = html(of({ decks: [deck()], story: "written", files: { ready: 9, counted: 14 }, board: { setUp: true, people: "one", only: "ct_jo" } }));
    expect(h).toContain("2 of 5 done");
    expect(h).toContain("Fernhill seed, version 6");
    expect(h).toContain(W.story.written);
    expect(h).toContain("9 of 14 ready. You can send with some missing");
    expect(h).toContain('href="/admin/crm/people/ct_jo#room"');
    expect(h.match(/\(next\)/g)).toHaveLength(1);
    expect(h.indexOf("(next)")).toBeGreaterThan(h.indexOf('data-step="story"'));
    expect(h.indexOf("(next)")).toBeLessThan(h.indexOf('data-step="files"'));
    // A done step has nothing to press.
    expect(h).not.toContain(W.open.deck);
  });

  it("a member reads the same steps with nothing to press", () => {
    const h = html(of({ decks: [deck()] }), false);
    expect(h).toContain("Write your story");
    expect(h).not.toContain("<a ");
  });

  it("says one thing when the room can't be read", () => {
    const h = html({ state: "unread" });
    expect(h).toContain("Your data room can&#x27;t be read just now.");
    expect(h).not.toContain("<ol");
  });

  it("speaks of lenders and funders on a loan or a grant, in house style throughout", () => {
    const lines = (f: Partial<RoomPathFacts>) => roomPathLines(roomPath(facts(f))).flatMap((l) => [l.label, l.detail, l.action ?? ""]);
    const said = (["investor", "funding"] as const).flatMap((kit) => [
      ...lines({ kit }),
      ...lines({ kit, decks: [deck(kit === "investor" ? "lender" : "investor")], story: "written" }),
      ...lines({ kit, decks: [deck(kit === "investor" ? "investor" : "lender")], story: "shown", files: { ready: 1, counted: 1 }, board: { setUp: true, people: "more", only: null } }),
      ...lines({ kit, decks: null, board: null }),
    ]);
    expect(lines({ kit: "funding" }).join(" ")).toContain("Add your first lender or funder");
    expect(lines({ kit: "funding" }).join(" ")).not.toMatch(/investor|raising/);
    for (const t of [...said, W.title, W.line, W.unread]) {
      expect(dashesIn(t), t).toEqual([]);
      expect(aiTellsIn(t), t).toEqual([]);
    }
  });
});

describe("Vizzy", () => {
  const vizzy = async () => {
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "true");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    const r = await roomAgentRead(ACME, { db, now: () => NOW, granted: yes, loadTenant: async (id) => ({ id, tenantName: "Fernhill" }) as unknown as Tenant });
    expect(r.status).toBe(200);
    return r.body as RoomForVizzy;
  };

  it("reads the same steps, with no link and nobody's id, and nothing once a private link exists", async () => {
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "contacted" });
    const p = (await vizzy()).path;
    expect(p).toEqual(roomPathForVizzy(await path()));
    expect(p).toMatchObject({ next: "Make your pitch deck" });
    expect(p!.steps.map((s) => s.done)).toEqual([false, false, false, true, false]);
    expect(JSON.stringify(p)).not.toContain(jo);
    expect(JSON.stringify(p)).not.toContain("/admin");
    await link(jo);
    expect((await vizzy()).path).toBeNull();
    vi.stubEnv("RAISE_ROOM_PATH_ENABLED", "false");
    expect(await vizzy()).not.toHaveProperty("path");
  });
});
