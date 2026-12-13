import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { signCanvasContext } from "@/lib/canvas/auth";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { transitionAgentAction, type TenantContext } from "@/lib/tenant";
import { isAgentActionId, type AgentActionId } from "@/lib/types/agentAction";
import { roomAdminChange, roomRead, type RoomRead } from "./api";
import { isRaiseRoomVizzyEnabled } from "./flags";
import { ROOM_HREF } from "./paths";
import { readRoom, roomDocId } from "./store";
import { cleanRoomNote } from "./types";
import { ROOM_MAX_WAITING, decideRoomSuggestion, openRoomSuggestions, roomSuggestionReviewItems, suggestRoomChange } from "./suggestions";
import { ROOM_DRAFT_AS, roomAgentGate, roomAgentRead, roomAgentSuggest, roomForVizzy, type RoomForVizzy } from "./vizzy";
import { ROOM_MESSAGES, ROOM_VIZZY_WORDS, roomMessage, shortDay } from "./words";
import { errorAt, errorAfterClose, waitingByItem } from "@/components/admin/raise-room/RoomView";

/**
 * Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED): Vizzy reads the room without links, suggests
 * Missing or Not needed with a note, and an admin confirms or dismisses each on the Room tab. Made-up
 * brands and links; the model is never called.
 */

const NOW = new Date("2026-12-12T10:00:00.000Z");
const LATER = new Date("2026-12-12T11:00:00.000Z");
const DAY = 86_400_000;
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const LINK = "https://drive.example.test/folder/cap-table";

let db: FakeFirestore;
const yes = async () => true;
const no = async () => false;
const at = (d: Date) => () => d;
const forgot: string[] = [];
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: at(NOW), granted: yes, rateLimited: async () => false, log: () => {}, forget: (t: string) => forgot.push(t), ...extra });
const read = async (ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => {
  const r = await roomAgentRead(ctx, deps(extra));
  expect(r.status).toBe(200);
  return r.body as RoomForVizzy;
};
const edit = async (body: Record<string, unknown>, now: Date = NOW, ctx: TenantContext = ACME) => {
  const r = await roomAdminChange(ctx, body, deps({ now: at(now) }));
  expect(r.status).toBe(200);
  return r.body as RoomRead;
};
const suggest = (body: Record<string, unknown>, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => roomAgentSuggest(ctx, body, deps(extra));
const idOf = (r: { body: unknown }) => (r.body as { id: AgentActionId }).id;

beforeEach(() => {
  db = new FakeFirestore();
  forgot.length = 0;
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_VIZZY_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is on only with the room", () => {
    expect(isRaiseRoomVizzyEnabled()).toBe(true);
    vi.stubEnv("RAISE_ROOM_ENABLED", "false");
    expect(isRaiseRoomVizzyEnabled()).toBe(false);
    vi.stubEnv("RAISE_ROOM_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "yes");
    expect(isRaiseRoomVizzyEnabled()).toBe(false);
  });

  it("tells Vizzy only with the switch on and the grant, and nothing while Vizzy can't work on decks", async () => {
    expect(await roomForVizzy(ACME, { granted: yes })).toBe("1");
    expect(await roomForVizzy(ACME, { granted: no })).toBe("");
    const granted = vi.fn(yes);
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "");
    expect(await roomForVizzy(ACME, { granted })).toBe("");
    expect(granted).not.toHaveBeenCalled();
    vi.stubEnv("VIZZY_RAISE_ENABLED", "");
    expect(await roomForVizzy(ACME, { granted })).toBeUndefined();
  });
});

