import { strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { deleteLaunch } from "@/lib/tenant/launchDeletion";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { beforeFirstRead, loseNextAnswer } from "@/lib/tenant/testing/timing";
import type { Tenant } from "@/lib/types/tenant";
import { checkPage, draftNow, getBuiltPage, passForDraft, saveDraft, type BuiltDeps } from "./drafts";
import type { WorkKey } from "@/lib/work/keys/types";
import { passHash } from "./pass";
import { PAGES_A_BRAND, PAGES_AT_ONCE, takeRoom } from "./room";
import type { PageFiles } from "./unpack";

// A draft's checks as they are now: run again when what they read from the brand has changed.

const T0 = "2026-06-01T10:00:00.000Z";
const ORIGIN = "https://app.example";
const ctx: TenantContext = { tenantId: "ten_a", region: "eu", userId: "uid_nina", role: "admin", source: "idtoken" };
const other: TenantContext = { ...ctx, tenantId: "ten_b" };
const brand = (privacyPolicyUrl: string) => ({ id: "ten_a", emailSenderConfig: { privacyPolicyUrl } }) as unknown as Tenant;
const HTML = `<!doctype html><meta name="viewport" content="width=device-width"><title>Fern club</title><script src="${ORIGIN}/sites.js"></script><yg-waitlist key="pk_a"></yg-waitlist><a href="https://ferns.example/privacy">Privacy</a>`;
const page: PageFiles = { files: new Map([["index.html", strToU8(HTML)]]), bytes: HTML.length, leftOut: [] };

let db: FakeFirestore;
let store: FakeBuiltPageStore;
let deps: BuiltDeps;
const rec = async () => (await getBuiltPage(ctx, "fern", deps))!;
const stops = (d: { checks: Array<{ code: string; result: string }> }) => d.checks.filter((c) => c.result === "stops").map((c) => c.code);

const key = (id: string) => ({ id }) as WorkKey;
/** What was made, or a failed test when it was refused. */
function made<T>(x: T): Exclude<T, string> {
  if (typeof x === "string") throw new Error(x);
  return x as Exclude<T, string>;
}

async function saved(b = brand("https://ferns.example/privacy")) {
  const pass = made(await passForDraft(ctx, { id: "fern" }, key("k1"), deps));
  const checked = await checkPage(ctx, b, "fern", page.files, ORIGIN, deps);
  return made(await saveDraft(ctx, "fern", { hash: passHash(pass.pass), page, checked, by: "uid_nina", app: "claude_code" }, deps));
}

beforeEach(() => {
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  db = new FakeFirestore();
  store = new FakeBuiltPageStore();
  deps = { db, builtPages: store, now: () => new Date(T0) };
  db.seed("campaigns", "fern", { tenantId: "ten_a", waitlistName: "Fern club", createdAt: T0 });
  db.seed("launch_page_keys", "fern", { tenantId: "ten_a", campaignId: "fern", keyId: "pk_a", createdBy: null, createdAt: T0, updatedAt: T0, replacedAt: null, replacedBy: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a draft's checks", () => {
  it("come back as they were saved while nothing they read has changed, with no file read", async () => {
    const draft = await saved();
    expect(stops(draft)).toEqual([]);
    const read = vi.spyOn(store, "read");
    expect(await draftNow(ctx, brand("https://ferns.example/privacy"), await rec(), ORIGIN, deps)).toEqual({ draft, old: null });
    expect(read).not.toHaveBeenCalled();
  });

  it("run again once the brand's privacy link or the idea's page key changes, and are kept", async () => {
    await saved();
    const moved = await draftNow(ctx, brand("https://ferns.example/new-privacy"), await rec(), ORIGIN, deps);
    expect([moved.old, stops(moved.draft!)]).toEqual([null, ["privacy"]]);
    expect((await rec()).draft).toEqual(moved.draft);
    db.seed("launch_page_keys", "fern", { ...db.raw("launch_page_keys", "fern")!, keyId: "pk_b" });
    expect(stops((await draftNow(ctx, brand("https://ferns.example/privacy"), await rec(), ORIGIN, deps)).draft!)).toEqual(["waitlist"]);
  });

  it("say they may be old when they can't run again: storage down, files gone, or no room", async () => {
    const draft = await saved();
    const now = brand("https://ferns.example/new-privacy");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.failIn.add("eu");
    expect(await draftNow(ctx, now, await rec(), ORIGIN, deps)).toEqual({ draft, old: "not_now" });
    store.failIn.clear();
    const places = Array.from({ length: PAGES_AT_ONCE }, (_, i) => takeRoom(`ten_${i}`)!);
    expect(takeRoom("ten_z")).toBeNull();
    expect(await draftNow(ctx, now, await rec(), ORIGIN, deps)).toEqual({ draft, old: "not_now" });
    // A place given back twice is one place.
    for (const back of [...places, ...places]) back();
    store.zips.clear();
    expect(await draftNow(ctx, now, await rec(), ORIGIN, deps)).toEqual({ draft, old: "files_gone" });
    expect((await rec()).draft).toEqual(draft);
  });

  it("never land on a newer draft that was saved in the meantime", async () => {
    await saved();
    const before = await rec();
    vi.spyOn(store, "read").mockImplementationOnce(async (o, id) => {
      const zip = store.zips.get(`eu/p/ten_a/fern/${id}.zip`)!;
      await saved(brand("https://ferns.example/new-privacy"));
      return o.tenantId === "ten_a" ? zip : null;
    });
    const shown = await draftNow(ctx, brand("https://ferns.example/new-privacy"), before, ORIGIN, deps);
    const after = await rec();
    expect(after.draft!.id).not.toBe(before.draft!.id);
    expect(shown).toEqual({ draft: after.draft, old: null });
    expect(after.draft!.checkedAgainst).toBe((await checkPage(ctx, brand("https://ferns.example/new-privacy"), "fern", page.files, ORIGIN, deps)).checkedAgainst);
  });

  it("are the newer draft's when a save took this one's files away in the meantime", async () => {
    await saved();
    const before = await rec();
    vi.spyOn(store, "read").mockImplementationOnce(async () => {
      await saved(brand("https://ferns.example/new-privacy"));
      return null;
    });
    const shown = await draftNow(ctx, brand("https://ferns.example/new-privacy"), before, ORIGIN, deps);
    expect(shown).toEqual({ draft: (await rec()).draft, old: null });
    expect(shown.draft!.id).not.toBe(before.draft!.id);
  });

  it("have nothing to say before a draft is saved", async () => {
    await passForDraft(ctx, { id: "fern" }, key("k1"), deps);
    expect(await draftNow(ctx, null, await rec(), ORIGIN, deps)).toEqual({ draft: null, old: null });
    expect(await draftNow(ctx, null, null, ORIGIN, deps)).toEqual({ draft: null, old: null });
  });
});

describe("places for pages in memory", () => {
  it("never all go to one brand, and come back when given back", () => {
    const theirs = Array.from({ length: PAGES_A_BRAND }, () => takeRoom("ten_a")!);
    expect(PAGES_A_BRAND).toBeLessThan(PAGES_AT_ONCE);
    expect(takeRoom("ten_a")).toBeNull();
    const back = takeRoom("ten_b")!;
    expect(back).toBeTypeOf("function");
    expect(takeRoom("ten_c")).toBeNull();
    for (const give of [...theirs, back]) give();
    takeRoom("ten_a")!();
  });
});

describe("another brand", () => {
  it("can't read a draft, take over its idea's record or use its pass", async () => {
    const pass = made(await passForDraft(ctx, { id: "fern" }, key("k1"), deps));
    expect(await getBuiltPage(other, "fern", deps)).toBeNull();
    await expect(passForDraft(other, { id: "fern" }, key("k2"), deps)).rejects.toThrow(/refusing to overwrite/);
    const checked = { title: null, checks: [], checkedAgainst: "" };
    expect(await saveDraft(other, "fern", { hash: passHash(pass.pass), page, checked, by: null, app: null }, deps)).toBe("pass_over");
    expect(store.zips.size).toBe(0);
    expect((await rec()).upload!.keyId).toBe("k1");
  });
});

describe("files that were written with their answer lost", () => {
  it("are taken away again, as nothing would point at them", async () => {
    const pass = made(await passForDraft(ctx, { id: "fern" }, key("k1"), deps));
    const put = store.put.bind(store);
    vi.spyOn(store, "put").mockImplementationOnce(async (...a) => {
      await put(...a);
      throw new Error("timed out");
    });
    const o = { hash: passHash(pass.pass), page, checked: { title: null, checks: [], checkedAgainst: "" }, by: null, app: null };
    await expect(saveDraft(ctx, "fern", o, deps)).rejects.toThrow("timed out");
    expect(store.zips.size).toBe(0);
    // The pass still works.
    expect(made(await saveDraft(ctx, "fern", o, deps)).files).toHaveLength(1);
  });
});

describe("a draft whose write went in with its answer lost", () => {
  it("is kept, with its files, when the database runs the write again", async () => {
    const pass = made(await passForDraft(ctx, { id: "fern" }, key("k1"), deps));
    db.answerLost = () => {};
    const saved = made(await saveDraft(ctx, "fern", { hash: passHash(pass.pass), page, checked: { title: null, checks: [], checkedAgainst: "" }, by: null, app: null }, deps));
    expect([...store.zips.keys()].some((k) => k.includes(saved.id))).toBe(true);
    expect((await getBuiltPage(ctx, "fern", deps))?.draft?.id).toBe(saved.id);
  });
});

describe("an idea deleted while its page is being saved", () => {
  const sink = { put: async () => {} };
  const checked = { title: null, checks: [], checkedAgainst: "" };
  const kept = () => [db.raw("built_pages", "fern"), store.zips.size];
  const forget = () => forTenant(ctx, db).campaigns.delete("fern");

  it("keeps nothing: not the draft, its files or a new pass, whichever ends last", async () => {
    const pass = made(await passForDraft(ctx, { id: "fern" }, key("k1"), deps));
    const put = store.put.bind(store);
    // The idea goes after the door looked for it, and before the draft is kept.
    vi.spyOn(store, "put").mockImplementationOnce(async (...a) => {
      await put(...a);
      await forget();
    });
    expect(await saveDraft(ctx, "fern", { hash: passHash(pass.pass), page, checked, by: null, app: null }, deps)).toBe("idea_missing");
    expect(kept()).toEqual([undefined, 0]);
    expect(await passForDraft(ctx, { id: "fern" }, key("k1"), deps)).toBe("idea_missing");
    expect(kept()).toEqual([undefined, 0]);
  });

  it.each([
    ["between its files and its record going", "removeAll" as const],
    ["after both went", "voice_themes" as const],
  ])("is cleared by the deletion when the page was saved while it ran, %s", async (_n, when) => {
    await saved();
    const again = vi.fn(saved);
    if (when === "removeAll") {
      const removeAll = store.removeAll.bind(store);
      vi.spyOn(store, "removeAll").mockImplementationOnce(async (o) => {
        await removeAll(o);
        await again();
      });
    } else {
      // Its voice themes are looked for after its page went, and before the idea does.
      beforeFirstRead(db, "voice_themes", again);
    }
    await deleteLaunch(ctx, "fern", { builtPages: store }, db, sink as never);
    expect(again).toHaveBeenCalledTimes(1);
    expect(db.raw("campaigns", "fern")).toBeUndefined();
    expect(kept()).toEqual([undefined, 0]);
  });

  it("is still deleted, with nothing left, when the save clears itself at the same moment, or storage goes down after the idea went", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await saved();
    const removeAll = store.removeAll.bind(store);
    let looks = 0;
    const spy = vi.spyOn(store, "removeAll").mockImplementation(async (o) => {
      await removeAll(o);
      // The first look deletes the page. By the second the save that lost has taken its own away.
      if (++looks === 2) await forTenant(ctx, db).builtPages.deleteWhere([["campaignId", "==", "fern"]]);
      if (looks === 1) db.seed("built_pages", "fern", { tenantId: "ten_a", campaignId: "fern", draft: null });
    });
    await expect(deleteLaunch(ctx, "fern", { builtPages: store }, db, sink as never)).resolves.toMatchObject({ deleted: { campaigns: 1, builtPages: 1 } });
    expect(kept()).toEqual([undefined, 0]);
    spy.mockRestore();

    db.seed("campaigns", "moss", { tenantId: "ten_a", waitlistName: "Moss club", createdAt: T0 });
    store.failIn.add("eu");
    await expect(deleteLaunch(ctx, "moss", { builtPages: store }, db, sink as never)).resolves.toMatchObject({ deleted: { campaigns: 1 } });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("wasn't looked for once more"));
  });

  it("leaves no pass behind when its write was kept, its answer lost, and the idea went", async () => {
    loseNextAnswer(db, forget);
    await expect(passForDraft(ctx, { id: "fern" }, key("k1"), deps)).rejects.toThrow("timed out");
    expect(kept()).toEqual([undefined, 0]);
  });

  it("keeps the draft when the idea can't be read just then", async () => {
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "campaigns") throw new Error("down");
      return FakeFirestore.prototype.collection.call(db, name);
    });
    await saved();
    expect(store.zips.size).toBe(1);
  });
});
