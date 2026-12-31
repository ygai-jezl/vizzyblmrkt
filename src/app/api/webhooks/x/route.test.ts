import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";

// X's deliveries for a brand that is running, stopped, started again or gone. Made-up brands,
// accounts and people only.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { POST } = await import("./route");

const SECRET = "test-consumer-secret";
let db: FakeFirestore;
let n = 0;

/** One reply to the brand's account, signed as X signs it. */
function reply(account = "900"): Request {
  n += 1;
  const body = JSON.stringify({ for_user_id: account, tweet_create_events: [{ id_str: `t${n}`, text: "Does it work offline?", in_reply_to_status_id_str: "55", user: { id_str: "77", screen_name: "sam_test", name: "Sam" } }] });
  const signature = `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("base64")}`;
  return new Request("https://mk.test/api/webhooks/x", { method: "POST", headers: { "x-twitter-webhooks-signature": signature }, body });
}
const kept = () => [db.dump("social_events").length, db.dump("social_engaged").length];

beforeEach(() => {
  vi.stubEnv("X_WEBHOOK_CONSUMER_SECRET", SECRET);
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_a");
  db.seed("social_subscriptions", "x:900", { platform: "x", userId: "900", tenantId: "ten_a", region: "us" });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/webhooks/x", () => {
  it("keeps what people say to a running brand, and nothing once it is stopped, until it is started again", async () => {
    expect(await (await POST(reply())).json()).toEqual({ ok: true, recorded: 1, skipped: 0 });
    expect(kept()).toEqual([1, 1]);

    setStopped(db, "ten_a", true);
    const stopped = await POST(reply());
    // Taken as delivered, so X doesn't send it again.
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toEqual({ ok: true, recorded: 0, skipped: 1, reason: "brand_stopped" });
    expect(kept()).toEqual([1, 1]);
    expect(db.dump("social_engaged")[0]).toMatchObject({ engagementCount: 1 });

    setStopped(db, "ten_a", false);
    expect(await (await POST(reply())).json()).toEqual({ ok: true, recorded: 1, skipped: 0 });
    expect(kept()).toEqual([2, 1]);
  });

  it("keeps nothing for a brand that is gone, whose account X still sends for", async () => {
    db.seed("social_subscriptions", "x:901", { platform: "x", userId: "901", tenantId: "ten_gone", region: "us" });
    expect(await (await POST(reply("901"))).json()).toMatchObject({ ok: true, recorded: 0, reason: "brand_stopped" });
    expect(kept()).toEqual([0, 0]);
  });

  it("fails when the brand can't be read, so X sends it again, and keeps nothing on a guess", async () => {
    db.getFails = (collection) => collection === "tenants";
    await expect(POST(reply())).rejects.toThrow("UNAVAILABLE");
    expect(kept()).toEqual([0, 0]);
  });
});
