import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { putPageTakedown } from "@/lib/tenant";
import { deleteLaunch } from "@/lib/tenant/launchDeletion";
import { __resetPageOriginCache, checkPageRequest } from "../cors";
import { __resetPageKeyCaches, makePageKey } from "../pageKeys";
import { closePreview, openPreview } from "./preview";
import { __resetPreviews } from "./previewOrigin";
import { takeBuiltPageOffline } from "./publish";
import { FERN, LUMEN, ORIGIN, T0, World } from "./testing/world";

// A draft at an address of its own for a day: what may be shown, how it ends, and that a sign up
// from there is a test for that very idea and nothing else.

const DAY = 24 * 60 * 60_000;
let w: World;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  w = new World();
  vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
  __resetPageKeyCaches();
  __resetPageOriginCache();
  __resetPreviews();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const open = async (draft?: string) => openPreview(FERN, "spring", { draft: draft ?? (await w.page(FERN, "spring")).draft!.id, origin: ORIGIN }, w.deps);
async function opened() {
  const r = await open();
  if (!r.ok) throw new Error(r.error);
  return { ...r.value, name: new URL(r.value.url).hostname.split(".")[0]! };
}

describe("opening a preview", () => {
  it("shows the draft at a name nobody can guess, for a day, and leaves what's live alone", async () => {
    await w.live(FERN, "spring", "Live");
    await w.save(FERN, "spring", "Draft");
    const p = await opened();
    expect(p.url).toMatch(/^https:\/\/preview-[a-z2-7]{36}\.pages\.example\.com\/spring\/$/);
    expect(p.expiresAt).toBe(new Date(T0 + DAY).toISOString());
    expect(w.livePages.text(p.name, "spring")).toContain("Draft");
    expect(w.livePages.hosts.get(p.name)!.host).toMatchObject({ tenant: "ten_fernhill", expiresAt: p.expiresAt });
    expect(w.livePages.text("fernhill", "spring")).toContain("Live");
  });

  it("needs no address of the brand's, no waitlist and no privacy link: those are about going live", async () => {
    delete w.db.raw("tenants", "ten_fernhill")!.siteAddress;
    await w.save(FERN, "spring", "Draft", { "index.html": "<title>Only a start</title><h1>Hi</h1>" });
    expect(await open()).toMatchObject({ ok: true });
  });

  it("is refused for a page that asks for details, loads code from elsewhere or sends visitors away", async () => {
    for (const bad of [`<input type="password">`, `<script src="https://cdn.example/a.js"></script>`, `<meta http-equiv="refresh" content="0;url=https://away.example">`]) {
      await w.save(FERN, "spring", "Draft", { "index.html": `<title>x</title>${bad}` });
      expect(await open(), bad).toMatchObject({ ok: false, status: 422, error: "checks_failed" });
    }
    expect(w.livePages.files.size).toBe(0);
  });

  it("is refused for a draft that changed, another brand, a brand that may not host and a page taken down", async () => {
    const draft = await w.save(FERN, "spring", "Draft");
    await w.save(FERN, "spring", "Newer");
    expect(await open(draft)).toMatchObject({ ok: false, error: "draft_changed" });
    expect(await openPreview(LUMEN, "spring", { draft, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, status: 404 });
    w.db.raw("tenants", "ten_fernhill")!.grantedFeatures = [];
    expect(await open()).toMatchObject({ ok: false, error: "not_allowed" });
    w.db.raw("tenants", "ten_fernhill")!.grantedFeatures = ["site_hosting"];
    await putPageTakedown({ tenantId: "ten_fernhill", campaignId: "spring", reason: "scam", reportId: "r1", takenDownAt: "x", takenDownBy: "u" }, w.db);
    expect(await open()).toMatchObject({ ok: false, error: "taken_down" });
    expect(w.livePages.hosts.size).toBe(0);
  });

  it("gives the same one again for the same draft, and a newer draft's takes its place", async () => {
    await w.save(FERN, "spring", "Draft");
    const first = await opened();
    w.nowMs = T0 + 60_000;
    expect(await opened()).toEqual(first);
    // One whose address isn't there, since it never opened or is being closed now, isn't brought back.
    w.livePages.hosts.delete(first.name);
    const again = await opened();
    expect(again.name).not.toBe(first.name);
    expect(w.livePages.text(again.name, "spring")).toContain("Draft");
    w.nowMs = T0 + DAY - 60_000;
    const later = await opened();
    expect(later.name).not.toBe(again.name);
    await w.save(FERN, "spring", "Newer");
    const second = await opened();
    expect([...w.livePages.hosts.keys()]).toEqual([second.name]);
    expect(w.livePages.files.size).toBe(1);
  });

  it("leaves nothing behind when storage fails, or when the page is taken down as it opens", async () => {
    await w.save(FERN, "spring", "Draft");
    w.livePages.failing.add("writeHost");
    await expect(open()).rejects.toThrow("writeHost failed");
    expect([w.livePages.files.size, (await w.page(FERN, "spring")).preview]).toEqual([0, null]);
    w.livePages.failing.clear();
    w.livePages.beforeWrite = () => putPageTakedown({ tenantId: "ten_fernhill", campaignId: "spring", reason: "scam", reportId: "r1", takenDownAt: "x", takenDownBy: "u" }, w.db);
    expect(await open()).toMatchObject({ ok: false, error: "taken_down" });
    expect([w.livePages.files.size, w.livePages.hosts.size]).toEqual([0, 0]);
  });
});

describe("a preview opened while something else goes on", () => {
  const previews = () => [...w.livePages.hosts.keys()].filter((name) => name.startsWith("preview-"));
  const nothing = () => expect([previews(), w.livePages.files.size]).toEqual([[], 0]);
  const gone = () => deleteLaunch(FERN, "spring", { builtPages: w.builtPages, livePages: w.livePages }, w.db, { put: async () => {} });

  it("opens when only the answer of its write was lost, with its files there", async () => {
    await w.save(FERN, "spring", "Draft");
    w.db.answerLost = () => {};
    const p = await opened();
    expect(w.livePages.text(p.name, "spring")).toContain("Draft");
  });

  it("closes the one it was to take the place of when it couldn't open itself", async () => {
    await w.save(FERN, "spring", "Draft");
    await opened();
    await w.save(FERN, "spring", "Newer");
    w.livePages.beforeWrite = async () => {
      throw new Error("storage is slow");
    };
    await expect(open()).rejects.toThrow("storage is slow");
    expect((await w.page(FERN, "spring")).preview).toBeNull();
    nothing();
  });

  it("closes the one it was to take the place of when the record's own answer was lost for good", async () => {
    await w.save(FERN, "spring", "Draft");
    await opened();
    await w.save(FERN, "spring", "Newer");
    const run = w.db.runTransaction.bind(w.db);
    w.db.runTransaction = (async (fn: Parameters<typeof run>[0]) => {
      w.db.runTransaction = run;
      await run(fn);
      throw new Error("unavailable");
    }) as typeof run;
    await expect(open()).rejects.toThrow("unavailable");
    expect((await w.page(FERN, "spring")).preview).toBeNull();
    nothing();
  });

  it("closes again when it was closed, or another was opened, before its address was there", async () => {
    await w.live(FERN, "spring", "Live");
    w.livePages.beforeWrite = () => takeBuiltPageOffline(FERN, "spring", w.deps);
    expect(await open()).toMatchObject({ ok: false, status: 409, error: "preview_conflict" });
    nothing();
    let other: Awaited<ReturnType<typeof open>> | null = null;
    w.livePages.beforeWrite = async () => void (other = await open());
    expect(await open()).toMatchObject({ ok: false, error: "preview_conflict" });
    expect(other).toMatchObject({ ok: true });
    expect(previews()).toHaveLength(1);
    expect(w.livePages.files.size).toBe(1);
  });

  it("closes again when its idea is deleted just before its address is written", async () => {
    await w.save(FERN, "spring", "Draft");
    w.livePages.beforeWrite = gone;
    expect(await open()).toMatchObject({ ok: false, status: 404 });
    nothing();
  });

  it("is closed by the deletion when that ends last, though its record went before it was open", async () => {
    await w.save(FERN, "spring", "Draft");
    // The deletion looked for a preview and found none, then this one opens, then its record goes.
    const remove = w.builtPages.removeAll.bind(w.builtPages);
    let once = true;
    w.builtPages.removeAll = async (owner) => {
      if (once) {
        once = false;
        expect(await open()).toMatchObject({ ok: true });
        expect(previews()).toHaveLength(1);
      }
      return remove(owner);
    };
    await gone();
    nothing();
  });
});

describe("closing it", () => {
  it("is one press, or comes with taking the page offline", async () => {
    await w.live(FERN, "spring", "Live");
    const p = await opened();
    expect(await closePreview(FERN, "spring", w.deps)).toMatchObject({ ok: true });
    expect(w.livePages.hosts.has(p.name)).toBe(false);
    expect(w.livePages.text("fernhill", "spring")).toContain("Live");
    expect(await closePreview(FERN, "spring", w.deps)).toMatchObject({ ok: false, error: "no_preview" });
    await opened();
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    expect(w.livePages.files.size).toBe(0);
    expect([...w.livePages.hosts.keys()]).toEqual(["fernhill"]);
  });
});

describe("a sign up from a preview", () => {
  const KEYS = { spring: "", fern: "" };
  const ask = async (origin: string, idea: "spring" | "fern" = "spring", nowMs = T0) => {
    const r = await checkPageRequest(new Request(`${ORIGIN}/api/waitlist/${idea}/signup?key=${KEYS[idea]}`, { method: "POST", headers: { origin } }), { campaignId: idea, nowMs, db: w.db });
    return r.ok ? { test: r.test, there: r.allowedOrigins.includes(origin) } : r.error;
  };
  beforeEach(async () => {
    await w.save(FERN, "spring", "Draft");
    for (const idea of ["spring", "fern"] as const) {
      w.db.cols.get("launch_page_keys")!.delete(idea);
      const made = await makePageKey(FERN, idea, { db: w.db, nowMs: T0 });
      if ("error" in made) throw new Error(made.error);
      KEYS[idea] = made.key.keyId;
    }
  });

  it("is always a test, for that idea only, while the preview is open", async () => {
    const { url } = await opened();
    const origin = new URL(url).origin;
    expect(await ask(origin)).toEqual({ test: true, there: true });
    expect(await ask(origin, "fern")).toBe("origin_not_verified");
    expect(await ask(origin, "spring", T0 + DAY)).toBe("origin_not_verified");
    expect(await ask("https://preview-aaaa.pages.example.com")).toBe("origin_not_verified");
    // The brand's own address is where real ones come from.
    expect(await ask("https://fernhill.pages.example.com")).toEqual({ test: false, there: true });
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "");
    expect(await ask(origin)).toBe("tests_off");
  });

  it("stops within seconds of the preview closing", async () => {
    const origin = new URL((await opened()).url).origin;
    await ask(origin);
    await closePreview(FERN, "spring", w.deps);
    expect(await ask(origin, "spring", T0 + 10_000)).toBe("origin_not_verified");
  });
});
