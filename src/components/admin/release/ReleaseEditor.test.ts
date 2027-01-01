// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { releaseWordsOf, type Release } from "@/lib/pressReleases/types";
import { RELEASE_CHECK_WORDS, RELEASE_COPY_WORDS, RELEASE_MISSING_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

/** Somebody at work on a press release: its real page and the real APIs behind it, on a made-up brand. Only the AI and the sign in are stood in for. */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn(), requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/search/writeThrough", () => ({ indexPlanAfterSave: vi.fn(), removePlanAfterDelete: vi.fn() }));
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateJsonWithSchema: model }));
vi.mock("@/lib/agents/knowledgeRetrieval", async (importOriginal) => ({ ...(await importOriginal<object>()), retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav, notFound: () => { throw new Error("not found"); } }));

const { default: ReleasePage } = await import("@/app/admin/workspace/[workspaceId]/create/[planId]/release/page");
const release = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/route");
const approve = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/approve/route");
const write = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/write/route");
const details = await import("@/app/api/admin/press-details/route");
const { saveRelease } = await import("@/lib/tenant/workspaceContent");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const admin = { tenantId: "ten_wrenfold", region: "us" as const, source: "idtoken" as const, userId: "usr_admin", role: "admin" as const };
const member = { ...admin, userId: "usr_member", role: "member" as const };
const NEWS = "From Monday our repair van stops in 12 villages with no bike shop. Ida Marsh, our founder, is behind it.";
const ANSWER = {
  headline: "Wrenfold Cycles Sends a Repair Van to 12 Villages",
  place: "",
  date: "",
  opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop.",
  blocks: [{ kind: "quote", text: "So we're coming to them.", person: "Ida Marsh", role: "founder" }, { kind: "words", text: "It has mended 900 bikes." }],
  about: "Wrenfold Cycles mends bikes.",
};
const PATH = "workspaces/ws_1/content_plans";
const at = { workspaceId: "ws_1", planId: "plan_1" };

let db: FakeFirestore;
let root: Root;
/** Every call the page made, and what answers in place of the real API, when the test says so. */
let sent: string[];
let instead: ((call: string) => Response | Promise<Response> | null) | null;

const seed = (stored?: Release) =>
  db.seed(PATH, "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_wrenfold", workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel: "press_release" },
    graph: { nodes: releaseGraph({ name: "Repair van", spark: NEWS }).nodes.map((n) => (stored ? { ...n, release: stored, body: "Kept.", status: stored.approved ? "approved" : "generated" } : n)), edges: [] }, createdAt: "2027-02-01T09:00:00.000Z", updatedAt: "2027-02-01T09:00:00.000Z",
  }));