describe("Vizzy's gate", () => {
  const req = (token?: string) => new Request("https://app.example.test/api/agent/raise/room", { headers: token ? { "x-canvas-context": token } : {} });

  it("is unavailable while off, needs a token, and takes the brand from the token", async () => {
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "false");
    expect(await roomAgentGate(req(signCanvasContext(ACME)), deps())).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "true");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await roomAgentGate(req(signCanvasContext(ACME)), deps())).toMatchObject({ ok: false, result: { status: 503 } });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    const bad = await roomAgentGate(req("nope"), deps());
    expect(bad.ok ? 0 : bad.result.status).toBe(401);
    const none = await roomAgentGate(req(), deps());
    expect(none.ok ? 0 : none.result.status).toBe(401);
    const good = await roomAgentGate(req(signCanvasContext(ACME)), deps());
    expect(good.ok && good.ctx.tenantId).toBe("ten_acme");
    const busy = await roomAgentGate(req(signCanvasContext(ACME)), deps({ rateLimited: yes }));
    expect(busy.ok ? 0 : busy.result.status).toBe(429);
  });
});

describe("Vizzy's read", () => {
  it("needs the Raise kit", async () => {
    expect(await roomAgentRead(ACME, deps({ granted: no }))).toEqual({ status: 403, body: { error: "not_included" } });
  });

  it("gives each item the Room tab shows with its status and where it lives, never a link or who changed it", async () => {
    await edit({ op: "item", id: "s_cap_table", status: "ready", link: LINK, where: "google_drive", note: "Signed copy, ask jo@example.test" });
    await edit({ op: "item", id: "s_customer_contracts", status: "not_needed" });
    await edit({ op: "hide", id: "s_leases" });
    await edit({ op: "add", name: "Grant letter", group: "other" });
    const v = await read(ACME_MEMBER);
    const text = JSON.stringify(v);
    expect(text).not.toContain("drive.example.test");
    expect(text).not.toContain("https://");
    expect(text).not.toContain("usr_admin");
    expect(text).not.toMatch(/usr_|"by"|"link"/);
    expect(text).not.toContain("jo@example.test");
    // The room as kept does hold the link and who changed it: the read leaves both out.
    expect((await readRoom(ACME, db))?.items.s_cap_table).toMatchObject({ link: LINK, by: "usr_admin" });
    expect(v.kit).toBe("an investor round");
    expect(v.roomHref).toBe(ROOM_HREF);
    expect(v.note).toBe(ROOM_VIZZY_WORDS.readNote);
    const cap = v.items.find((i) => i.id === "s_cap_table")!;
    expect(cap).toMatchObject({ name: "Cap table", group: "Company", status: "ready", where: "Google Drive", hasLink: true, note: "Signed copy, ask", custom: false, waiting: null, draftAs: null });
    expect(v.items.find((i) => i.id === "s_customer_contracts")?.status).toBe("not_needed");
    expect(v.items.some((i) => i.id === "s_leases")).toBe(false);
    expect(v.hidden).toEqual([{ id: "s_leases", name: "Leases and licences" }]);
    expect(v.items.find((i) => i.name === "Grant letter")).toMatchObject({ custom: true, status: "missing", group: "Other" });
    // Not needed doesn't count; the shown items less it are counted, and only Missing ones are gaps.
    expect(v.counted).toBe(v.items.length - 1);
    expect(v.ready).toBe(1);
    expect(v.missing).toBe(v.items.filter((i) => i.status === "missing").length);
    expect(v.nextGap).toEqual({ id: "s_incorporation", name: "Certificate of incorporation", hint: "Your company's registration" });
    expect(v.gaps[0]).toEqual({ id: "s_incorporation", name: "Certificate of incorporation", hint: "Your company's registration", draftAs: null });
    expect(v.gaps.map((g) => g.id)).toEqual(v.items.filter((i) => i.status === "missing").map((i) => i.id));
    expect(v.gaps.find((g) => g.id === "s_use_of_funds")?.draftAs).toBe("ask");
    // A member is told what's missing; only an admin may suggest.
    expect(v.canSuggest).toBe(false);
    expect((await read(ACME)).canSuggest).toBe(true);
  });

  it("answers room_unreadable for a kept room that doesn't read, never an empty room", async () => {
    await edit({ op: "item", id: "s_cap_table", status: "ready" });
    const id = roomDocId(ACME.tenantId);
    db.seed("raise_docs", id, { ...(db.raw("raise_docs", id) as Record<string, unknown>), kit: "not_a_kit" });
    expect(await roomAgentRead(ACME, deps())).toEqual({ status: 409, body: { error: "room_unreadable" } });
  });

  it("offers a deck slide only for the items that are mostly words", async () => {
    const v = await read();
    expect(v.items.find((i) => i.id === "s_use_of_funds")?.draftAs).toBe("ask");
    expect(v.items.find((i) => i.id === "s_founder_bios")?.draftAs).toBe("team");
    expect(v.items.filter((i) => i.draftAs).map((i) => i.id)).toEqual(["s_use_of_funds", "s_founder_bios"]);
    await edit({ op: "kit", kit: "funding" });
    const f = await read();
    expect(f.kit).toBe("a loan or grant");
    expect(f.items.find((i) => i.id === "s_money_for")?.draftAs).toBe("use_of_funds");
    expect(f.items.find((i) => i.id === "s_business_plan")?.draftAs).toBe("business_model");
    expect(Object.keys(ROOM_DRAFT_AS)).toHaveLength(4);
  });

  it("shows what waits and moves the next gap past an item with a suggestion waiting", async () => {
    expect((await suggest({ itemId: "s_incorporation", status: "missing", note: "Being reissued" })).status).toBe(200);
    const v = await read();
    expect(v.items.find((i) => i.id === "s_incorporation")?.waiting).toEqual({ status: "missing", note: "Being reissued" });
    expect(v.nextGap?.id).toBe("s_articles");
    expect(v.gaps[0]?.id).toBe("s_articles");
    expect(v.gaps.some((g) => g.id === "s_incorporation")).toBe(false);
  });

  it("never reads another brand's room or suggestions", async () => {
    await edit({ op: "item", id: "s_cap_table", status: "ready", link: LINK });
    await suggest({ itemId: "s_articles", status: "not_needed" });
    const other = await read(OTHER);
    expect(other.ready).toBe(0);
    expect(other.items.every((i) => !i.waiting)).toBe(true);
  });
});

