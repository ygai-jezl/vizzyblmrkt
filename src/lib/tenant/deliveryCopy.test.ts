import { describe, expect, it } from "vitest";
import { DeliveryCopySchema } from "@/lib/types/deliveryCopy";
import { DELIVERY_COPY, readDeliveryCopy, writeDeliveryCopy } from "./deliveryCopy";
import { TenantValidationError } from "./errors";
import { FakeFirestore } from "./testing/fakeFirestore";

/** `delivery_copy` (ADR-0038): one control plane document per backend, written in a transaction. */

const A = "a".repeat(40);
const copy = (over: Record<string, unknown> = {}) => DeliveryCopySchema.parse({ commit: A, repo: "acme/yougrow", from: "git", laneRanAt: "2026-12-03T10:00:00.000Z", ...over });

describe("the copy's document", () => {
  it("is none until the lane writes it, then reads back", async () => {
    const db = new FakeFirestore();
    expect(await readDeliveryCopy("local", db)).toBeNull();
    const written = await writeDeliveryCopy("local", (current) => (current ? null : copy()), db);
    expect(written).toMatchObject({ commit: A, provider: "github", switches: {}, seed: {} });
    expect(await readDeliveryCopy("local", db)).toEqual(written);
    expect(db.raw(DELIVERY_COPY, "local")).toMatchObject({ commit: A });
  });

  it("gives the plan what is stored, and writes nothing when the plan says so", async () => {
    const db = new FakeFirestore();
    await writeDeliveryCopy("acme-prod", () => copy(), db);
    const seen: unknown[] = [];
    const kept = await writeDeliveryCopy(
      "acme-prod",
      (current) => {
        seen.push(current?.commit);
        return null;
      },
      db,
    );
    expect(seen).toEqual([A]);
    expect(kept).toMatchObject({ commit: A });
  });

  it("keeps one document per backend", async () => {
    const db = new FakeFirestore();
    await writeDeliveryCopy("acme-dev", () => copy({ branch: "dev" }), db);
    await writeDeliveryCopy("acme-prod", () => copy({ branch: "main" }), db);
    expect((await readDeliveryCopy("acme-dev", db))?.branch).toBe("dev");
    expect((await readDeliveryCopy("acme-prod", db))?.branch).toBe("main");
  });

  it("reads a document it can't parse as none, so the lane starts afresh", async () => {
    const db = new FakeFirestore();
    await db.collection(DELIVERY_COPY).doc("local").set({ commit: "not a commit" });
    expect(await readDeliveryCopy("local", db)).toBeNull();
    expect(await writeDeliveryCopy("local", (current) => (current === null ? copy() : null), db)).toMatchObject({ commit: A });
  });

  it("refuses an id that isn't a backend id or local", async () => {
    const db = new FakeFirestore();
    for (const id of ["", "a/b", "Acme", "-x", "x".repeat(64)]) {
      await expect(readDeliveryCopy(id, db), id).rejects.toThrow(TenantValidationError);
    }
  });

  it("refuses to write a shape it can't keep", async () => {
    const db = new FakeFirestore();
    await expect(writeDeliveryCopy("local", () => ({ ...copy(), commit: "abc" }), db)).rejects.toThrow();
    expect(db.raw(DELIVERY_COPY, "local")).toBeUndefined();
  });
});