const stored = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes[0]!;
const as = (who: typeof admin | typeof member) => (session.getAdminContext.mockResolvedValue(who), session.requireAdminContext.mockResolvedValue(who));
const open = async () => {
  const page = await ReleasePage({ params: Promise.resolve(at) });
  await act(async () => root.render(page));
};
const wait = (ms = 1_000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name);
const press = async (name: string) => (await act(async () => button(name)!.click()), await wait(50));
const field = (label: string, nth = 0) => {
  const by = [...document.querySelectorAll("label")].filter((l) => l.textContent?.startsWith(label))[nth]!;
  return (by.htmlFor ? document.getElementById(by.htmlFor) : by.querySelector("input, textarea")) as HTMLInputElement | HTMLTextAreaElement;
};
const type = (label: string, value: string, nth?: number) =>
  act(async () => {
    const box = field(label, nth);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, value);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
const undoKeyIn = async (label: string) => {
  const key = new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => void field(label).dispatchEvent(key));
  return key.defaultPrevented;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-02-01T09:00:00.000Z") });
  vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
  [db, sent, instead] = [new FakeFirestore(), [], null];
  store.db = db;
  seedBrand(db, "ten_wrenfold", { tenantName: "Wrenfold Cycles" });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  seed();
  as(admin);
  model.mockReset().mockResolvedValue(JSON.stringify(ANSWER));
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const call = `${init.method} ${path.replace("/api/admin/workspace/ws_1/content-plans/plan_1/", "")}`;
    sent.push(call);
    const canned = instead?.(call);
    if (canned) return canned;
    const req = new Request(`http://localhost${path}`, init);
    const params = { params: Promise.resolve(at) };
    switch (call) {
      case "PUT release": return release.PUT(req, params);
      case "POST release/approve": return approve.POST(req, params);
      case "POST release/write": return write.POST(req, params);
      case "PUT /api/admin/press-details": return details.PUT(req);
      case "DELETE /api/admin/press-details": return details.DELETE(req);
      default: throw new Error(`nothing answers ${call}`);
    }
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  await vi.runAllTimersAsync();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a new press release", () => {
  it("starts from its news, is written by the AI, and says what is left to do", async () => {
    await open();
    expect(field(W.news).value).toBe(NEWS);
    expect(button(W.approve)).toBeUndefined();
    await type(W.news, `${NEWS} A service costs £35.`);
    await press(W.write);
    expect(ContentPlanSchema.parse(db.raw(PATH, "plan_1")).scope.spark).toBe(`${NEWS} A service costs £35.`);
    expect(field(W.headline).value).toBe(ANSWER.headline);
    for (const say of [RELEASE_MISSING_WORDS.place, RELEASE_MISSING_WORDS.date, RELEASE_MISSING_WORDS.agreed("Ida Marsh"), RELEASE_CHECK_WORDS.number("900"), RELEASE_CHECK_WORDS.contact]) expect(text()).toContain(say);
    expect(button(W.approve)!.disabled).toBe(true);
    expect(text()).toContain("[Add the place], [Add the date].");
  });

  it("is finished by somebody, approved by an admin, and copied as it stands", async () => {
    await open();
    await press(W.write);
    await type(W.place, "Hexley");
    await type(W.date, "2027-02-03");
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(W.right);
    expect(text()).toContain("HEXLEY, 3 February 2027.");
    // Nothing waits for the save: Approve makes sure of it first.
    await press(W.approve);
    expect(stored()).toMatchObject({ status: "approved", release: { place: "Hexley", date: "2027-02-03", unsure: [], approved: { by: "usr_admin" } } });
    expect(stored().release!.blocks[0]).toMatchObject({ agreed: { by: "usr_admin" } });
    expect(text()).toContain(W.approvedNote);
    await press(RELEASE_COPY_WORDS.open);
    const copy = () => document.querySelector<HTMLTextAreaElement>(`[aria-label="${RELEASE_COPY_WORDS.preview}"]`)!.value;
    expect(copy()).toMatch(/^Wrenfold Cycles Sends a Repair Van to 12 Villages\n\nHEXLEY, 3 February 2027\./);
    await press("HTML");
    expect(copy()).toMatch(/^<h1>/);
  });

  it("can be written by hand from the start", async () => {
    await open();
    await press(W.byHand);
    expect(text()).toContain(W.notSavedYet);
    await type(W.headline, "A van\nfor the villages");
    await press(W.addQuote);
    expect(document.activeElement).toBe(field(W.said));
    await type(W.said, "We're coming.");
    await wait();
    expect(model).not.toHaveBeenCalled();
    expect(stored().release).toMatchObject({ version: 1, headline: "A van for the villages", blocks: [{ kind: "quote", words: "We're coming.", person: "", agreed: null }] });
    expect(text()).toContain(W.saved);
  });

  it("says so when the AI couldn't write it, or never answered, and changes nothing", async () => {
    await open();
    model.mockRejectedValue(new Error("down"));
    await press(W.write);
    expect(text()).toContain(W.notWritten);
    instead = () => Promise.reject(new TypeError("offline"));
    await press(W.write);
    expect(text()).toContain(W.noAnswer);
    expect(stored().release).toBeUndefined();
  });
});

