import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { Contact } from "@/lib/types/contact";
import type { Tenant } from "@/lib/types/tenant";
import { draftNewPerson } from "@/lib/audience/personDrafts";
import { markNeedsSync, personIdOf, syncPerson } from "@/lib/audience/personSync";
import { enrolUser, enrolmentDocId } from "./enrol";
import { processEnrolment, runLifecycleTick } from "./runner";
import { CONNECTION_ID, T0, TENANT_ID, contextStub, ctx, productContext, publishOnboarding, seedUser, seedWorld, sendStub, system } from "./testing/fixtures";
import { enqueueConnectionWebhook } from "./webhooksOut";

/**
 * A stopped brand on the lifecycle tick (Work task 81): its journeys stand still, and what it owes
 * people goes on. The same world runs once stopped and once open, so what holds still is the stop.
 */

const MIN = 60_000;
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(() => {
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  vi.stubEnv("LIFECYCLE_MODE_CEILING", "live");
  vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

/** A user whose welcome is due, a queued notice, a person who owes a sync after an erase, and an old draft. */
async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  const alex = seedUser(db, "alex");
  const { journey, version } = await publishOnboarding(db, { mode: "test", testUserIds: [alex.externalUserId] });
  const signedUp = T0 - 15 * MIN;
  await enrolUser(system, { journey, version, user: alex, source: "trigger", anchorAt: iso(signedUp) }, { db, nowMs: signedUp });
  await enqueueConnectionWebhook(ctx, { connectionId: CONNECTION_ID, type: "email_preferences.updated", data: { userId: "alex" }, dedupeKey: "optout-alex" }, db, T0 - MIN);
  // Erased in the product, with the sync that takes them out of People still owed.
  const gone = seedUser(db, "gone");
  await syncPerson(ctx, "gone@customer.test", { db, nowMs: T0 - DAY });
  db.seed("product_users", gone.id, { ...db.raw("product_users", gone.id), status: "deleted", email: null, emailNormalized: null });
  await markNeedsSync(ctx, "gone@customer.test", db);
  await draftNewPerson({ ...ctx, source: "agent" }, { email: "lee.park@example.com", firstName: "Lee" }, { db, nowMs: T0 - 8 * DAY });

  const sends = sendStub();
  const notices: string[] = [];
  // Its first step, just after sign-up, waits for the welcome's 15 minutes: due at T0.
  const fetchContext = contextStub(() => productContext()).fetchContext;
  await processEnrolment(system, enrolmentDocId(journey.id, alex.id), { db, now: () => signedUp, send: sends.send, fetchContext });
  const tick = (status: Tenant["status"]) =>
    runLifecycleTick(
      {
        db,
        now: () => T0,
        listTenants: async () => [{ id: TENANT_ID, region: "eu", status } as Tenant],
        send: sends.send,
        fetchContext,
        sendWebhook: (async (_c: unknown, event: { type: string }) => {
          notices.push(event.type);
          return { ok: true as const, status: 200 };
        }) as never,
      },
      { product: true, waitlist: true },
    );
  const enrolment = async () => (await forTenant(system, db).lifecycleEnrolments.getById(enrolmentDocId(journey.id, alex.id)))!;
  const person = (key: string) => db.raw("contacts", personIdOf(TENANT_ID, key)) as Contact | undefined;
  return { db, tick, sent: sends.sent, notices, enrolment, person };
}

describe("a stopped brand on the lifecycle tick", () => {
  it("moves no journey and emails nobody", async () => {
    const w = await world();
    const before = await w.enrolment();
    const r = await w.tick("suspended");
    expect(r).toMatchObject({ tenants: 0, outcomes: {}, drafts: { prepared: 0, fallback: 0, superseded: 0 }, waitlist: { due: 0 } });
    expect(w.sent).toEqual([]);
    expect(await w.enrolment()).toEqual(before);
    // The same brand open: the welcome that was due goes.
    await w.tick("active");
    expect(w.sent).toHaveLength(1);
  });

  it("still tells its app who unsubscribed, takes an erased person out of People and clears typed details", async () => {
    const w = await world();
    expect(w.person("gone@customer.test")).toBeDefined();
    expect(JSON.stringify(w.db.dump("agent_actions"))).toContain("lee.park@example.com");
    const r = await w.tick("suspended");
    expect(r).toMatchObject({ webhooks: { delivered: 1, failed: 0 }, people: { synced: 1, checked: 0, failed: 0 }, expiredActions: 1 });
    expect(w.notices).toEqual(["email_preferences.updated"]);
    expect(w.person("gone@customer.test")).toBeUndefined();
    expect(JSON.stringify(w.db.dump("agent_actions"))).not.toContain("lee.park@example.com");
  });

  it("does each part even when the one before it fails", async () => {
    const w = await world();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = w.db.collection.bind(w.db);
    vi.spyOn(w.db, "collection").mockImplementation((name: string) => {
      if (name === "lifecycle_webhooks" || name === "contacts") throw new Error("region_down");
      return real(name);
    });
    expect(await w.tick("suspended")).toMatchObject({ webhooks: { delivered: 0 }, people: { synced: 0 }, expiredActions: 1 });
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("stopped brand"))).toHaveLength(2);
    warn.mockRestore();
  });
});
