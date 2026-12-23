import { describe, expect, it, vi } from "vitest";
import { newsletterTag, syncNewsletterTag, type AudienceClient } from "./audience";

const CFG = { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "shared" as const };

/** A made-up Mailchimp audience: tags by name, each with its members. */
function fakeClient(tags: Record<string, string[]>, opts: { unreadable?: string; changeFails?: boolean } = {}) {
  const ids = new Map<string, number>();
  const members = new Map<number, Set<string>>();
  let next = 1;
  for (const [name, emails] of Object.entries(tags)) {
    ids.set(name, next);
    members.set(next, new Set(emails));
    next += 1;
  }
  const changes: Array<{ add: readonly string[]; remove: readonly string[] }> = [];
  const client: AudienceClient = {
    lookupTagSegment: vi.fn(async (_cfg, name: string) => (name === opts.unreadable ? { ok: false as const, reason: "down" } : { ok: true as const, id: ids.get(name) ?? null })),
    segmentMembers: vi.fn(async (_cfg, id: number) => ({ ok: true, data: [...(members.get(id) ?? [])] })),
    ensureTagSegment: vi.fn(async (_cfg, name: string) => {
      if (!ids.has(name)) {
        ids.set(name, next);
        members.set(next, new Set());
        next += 1;
      }
      return { ok: true, data: ids.get(name)! };
    }),
    changeSegmentMembers: vi.fn(async (_cfg, id: number, change: { add?: readonly string[]; remove?: readonly string[] }) => {
      if (opts.changeFails) return { ok: false, reason: "down" };
      changes.push({ add: change.add ?? [], remove: change.remove ?? [] });
      for (const e of change.add ?? []) members.get(id)!.add(e);
      for (const e of change.remove ?? []) members.get(id)!.delete(e);
      return { ok: true };
    }),
  };
  const on = (name: string) => [...(members.get(ids.get(name) ?? -1) ?? [])].sort();
  return { client, changes, on };
}

describe("the newsletter's audience", () => {
  it("is everyone on any ticked weekly list, each once", async () => {
    const f = fakeClient({ "weekly-cmp_a": ["ann@example.com", "bo@example.com"], "weekly-cmp_b": ["BO@example.com", "cy@example.com"], "weekly-cmp_c": ["dee@example.com"] });
    const r = await syncNewsletterTag(CFG, "ten_A", ["cmp_a", "cmp_b"], f.client);
    expect(r).toMatchObject({ ok: true, people: 3, added: 3, removed: 0 });
    expect(f.on(newsletterTag("ten_A"))).toEqual(["ann@example.com", "bo@example.com", "cy@example.com"]);
  });

  it("takes off people no longer on any ticked list, and changes nothing when nothing changed", async () => {
    const f = fakeClient({ "weekly-cmp_a": ["ann@example.com"], "newsletter-ten_A": ["ann@example.com", "old@example.com"] });
    expect(await syncNewsletterTag(CFG, "ten_A", ["cmp_a"], f.client)).toMatchObject({ ok: true, people: 1, added: 0, removed: 1 });
    expect(f.on("newsletter-ten_A")).toEqual(["ann@example.com"]);
    await syncNewsletterTag(CFG, "ten_A", ["cmp_a"], f.client);
    expect(f.changes).toHaveLength(1);
  });

  it("refuses with nothing ticked, or nobody on the ticked lists yet", async () => {
    const f = fakeClient({ "weekly-cmp_a": [] });
    expect(await syncNewsletterTag(CFG, "ten_A", [], f.client)).toEqual({ ok: false, reason: "no_lists" });
    expect(await syncNewsletterTag(CFG, "ten_A", ["cmp_a", "cmp_new"], f.client)).toEqual({ ok: false, reason: "nobody" });
    expect(f.client.ensureTagSegment).not.toHaveBeenCalled();
  });

  it("changes nothing when a list can't be read, and says so when Mailchimp refuses the change", async () => {
    const f = fakeClient({ "weekly-cmp_a": ["ann@example.com"], "newsletter-ten_A": ["bo@example.com"] }, { unreadable: "weekly-cmp_b" });
    expect(await syncNewsletterTag(CFG, "ten_A", ["cmp_a", "cmp_b"], f.client)).toEqual({ ok: false, reason: "unreadable" });
    expect(f.on("newsletter-ten_A")).toEqual(["bo@example.com"]);
    const g = fakeClient({ "weekly-cmp_a": ["ann@example.com"] }, { changeFails: true });
    expect(await syncNewsletterTag(CFG, "ten_A", ["cmp_a"], g.client)).toEqual({ ok: false, reason: "unreadable" });
  });

  it("keeps each brand's tag apart", async () => {
    expect(newsletterTag("ten_A")).toBe("newsletter-ten_A");
    expect(newsletterTag("ten_B")).not.toBe(newsletterTag("ten_A"));
  });
});