describe("changing one", () => {
  const ticked = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked;

  it("saves what was typed once typing stops, and takes an approval off", async () => {
    seed(wrenfold({ approved: { by: "usr_admin", at: "2027-02-01T08:00:00.000Z" } }));
    await open();
    expect(text()).toContain(W.approvedNote);
    await type(W.headline, "Sho");
    await type(W.headline, "Shorter");
    expect([sent, text().includes(W.approvedNote)]).toEqual([[], false]);
    await wait();
    expect(sent).toEqual(["PUT release"]);
    expect(stored()).toMatchObject({ status: "generated", release: { version: 2, headline: "Shorter", approved: null } });
  });

  it("takes the tick off a quote whose words changed, and Undo brings both back", async () => {
    seed(wrenfold());
    await open();
    expect(ticked()).toBe(true);
    await type(W.said, "We're on our way.");
    await wait();
    expect([ticked(), stored().release!.blocks[0]]).toEqual([false, expect.objectContaining({ words: "We're on our way.", agreed: null })]);
    expect(text()).toContain(RELEASE_MISSING_WORDS.agreed("Ida Marsh"));
    await press(W.undo);
    await wait();
    expect([ticked(), stored().release!.blocks[0]]).toEqual([true, expect.objectContaining({ words: expect.stringContaining("People told us"), agreed: expect.objectContaining({ by: "usr_admin" }) })]);
  });

  it("keeps what people agreed to when the AI writes it again, and Undo brings the rest back", async () => {
    seed(wrenfold());
    await open();
    await press(W.again);
    expect(stored().release).toMatchObject({ version: 2, headline: ANSWER.headline, about: wrenfold().about });
    expect(stored().release!.blocks).toContainEqual(wrenfold().blocks[0]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: wrenfold().headline });
  });

  it("has Ctrl or Cmd Z for its own words, and leaves the news and the contact to their own", async () => {
    seed(wrenfold());
    await open();
    await type(W.headline, "Shorter");
    expect(await undoKeyIn(W.headline)).toBe(true);
    expect(field(W.headline).value).toBe(wrenfold().headline);
    await type(W.news, "Other news");
    expect(await undoKeyIn(W.news)).toBe(false);
  });
});

describe("two people at once", () => {
  const byIda = (headline: string, base: number) => saveRelease(member, at, { ...releaseWordsOf(wrenfold()), headline }, base, { company: "Wrenfold Cycles", language: "en" }, { byPerson: true }, db);
  beforeEach(async () => {
    seed(wrenfold());
    await open();
    await byIda("Ida's", 1);
    await type(W.headline, "Mine");
    await wait();
  });

  it("never write over each other: nothing is saved until one is chosen", async () => {
    expect(text()).toContain(W.changed);
    await type(W.headline, "Mine, longer");
    await wait(5_000);
    expect(stored().release).toMatchObject({ version: 2, headline: "Ida's" });
    await press(W.keepMine);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: "Mine, longer" });
  });

  it("can go on from the other one, and Undo brings their own back", async () => {
    await press(W.useTheirs);
    expect([field(W.headline).value, text().includes(W.tookTheirs)]).toEqual(["Ida's", true]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: "Mine" });
  });

  it("can't approve one they haven't seen", async () => {
    await press(W.useTheirs);
    await byIda("Ida's again", 2);
    await press(W.approve);
    expect(stored().release).toMatchObject({ version: 3, approved: null });
    expect(text()).toContain(W.changed);
  });
});