describe("Vizzy's suggestion", () => {
  it("is for admins only, checks its input and the grant, and never suggests Ready", async () => {
    expect(await suggest({ itemId: "s_cap_table", status: "missing" }, ACME_MEMBER)).toEqual({ status: 403, body: { error: "forbidden" } });
    expect((await suggest({ itemId: "s_cap_table", status: "ready" })).status).toBe(400);
    expect((await suggest({ itemId: "s_cap_table", status: "missing", link: LINK })).status).toBe(400);
    expect((await suggest({ itemId: "nope", status: "missing" })).status).toBe(400);
    expect(await suggest({ itemId: "s_cap_table", status: "missing" }, ACME, { granted: no })).toEqual({ status: 403, body: { error: "not_included" } });
    expect(await suggest({ itemId: "s_cap_table", status: "missing" }, ACME, { rateLimited: yes })).toEqual({ status: 429, body: { error: "rate_limited" } });
    expect(await openRoomSuggestions(ACME, { db, now: at(NOW) })).toEqual([]);
  });

  it("refuses an item the Room tab doesn't show, and a change that is already true", async () => {
    expect(await suggest({ itemId: "s_bank_statements", status: "missing" })).toEqual({ status: 404, body: { error: "not_found" } });
    await edit({ op: "hide", id: "s_leases" });
    expect(await suggest({ itemId: "s_leases", status: "not_needed" })).toEqual({ status: 404, body: { error: "not_found" } });
    // Missing with no note is where every item starts.
    expect(await suggest({ itemId: "s_cap_table", status: "missing" })).toEqual({ status: 409, body: { error: "no_change" } });
    expect(await suggest({ itemId: "s_cap_table", status: "missing", note: "   " })).toEqual({ status: 409, body: { error: "no_change" } });
    // With a note of the team's own, the same status and no note (or the same note) changes nothing either.
    await edit({ op: "item", id: "s_articles", status: "not_needed", note: "Lawyer has it" });
    expect(await suggest({ itemId: "s_articles", status: "not_needed" })).toEqual({ status: 409, body: { error: "no_change" } });
    expect(await suggest({ itemId: "s_articles", status: "not_needed", note: "Lawyer has it" })).toEqual({ status: 409, body: { error: "no_change" } });
    expect((await suggest({ itemId: "s_articles", status: "not_needed", note: "Not needed for a SAFE" })).status).toBe(200);
  });

  it("saves a suggestion with a card, its note cleaned, and changes nothing in the room", async () => {
    const r = await suggest({ itemId: "s_ip_assignments", status: "missing", note: "Contractor hasn't signed yet, ask jo@example.test or see https://drive.example.test/x" });
    expect(r.status).toBe(200);
    const body = r.body as { ok: boolean; id: string; outcome: string; url: string; summary: string; card: Record<string, unknown> };
    expect(isAgentActionId(body.id)).toBe(true);
    expect(body).toMatchObject({ ok: true, outcome: "created", url: `${ROOM_HREF}#room-s_ip_assignments` });
    expect(body.summary).toBe(ROOM_VIZZY_WORDS.saved("IP assignments", false));
    expect(body.summary.endsWith("Nothing changes until someone on your team confirms it on the Room tab.")).toBe(true);
    expect(body.card).toEqual({
      kind: "raise_room",
      id: body.id,
      title: "Data room: IP assignments",
      url: body.url,
      stats: [],
      warnings: 0,
      subtitle: 'Missing · "Contractor hasn\'t signed yet, ask or see"',
      note: ROOM_VIZZY_WORDS.cardNote,
      cta: "Open the room",
    });
    expect(await readRoom(ACME, db)).toBeNull();
    const action = await getAgentAction(ACME, body.id as AgentActionId, { db });
    expect(action).toMatchObject({ action: "raise_room.suggest", state: "proposed", target: { type: "brand", id: "ten_acme" }, review: { kind: "raise_room_suggest", href: body.url }, clearDetailsOnClose: true });
    expect(action?.proposal).toEqual({ itemId: "s_ip_assignments", status: "missing", note: "Contractor hasn't signed yet, ask or see" });
    expect(action?.basis).toEqual({ itemId: "s_ip_assignments", at: null });
    expect(Date.parse(action!.expiresAt) - NOW.getTime()).toBe(30 * DAY);
    // Review's count is read again for the new row.
    expect(forgot).toEqual(["ten_acme"]);
    // With no note, the proposal holds none, so a confirm can't blank the team's own.
    const bare = await getAgentAction(ACME, idOf(await suggest({ itemId: "s_articles", status: "not_needed" })), { db });
    expect(bare?.proposal).toEqual({ itemId: "s_articles", status: "not_needed" });
  });

  it("is stamped as Vizzy's chat suggestion with the learning loops on, and unstamped with them off", async () => {
    const off = await getAgentAction(ACME, idOf(await suggest({ itemId: "s_articles", status: "not_needed" })), { db });
    expect(off?.made).toBeUndefined();
    vi.stubEnv("LOOPS_ENABLED", "true");
    const on = await getAgentAction(ACME, idOf(await suggest({ itemId: "s_debts", status: "not_needed", note: "None" })), { db });
    expect(on?.made).toMatchObject({ kind: "vizzy_chat" });
  });

  it("answers with the one waiting for the same suggestion, and replaces a different one for the same item", async () => {
    const first = await suggest({ itemId: "s_board_minutes", status: "missing", note: "Two meetings to write up" });
    const again = await suggest({ itemId: "s_board_minutes", status: "missing", note: "Two meetings to write up" });
    expect(again.body).toMatchObject({ outcome: "open", id: idOf(first), summary: ROOM_VIZZY_WORDS.waiting("Board minutes") });
    const next = await suggest({ itemId: "s_board_minutes", status: "not_needed", note: "We have no board yet" });
    expect(next.body).toMatchObject({ outcome: "replaced", summary: ROOM_VIZZY_WORDS.saved("Board minutes", true) });
    expect((await getAgentAction(ACME, idOf(first), { db }))?.declined).toEqual({ reason: "superseded" });
    const waiting = await openRoomSuggestions(ACME, { db, now: at(NOW) });
    expect(waiting.map((w) => [w.itemId, w.status, w.note])).toEqual([["s_board_minutes", "not_needed", "We have no board yet"]]);
  });

  it("makes the same suggestion again once the item has changed, setting the old one aside as stale", async () => {
    const first = idOf(await suggest({ itemId: "s_insurance", status: "not_needed", note: "None yet" }));
    await edit({ op: "item", id: "s_insurance", note: "Quote asked" }, LATER);
    const again = await suggest({ itemId: "s_insurance", status: "not_needed", note: "None yet" }, ACME, { now: at(LATER) });
    expect(again.body).toMatchObject({ outcome: "replaced" });
    expect(idOf(again)).not.toBe(first);
    expect((await getAgentAction(ACME, first, { db }))?.declined).toEqual({ reason: "stale" });
    // One a person dismissed can be made again too, once the item has changed since.
    await decideRoomSuggestion(ACME, idOf(again), "dismiss", { db, now: at(LATER) });
    expect((await suggest({ itemId: "s_insurance", status: "not_needed", note: "None yet" }, ACME, { now: at(LATER) })).body).toMatchObject({ error: "already_decided" });
    const later = new Date(LATER.getTime() + 60_000);
    await edit({ op: "item", id: "s_insurance", note: "Broker called" }, later);
    expect((await suggest({ itemId: "s_insurance", status: "not_needed", note: "None yet" }, ACME, { now: at(later) })).body).toMatchObject({ outcome: "created" });
  });

  it("keeps at most 20 waiting, and a suggestion a person dismissed isn't made again", async () => {
    // The investor list has 19 items: two of the brand's own make room for a 21st.
    await edit({ op: "add", name: "Grant letter", group: "other" });
    await edit({ op: "add", name: "Patent filing", group: "legal" });
    const ids = (await read()).items.map((i) => i.id).slice(0, ROOM_MAX_WAITING);
    for (const id of ids) expect((await suggest({ itemId: id, status: "not_needed" })).status).toBe(200);
    const last = (await read()).items.map((i) => i.id)[ROOM_MAX_WAITING]!;
    expect(await suggest({ itemId: last, status: "not_needed" })).toEqual({ status: 409, body: { error: "too_many_waiting" } });
    // A new suggestion for an item already waiting replaces it, so the cap doesn't block it.
    expect((await suggest({ itemId: ids[0]!, status: "missing", note: "Asked the lawyer" })).status).toBe(200);
    const waiting = await openRoomSuggestions(ACME, { db, now: at(NOW) });
    const one = waiting.find((w) => w.itemId === ids[1])!;
    expect(await decideRoomSuggestion(ACME, one.id, "dismiss", { db, now: at(NOW) })).toMatchObject({ ok: true });
    expect(await suggest({ itemId: ids[1]!, status: "not_needed" })).toEqual({ status: 409, body: { error: "already_decided" } });
  });
});

