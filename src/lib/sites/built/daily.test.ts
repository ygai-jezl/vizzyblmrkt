import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { ADDRESS_PASS, runAddressPass, tickOf } from "./daily";
import { openPreview } from "./preview";
import { FERN, LUMEN, ORIGIN, World } from "./testing/world";

// Each brand's address is looked at once a day, at a tick of its own, and one brand's trouble stays its own.

let w: World;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  w = new World();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const DAY_MS = ADDRESS_PASS.TICKS * ADDRESS_PASS.TICK_MS;
const START = Math.floor(Date.parse("2026-06-10T00:00:00Z") / DAY_MS) * DAY_MS;
const brands = () => (["ten_fernhill", "ten_lumen"] as const).map((id) => ({ id, ...(w.db.raw("tenants", id) as object) }) as unknown as Tenant);
const run = (tick: number, listTenants = async () => brands()) => runAddressPass({ deadlineMs: START + 2 * DAY_MS }, { ...w.deps, clock: () => START + tick * ADDRESS_PASS.TICK_MS, listTenants });

describe("the daily pass", () => {
  it("looks at each brand once in a day's ticks, and puts right what drifted", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
    w.livePages.hosts.clear();
    let looked = 0;
    for (const tick of [tickOf("ten_fernhill"), tickOf("ten_lumen"), (tickOf("ten_lumen") + 1) % ADDRESS_PASS.TICKS]) looked += (await run(tick)).brands;
    expect(looked).toBe(2);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
    expect(w.livePages.text("lumen", "ride")).toContain("Rides");
  });

  it("takes a suspended brand's pages off its address", async () => {
    await w.live(FERN, "spring", "Spring");
    w.db.raw("tenants", "ten_fernhill")!.status = "suspended";
    expect(await run(tickOf("ten_fernhill"))).toMatchObject({ brands: 1, rebuilt: 1, failed: 0 });
    expect(w.livePages.text("fernhill", "spring")).toBeNull();
  });

  it("looks at a brand with no address too, whose previews nothing else would clear", async () => {
    delete w.db.raw("tenants", "ten_fernhill")!.siteAddress;
    const draft = await w.save(FERN, "spring", "Spring");
    expect(await openPreview(FERN, "spring", { draft, origin: ORIGIN }, w.deps)).toMatchObject({ ok: true });
    expect(await run(tickOf("ten_fernhill"))).toMatchObject({ brands: 1, finished: 1, failed: 0 });
    expect([w.livePages.hosts.size, w.livePages.files.size]).toEqual([0, 0]);
  });

  it("says when it failed for a brand, and does nothing with the switch off or nowhere to publish", async () => {
    await w.live(FERN, "spring", "Spring");
    w.livePages.failing.add("readHost");
    expect(await run(tickOf("ten_fernhill"))).toMatchObject({ brands: 1, failed: 1 });
    const list = vi.fn(async () => brands());
    w.livePages.isReady = false;
    await run(tickOf("ten_fernhill"), list);
    w.livePages.isReady = true;
    vi.stubEnv("SITES_HOSTING_ENABLED", "");
    await run(tickOf("ten_fernhill"), list);
    expect(list).not.toHaveBeenCalled();
  });
});