describe("a change Vizzy made in the chat beside the page", () => {
  /** Vizzy's save, and the page asked for again, as the chat does once its card comes. */
  const byVizzy = async (headline: string) => {
    await saveRelease({ ...admin, source: "agent" }, at, { ...releaseWordsOf(stored().release!), headline }, stored().release!.version, { company: "Wrenfold Cycles", language: "en" }, { unsure: ["12"] }, db);
    await open();
  };
  beforeEach(async () => {
    seed(wrenfold({ approved: { by: "usr_admin", at: "2027-02-01T08:00:00.000Z" } }));
    await open();
  });

  it("is on the page by itself, no longer approved, and Undo brings back the one before", async () => {
    await byVizzy("Vizzy's");
    expect([field(W.headline).value, text().includes(W.newest), text().includes(W.approvedNote)]).toEqual(["Vizzy's", true, false]);
    expect(text()).toContain(RELEASE_CHECK_WORDS.number("in 12 villages"));
    await press(W.undo);
    expect([field(W.headline).value, text().includes(W.newest)]).toEqual([wrenfold().headline, false]);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: wrenfold().headline, approved: null });
    // The same page again changes nothing.
    await open();
    expect([field(W.headline).value, sent]).toEqual([wrenfold().headline, ["PUT release"]]);
  });

  it("never goes over words that aren't saved yet: the person chooses", async () => {
    await type(W.headline, "Mine");
    await byVizzy("Vizzy's");
    expect(field(W.headline).value).toBe("Mine");
    await wait();
    expect(text()).toContain(W.changed);
    expect(stored().release).toMatchObject({ version: 2, headline: "Vizzy's" });
    await press(W.useTheirs);
    expect(field(W.headline).value).toBe("Vizzy's");
  });

  it("waits while something they pressed is on its way", async () => {
    let answer!: () => void;
    instead = (call) => (call === "POST release/approve" ? new Promise((done) => (answer = () => done(Response.json({ error: "down" }, { status: 502 })))) : null);
    await type(W.headline, "Mine");
    await wait();
    await press(W.approve);
    await byVizzy("Vizzy's");
    expect(field(W.headline).value).toBe("Mine");
    await act(async () => answer());
    await wait(50);
    expect([field(W.headline).value, text().includes(W.newest)]).toEqual(["Vizzy's", true]);
  });
});

describe("the press contact", () => {
  const contact = { name: "Nell Quill", email: "press@wrenfold.example", phone: "01632 960145" };
  const keep = () => db.seed("press_details", "prd_ten_wrenfold", { id: "prd_ten_wrenfold", tenantId: "ten_wrenfold", about: "", contact, updatedAt: "2027-02-01T09:00:00.000Z" });

  it("is an admin's to add and take out, and is never in the release", async () => {
    seed(wrenfold());
    await open();
    await press(W.contactAdd);
    await type(W.contactName, contact.name);
    await press(W.contactSave);
    expect(text()).toContain(W.contactNeeds);
    await type(W.contactEmail, "press@");
    await press(W.contactSave);
    expect(text()).toContain(W.contactEmailWrong);
    await type(W.contactEmail, contact.email);
    await press(W.contactSave);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: { ...contact, phone: "" } });
    expect(text()).toContain("Nell Quill, press@wrenfold.example");
    expect(JSON.stringify(db.raw(PATH, "plan_1"))).not.toContain("Nell");
    await press(W.contactRemove);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: null });
    expect(text()).toContain(W.contactNone);
  });

  it("is a member's to see, as the approval is, and neither is theirs to give", async () => {
    keep();
    as(member);
    seed(wrenfold());
    await open();
    expect(text()).toContain("Nell Quill, press@wrenfold.example, 01632 960145");
    expect([W.contactChange, W.contactRemove, W.approve].map(button)).toEqual([undefined, undefined, undefined]);
    expect([text().includes(W.onlyAdmin), text().includes(W.contactAdmin)]).toEqual([true, true]);
  });

  it("can still be taken out once press releases are off, where a release can only be read", async () => {
    keep();
    seed(wrenfold());
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    await open();
    expect(text()).toContain(W.off);
    expect(document.querySelector("input, textarea")).toBeNull();
    await press(RELEASE_COPY_WORDS.open);
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toMatch(/^Draft, not approved yet\n\nWrenfold[\s\S]*Nell Quill/);
    await press("Close");
    await press(W.contactRemove);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: null });
    expect(text()).not.toContain("Nell");
  });
});
