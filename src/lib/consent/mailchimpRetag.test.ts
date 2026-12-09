import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { suppressionDocId } from "@/lib/email/suppression";
import { deterministicSignupId } from "@/lib/waitlist/identifiers";
import { retagBrand, retagLine } from "./mailchimpRetag";

/**
 * The re-tag (piece F2, decision 7): the brand's Mailchimp audience brought in line with the record.
 * Mailchimp is a fake: tags (static segments) and their members in memory. Made-up people.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const cfg = { apiKey: "key-us21", serverPrefix: "us21", audienceId: "aud1", source: "shared" as const };
const T0 = "2026-09-01T10:00:00.000Z";
const T1 = "2026-10-01T10:00:00.000Z";

/** Mailchimp's tags: name → members. */
let tags: Map<string, Set<string>>;
let writes: number;
beforeEach(() => {
  tags = new Map();
  writes = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace("/3.0", "");
      const method = init.method ?? "GET";
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      const ids = [...tags.keys()];
      if (path === "/lists/aud1/segments" && method === "GET") return json({ segments: ids.map((name, i) => ({ id: i + 1, name })) });
      if (path === "/lists/aud1/segments" && method === "POST") {
        writes += 1;
        const name = (JSON.parse(init.body ?? "{}") as { name: string }).name;
        tags.set(name, new Set());
        return json({ id: [...tags.keys()].indexOf(name) + 1, name });
      }
      const seg = /^\/lists\/aud1\/segments\/(\d+)(\/members)?$/.exec(path);
      if (seg) {
        const name = ids[Number(seg[1]) - 1]!;
        if (seg[2]) {
          const offset = Number(u.searchParams.get("offset") ?? 0);
          return json({ members: [...tags.get(name)!].slice(offset, offset + 1000).map((email_address) => ({ email_address })) });
        }
        writes += 1;
        const b = JSON.parse(init.body ?? "{}") as { members_to_add?: string[]; members_to_remove?: string[] };
        for (const e of b.members_to_add ?? []) tags.get(name)!.add(e);
        for (const e of b.members_to_remove ?? []) tags.get(name)!.delete(e);
        return json({});
      }
      return json({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const person = (db: FakeFirestore, email: string) => {
  const id = personIdForAddress("ten_A", email)!;
  db.seed("contacts", id, { tenantId: "ten_A", contactKey: email, email, campaigns: [], createdAt: T0 });
  return id;
};
const grant = (db: FakeFirestore, id: string, scope: `idea:${string}`, at = T0) =>
  recordConsent(ctx, { personId: id, purpose: "marketing_email", scope, state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at }, { db });

async function world() {
  const db = new FakeFirestore();
  db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Beta" });
  db.seed("campaigns", "list1", { tenantId: "ten_A", waitlistName: "Updates", linkOnly: true });
  // Ann agreed; Bo agreed then unsubscribed from everything; Cy spam reported (opt-out row only);
  // Di was withdrawn by the team; Ed has a confirmed sign-up the record lost; Fay is on the tag with nothing.
  const ann = person(db, "ann@example.com");
  await grant(db, ann, "idea:camp1");
  const bo = person(db, "bo@example.com");
  await grant(db, bo, "idea:camp1");
  await recordConsent(ctx, { personId: bo, stop: "brand", how: "unsubscribed", source: "one_click", at: T1 }, { db });
  db.seed("email_suppressions", suppressionDocId("ten_A", "cy@example.com"), { tenantId: "ten_A", email: "cy@example.com", normalizedEmail: "cy@example.com", reason: "spam", scope: "all", createdAt: T1 });
  const di = person(db, "di@example.com");
  await grant(db, di, "idea:camp1");
  await recordConsent(ctx, { personId: di, stop: "marketing", how: "withdrawn", source: "hand", at: T1, recordedBy: "u_admin" }, { db });
  person(db, "ed@example.com");
  db.seed("signups", deterministicSignupId("camp1", "ed@example.com"), { tenantId: "ten_A", campaignId: "camp1", email: "ed@example.com", status: "verified_active", createdAt: T0 });
  tags.set("waitlist-camp1", new Set(["ann@example.com", "bo@example.com", "cy@example.com", "ed@example.com", "fay@example.com"]));
  tags.set("waitlist-other", new Set(["bo@example.com"]));
  return db;
}

describe("the Mailchimp re-tag", () => {
  it("dry run: counts what it would change, and changes nothing", async () => {
    const db = await world();
    const c = await retagBrand(ctx, { apply: false, db, config: cfg });
    expect(c).toEqual({ noMailchimp: false, tags: 1, people: 6, stopped: 3, stopTagged: 0, stopToAdd: 3, launchTagsOff: 3, keptConfirmed: 1, failed: 0 });
    expect(writes).toBe(0);
    expect(tags.has("yg-stop-ten_A")).toBe(false);
    expect(db.dump("ontology_events").filter((e) => (e.properties as { source?: string })?.source === "confirm_link" || (e.properties as { source?: string })?.source === "sign_up_form")).toHaveLength(3);
    expect(retagLine(c, false)).not.toContain("@");
  });

  it("apply: tags everyone stopped brand-wide, takes the rest off the launch tag, keeps a confirmed sign-up, and a second run changes nothing", async () => {
    const db = await world();
    const c = await retagBrand(ctx, { apply: true, db, config: cfg });
    expect(c).toMatchObject({ stopToAdd: 3, launchTagsOff: 3, keptConfirmed: 1, failed: 0 });
    expect([...tags.get("yg-stop-ten_A")!].sort()).toEqual(["bo@example.com", "cy@example.com", "di@example.com"]);
    expect([...tags.get("waitlist-camp1")!].sort()).toEqual(["ann@example.com", "ed@example.com"]);
    // Another brand's launch tag is never ours to touch.
    expect([...tags.get("waitlist-other")!]).toEqual(["bo@example.com"]);
    // Ed's agreement was written again from his sign-up.
    const ed = personIdForAddress("ten_A", "ed@example.com")!;
    expect(JSON.stringify(db.raw("contacts", ed)?.consents)).toContain("idea:camp1");
    const before = writes;
    const again = await retagBrand(ctx, { apply: true, db, config: cfg });
    expect(again).toMatchObject({ stopTagged: 3, stopToAdd: 0, launchTagsOff: 0, keptConfirmed: 0 });
    expect(writes).toBe(before);
  });

  it("skips a brand with no Mailchimp, and reads only its own brand's records", async () => {
    const db = await world();
    expect(await retagBrand(ctx, { apply: true, db, config: null })).toMatchObject({ noMailchimp: true });
    const other: TenantContext = { ...ctx, tenantId: "ten_B" };
    const c = await retagBrand(other, { apply: false, db, config: cfg });
    expect(c).toMatchObject({ tags: 0, stopped: 0, people: 0 });
  });
});
