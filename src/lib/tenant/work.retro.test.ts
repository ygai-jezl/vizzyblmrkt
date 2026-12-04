import { beforeEach, describe, expect, it } from "vitest";
import { retroEntry } from "@/lib/loops/retro/testing/entry";
import type { Region } from "@/lib/types/tenant";
import { ORG, OTHER_ORG } from "@/lib/work/testing/fixtures";
import type { WorkLogRowOf } from "@/lib/work/types";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { FakeFirestore } from "./testing/fakeFirestore";
import { appendRetroRow, getWorkLogRow, listWorkLog, RETRO_LOG_TOOL, retroRowId, WORK_LOG, type WorkStores } from "./work";

/**
 * The weekly retro's entry in Work's Log (learning loops step 6): written by the system alone,
 * once per organisation and week, by an id worked out from the two, and read whole only by id.
 * Made up: Lumen's Work.
 */

let us: FakeFirestore;
let eu: FakeFirestore;
let stores: WorkStores;

beforeEach(() => {
  us = new FakeFirestore();
  eu = new FakeFirestore();
  const asia = new FakeFirestore();
  stores = { regionDb: (r: Region) => (r === "eu" ? eu : r === "us" ? us : asia), controlDb: new FakeFirestore() };
});

const WEEK = "2027-W18";
function row(over: Partial<WorkLogRowOf<"retro">> = {}): WorkLogRowOf<"retro"> {
  return {
    id: retroRowId(ORG, WEEK),
    organisationId: ORG,
    brandId: null,
    region: "us",
    day: "2027-05-11",
    at: "2027-05-11T12:04:00.000Z",
    source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null },
    kind: "retro",
    retro: retroEntry({ week: WEEK }),
    ...over,
  };
}

describe("the retro's entry id", () => {
  it("is one per organisation and week, shaped as any log row's", () => {
    expect(retroRowId(ORG, WEEK)).toMatch(/^wl_[0-9a-f]{24}$/);
    expect(retroRowId(ORG, WEEK)).toBe(retroRowId(ORG, WEEK));
    expect(retroRowId(ORG, WEEK)).not.toBe(retroRowId(ORG, "2027-W19"));
    expect(retroRowId(ORG, WEEK)).not.toBe(retroRowId(OTHER_ORG, WEEK));
  });
});

describe("appendRetroRow", () => {
  it("writes the entry once, by its id, and finds it written on a second try", async () => {
    expect((await appendRetroRow(row(), stores)).written).toBe(true);
    expect((await appendRetroRow(row({ at: "2027-05-11T13:04:00.000Z" }), stores)).written).toBe(false);
    expect(us.dump(WORK_LOG)).toHaveLength(1);
    expect(us.raw(WORK_LOG, retroRowId(ORG, WEEK))).toMatchObject({ at: "2027-05-11T12:04:00.000Z", kind: "retro", brandId: null });
    expect(us.raw(WORK_LOG, retroRowId(ORG, WEEK))).not.toHaveProperty("ttlAt");
  });

  it("is the system's alone, about no brand, under its own id, and never over another organisation's row", async () => {
    await expect(appendRetroRow(row({ source: { who: { kind: "person", id: "uid_nina" }, tool: RETRO_LOG_TOOL, session: null } }), stores)).rejects.toThrow(TenantValidationError);
    await expect(appendRetroRow(row({ brandId: "ten_lumen" } as never), stores)).rejects.toThrow(TenantValidationError);
    await expect(appendRetroRow(row({ id: retroRowId(ORG, "2027-W17") }), stores)).rejects.toThrow(TenantValidationError);
    await expect(appendRetroRow(row({ retro: undefined }), stores)).rejects.toThrow(TenantValidationError);
    us.seed(WORK_LOG, retroRowId(ORG, WEEK), { organisationId: OTHER_ORG });
    await expect(appendRetroRow(row(), stores)).rejects.toThrow(TenantIsolationError);
  });
});

describe("reading the entry", () => {
  it("loads its body by id, in its region and organisation only, while the Log's read leaves it out", async () => {
    await appendRetroRow(row(), stores);
    const whole = await getWorkLogRow(ORG, retroRowId(ORG, WEEK), "us", stores);
    expect(whole?.kind === "retro" && whole.retro?.week).toBe(WEEK);
    expect(await getWorkLogRow(OTHER_ORG, retroRowId(ORG, WEEK), "us", stores)).toBeNull();
    expect(await getWorkLogRow(ORG, retroRowId(ORG, WEEK), "eu", stores)).toBeNull();
    expect(await getWorkLogRow(ORG, "not an id", "us", stores)).toBeNull();
    const lean = await listWorkLog(ORG, { from: "2027-05-11T00:00:00.000Z", to: "2027-05-12T00:00:00.000Z" }, stores);
    expect(lean.rows).toHaveLength(1);
    expect(lean.rows[0]).not.toHaveProperty("retro");
  });
});