describe("Confirm and Dismiss on the Room tab", () => {
  it("lists what waits in the Room tab's read, only with the switch on", async () => {
    await suggest({ itemId: "s_cap_table", status: "not_needed", note: "Sole founder" });
    const r = (await roomRead(ACME_MEMBER, deps())).body as RoomRead;
    expect(r.suggestions?.map((s) => [s.itemId, s.status, s.note])).toEqual([["s_cap_table", "not_needed", "Sole founder"]]);
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "false");
    expect(((await roomRead(ACME_MEMBER, deps())).body as RoomRead).suggestions).toBeUndefined();
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "true");
    expect(((await roomRead(ACME_MEMBER, deps({ granted: no }))).body as RoomRead).suggestions).toBeUndefined();
  });

  it("confirms: writes the status and note as Edit and Save would, by the admin, and clears the words", async () => {
    const id = idOf(await suggest({ itemId: "s_ip_assignments", status: "missing", note: "Contractor hasn't signed yet" }));
    const r = await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps({ now: at(LATER) }));
    expect(r.status).toBe(200);
    const body = r.body as RoomRead;
    expect(body.suggestions).toEqual([]);
    expect(body.room.items.find((i) => i.id === "s_ip_assignments")).toMatchObject({ status: "missing", note: "Contractor hasn't signed yet" });
    expect((await readRoom(ACME, db))?.items.s_ip_assignments).toEqual({ note: "Contractor hasn't signed yet", at: LATER.toISOString(), by: "usr_admin" });
    const action = await getAgentAction(ACME, id, { db });
    expect(action).toMatchObject({ state: "acted", proposal: null, basis: null, actedBy: { type: "member", id: "usr_admin" }, decidedBy: { type: "member", id: "usr_admin" } });
    expect(forgot).toEqual(["ten_acme", "ten_acme"]);
    // Decided once: a second Confirm is refused.
    expect((await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps())).body).toMatchObject({ error: "suggestion_gone" });
  });

  it("keeps the team's own note when Vizzy suggested none", async () => {
    await edit({ op: "item", id: "s_debts", note: "Lawyer has it" });
    const id = idOf(await suggest({ itemId: "s_debts", status: "not_needed" }));
    const r = await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps({ now: at(LATER) }));
    expect(r.status).toBe(200);
    expect((r.body as RoomRead).room.items.find((i) => i.id === "s_debts")).toMatchObject({ status: "not_needed", note: "Lawyer has it" });
    expect((await readRoom(ACME, db))?.items.s_debts).toEqual({ status: "not_needed", note: "Lawyer has it", at: LATER.toISOString(), by: "usr_admin" });
  });

  it("writes nothing when another admin claimed it first", async () => {
    const id = idOf(await suggest({ itemId: "s_forecast", status: "not_needed", note: "Too early" }));
    const action = (await getAgentAction(ACME, id, { db }))!;
    // Another admin's confirm has claimed it, and is writing the room.
    expect((await transitionAgentAction(ACME, id, { to: "approved", by: { type: "member", id: "usr_other_admin" }, at: NOW.toISOString(), expectRev: action.rev }, { db })).ok).toBe(true);
    const r = await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps({ now: at(LATER) }));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "suggestion_gone" });
    expect(await readRoom(ACME, db)).toBeNull();
    expect((await getAgentAction(ACME, id, { db }))?.state).toBe("approved");
  });

  it("refuses a suggestion made before a later change, and sets it aside", async () => {
    await edit({ op: "item", id: "s_cap_table", note: "Draft" });
    const id = idOf(await suggest({ itemId: "s_cap_table", status: "not_needed", note: "Sole founder" }));
    await edit({ op: "item", id: "s_cap_table", status: "ready", link: LINK }, LATER);
    const r = await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps({ now: at(LATER) }));
    expect(r.status).toBe(409);
    // The room as it is now comes back with the refusal, so the tab shows what changed it.
    expect(r.body).toMatchObject({ error: "suggestion_stale", suggestions: [], granted: true });
    expect((r.body as RoomRead).room.items.find((i) => i.id === "s_cap_table")?.status).toBe("ready");
    expect(roomMessage("suggestion_stale")).toBe("This item changed after Vizzy suggested it. Ask again.");
    expect((await readRoom(ACME, db))?.items.s_cap_table?.status).toBe("ready");
    expect(await getAgentAction(ACME, id, { db })).toMatchObject({ state: "declined", declined: { reason: "stale" }, proposal: null });
  });

  it("refuses one hidden since, or out of time", async () => {
    const hidden = idOf(await suggest({ itemId: "s_insurance", status: "not_needed" }));
    await edit({ op: "hide", id: "s_insurance" }, LATER);
    expect((await roomAdminChange(ACME, { op: "suggestion", id: hidden, decision: "confirm" }, deps({ now: at(LATER) }))).body).toMatchObject({ error: "suggestion_stale" });
    const old = idOf(await suggest({ itemId: "s_privacy", status: "not_needed" }));
    const late = new Date(NOW.getTime() + 31 * DAY);
    expect((await roomAdminChange(ACME, { op: "suggestion", id: old, decision: "confirm" }, deps({ now: at(late) }))).body).toMatchObject({ error: "suggestion_gone" });
    expect(await getAgentAction(ACME, old, { db })).toMatchObject({ state: "declined", declined: { reason: "expired" } });
    // Dismiss checks the time first too.
    const other = idOf(await suggest({ itemId: "s_key_numbers", status: "not_needed" }));
    expect((await roomAdminChange(ACME, { op: "suggestion", id: other, decision: "dismiss" }, deps({ now: at(late) }))).body).toMatchObject({ error: "suggestion_gone" });
    expect(await getAgentAction(ACME, other, { db })).toMatchObject({ state: "declined", declined: { reason: "expired" } });
  });

  it("dismisses: changes nothing in the room", async () => {
    const id = idOf(await suggest({ itemId: "s_option_pool", status: "not_needed", note: "No pool yet" }));
    const r = await roomAdminChange(ACME, { op: "suggestion", id, decision: "dismiss" }, deps());
    expect(r.status).toBe(200);
    expect((r.body as RoomRead).suggestions).toEqual([]);
    expect(await readRoom(ACME, db)).toBeNull();
    expect(await getAgentAction(ACME, id, { db })).toMatchObject({ state: "declined", declined: { reason: "dismissed" }, proposal: null, basis: null });
  });

  it("is for admins, with the switch on, and only for the brand's own suggestions", async () => {
    const id = idOf(await suggest({ itemId: "s_option_pool", status: "not_needed" }));
    expect(await roomAdminChange(ACME_MEMBER, { op: "suggestion", id, decision: "confirm" }, deps())).toEqual({ status: 403, body: { error: "forbidden" } });
    expect((await roomAdminChange(ACME, { op: "suggestion", id, decision: "maybe" }, deps())).status).toBe(400);
    expect((await roomAdminChange(OTHER, { op: "suggestion", id, decision: "confirm" }, deps())).status).toBe(404);
    expect((await roomAdminChange(ACME, { op: "suggestion", id: "aa_nope", decision: "confirm" }, deps())).status).toBe(404);
    expect(await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps({ granted: no }))).toEqual({ status: 403, body: { error: "not_included" } });
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "false");
    expect(await roomAdminChange(ACME, { op: "suggestion", id, decision: "confirm" }, deps())).toEqual({ status: 404, body: { error: "not_found" } });
    expect((await getAgentAction(ACME, id, { db }))?.state).toBe("proposed");
  });

  it("has a message for every refusal the tab can show", () => {
    for (const e of ["suggestion_stale", "suggestion_gone", "no_user", "room_unreadable", "not_found", "not_included", "forbidden", "rate_limited", "invalid_input"]) expect(ROOM_MESSAGES[e], e).toBeTruthy();
  });

  it("draws one waiting line per item, the newest, with the day it was suggested", async () => {
    await suggest({ itemId: "s_cap_table", status: "not_needed", note: "Sole founder" });
    const waiting = await openRoomSuggestions(ACME, { db, now: at(NOW) });
    const byItem = waitingByItem([...waiting, { ...waiting[0]!, note: "older" }]);
    expect([...byItem.keys()]).toEqual(["s_cap_table"]);
    expect(byItem.get("s_cap_table")?.note).toBe("Sole founder");
    expect(waitingByItem(undefined).size).toBe(0);
    expect(ROOM_VIZZY_WORDS.suggests("Not needed", "Sole founder")).toBe('Vizzy suggests: Not needed, "Sole founder"');
    expect(ROOM_VIZZY_WORDS.fromChat(shortDay(waiting[0]!.at))).toBe("From a chat on 12 Dec.");
    expect(shortDay("nope")).toBe("");
  });

  it("shows a refusal under the item it is about, not at the foot of the list", () => {
    const stale = { text: roomMessage("suggestion_stale"), itemId: "s_cap_table" };
    expect(errorAt(stale, "s_cap_table")).toBe("This item changed after Vizzy suggested it. Ask again.");
    expect(errorAt(stale, "s_incorporation")).toBeNull();
    expect(errorAt(stale, null)).toBeNull();
    const whole = { text: roomMessage("rate_limited"), itemId: null };
    expect(errorAt(whole, null)).toBe(roomMessage("rate_limited"));
    expect(errorAt(whole, "s_cap_table")).toBeNull();
    expect(errorAt(null, null)).toBeNull();
  });

  it("clears an item's refusal when its editor closes, and leaves one about another item or the whole room", () => {
    const stale = { text: roomMessage("suggestion_stale"), itemId: "s_cap_table" };
    expect(errorAfterClose(stale, "s_cap_table")).toBeNull();
    expect(errorAfterClose(stale, "s_incorporation")).toBe(stale);
    const whole = { text: roomMessage("rate_limited"), itemId: null };
    expect(errorAfterClose(whole, "s_cap_table")).toBe(whole);
    expect(errorAfterClose(null, "s_cap_table")).toBeNull();
  });
});

describe("notes", () => {
  it("lose links written without https too, but keep words with dots", () => {
    expect(cleanRoomNote("Signed copy at drive.google.com/file/d/abc?usp=sharing for now")).toBe("Signed copy at for now");
    expect(cleanRoomNote("See www.example.test/x and WWW.example.test")).toBe("See and");
    expect(cleanRoomNote("Shared on docs.example.test/a/b")).toBe("Shared on");
    expect(cleanRoomNote("e.g. the lawyer has it, version 1.5/2, node.js")).toBe("e.g. the lawyer has it, version 1.5/2, node.js");
    expect(cleanRoomNote("Acme Ltd. owns it")).toBe("Acme Ltd. owns it");
  });

  it("never reach Vizzy with a bare link in them", async () => {
    await edit({ op: "item", id: "s_cap_table", note: "Copy on drive.google.com/file/d/abc" });
    expect(JSON.stringify(await read())).not.toContain("drive.google.com");
  });
});

describe("Review's rows", () => {
  it("one per waiting suggestion, naming its item, linking to it, and none once decided", async () => {
    const id = idOf(await suggest({ itemId: "s_ip_assignments", status: "missing", note: "Contractor hasn't signed yet" }));
    await suggest({ itemId: "s_board_minutes", status: "not_needed" }, ACME, { now: at(LATER) });
    // Newest first.
    const rows = await roomSuggestionReviewItems(ACME_MEMBER, db, { now: at(LATER) });
    expect(rows.map((r) => [r.kind, r.title, r.detail, r.href, r.action])).toEqual([
      ["raise_room_suggest", "Vizzy suggests a change to your data room", "Board minutes: Not needed", `${ROOM_HREF}#room-s_board_minutes`, "Open the room"],
      ["raise_room_suggest", "Vizzy suggests a change to your data room", "IP assignments: Missing", `${ROOM_HREF}#room-s_ip_assignments`, "Open the room"],
    ]);
    await decideRoomSuggestion(ACME, id, "dismiss", { db, now: at(NOW) });
    expect((await roomSuggestionReviewItems(ACME, db, { now: at(NOW) })).map((r) => r.detail)).toEqual(["Board minutes: Not needed"]);
    expect(await roomSuggestionReviewItems(OTHER, db, { now: at(NOW) })).toEqual([]);
  });

  it("leaves out a suggestion whose item is hidden since, and one out of time", async () => {
    await suggest({ itemId: "s_insurance", status: "not_needed" });
    await suggestRoomChange(ACME, { itemId: "s_privacy", status: "not_needed" }, { db, now: at(NOW) });
    await edit({ op: "hide", id: "s_insurance" }, LATER);
    expect((await roomSuggestionReviewItems(ACME, db, { now: at(LATER) })).map((r) => r.detail)).toEqual(["Privacy policy and data records: Not needed"]);
    expect(await roomSuggestionReviewItems(ACME, db, { now: at(new Date(NOW.getTime() + 31 * DAY)) })).toEqual([]);
  });
});
