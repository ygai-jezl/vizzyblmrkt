import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addWebhook, deleteWebhook, getAudience, listAudiences, listWebhooks, readAudience, tagSizes } from "./client";

// getAudience is the proof a key can read an audience: one GET on that list, Basic auth.
const fetchMock = vi.fn();
const cfg = { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123" };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("getAudience", () => {
  it("reads the one list on the key's data centre, with Basic auth", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "abc123" }), { status: 200 }));
    const res = await getAudience(cfg);
    expect(res).toEqual({ ok: true, data: { id: "abc123" } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://us21.api.mailchimp.com/3.0/lists/abc123?fields=id");
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("key:made-up-test-key-us21").toString("base64")}`);
    expect(init.body).toBeUndefined();
  });

  it("escapes the audience id in the path", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "x" }), { status: 200 }));
    await getAudience({ ...cfg, audienceId: "../campaigns" });
    expect(fetchMock.mock.calls[0]![0]).toBe("https://us21.api.mailchimp.com/3.0/lists/..%2Fcampaigns?fields=id");
  });

  it("says not ok with the status on a 404", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ title: "Resource Not Found" }), { status: 404 }));
    expect(await getAudience(cfg)).toEqual({ ok: false, reason: "Resource Not Found", status: 404 });
  });

  it("says timeout when Mailchimp doesn't answer", async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect(await getAudience(cfg)).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("the host the key goes to", () => {
  it.each(["example.test#", "example.test/", "us21.example.test", ""])(
    "never calls out with server prefix %j",
    async (serverPrefix) => {
      const res = await getAudience({ ...cfg, serverPrefix });
      expect(res).toEqual({ ok: false, reason: "invalid_server_prefix" });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("tagSizes", () => {
  const shared = { ...cfg, source: "shared" as const };
  const page = (segments: unknown[]) => new Response(JSON.stringify({ segments }), { status: 200 });

  it("counts each named tag in one walk, 0 for a tag the audience doesn't have", async () => {
    fetchMock.mockResolvedValueOnce(page([{ name: "weekly-cmp_1", member_count: 12 }, { name: "other", member_count: 99 }]));
    expect(await tagSizes(shared, ["weekly-cmp_1", "weekly-cmp_2"])).toEqual({ ok: true, sizes: { "weekly-cmp_1": 12, "weekly-cmp_2": 0 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://us21.api.mailchimp.com/3.0/lists/abc123/segments?type=static&count=1000&offset=0&fields=segments.name,segments.member_count");
  });

  it("walks the next page while names are still missing", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ name: `tag-${i}`, member_count: 1 }));
    fetchMock.mockResolvedValueOnce(page(full)).mockResolvedValueOnce(page([{ name: "weekly-cmp_2", member_count: 3 }]));
    expect(await tagSizes(shared, ["weekly-cmp_2"])).toEqual({ ok: true, sizes: { "weekly-cmp_2": 3 } });
    expect(fetchMock.mock.calls[1]![0]).toContain("offset=1000");
  });

  it("asks nothing with no names, and says why when Mailchimp can't be read", async () => {
    expect(await tagSizes(shared, [])).toEqual({ ok: true, sizes: {} });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ title: "API Key Invalid" }), { status: 401 }));
    expect(await tagSizes(shared, ["weekly-cmp_1"])).toEqual({ ok: false, reason: "API Key Invalid" });
  });
});

describe("the brand's own account on Settings › Connections", () => {
  const own = { ...cfg, source: "tenant" as const };
  const answer = (body: unknown, status = 200) => fetchMock.mockResolvedValue(status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status }));

  it("lists a key's audiences by name and size, every one in a call", async () => {
    answer({ lists: [{ id: "a1", name: "Bike shop news", stats: { member_count: 1204 } }, { id: "a2", name: " " }, { name: "No id" }] });
    expect(await listAudiences({ apiKey: own.apiKey, serverPrefix: "us21" })).toEqual({
      ok: true,
      data: [
        { id: "a1", name: "Bike shop news", people: 1204 },
        { id: "a2", name: "a2", people: 0 },
      ],
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("https://us21.api.mailchimp.com/3.0/lists?count=1000&fields=lists.id,lists.name,lists.stats.member_count");
  });

  it("never sends the key anywhere but a Mailchimp data centre", async () => {
    expect(await listAudiences({ apiKey: own.apiKey, serverPrefix: "evil.example.com/" })).toMatchObject({ ok: false, reason: "invalid_server_prefix" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads one audience's name and size, or why it can't", async () => {
    answer({ id: "abc123", name: "Bike shop news", stats: { member_count: 7 } });
    expect(await readAudience(own)).toEqual({ ok: true, data: { id: "abc123", name: "Bike shop news", people: 7 } });
    answer({ title: "API Key Invalid" }, 401);
    expect(await readAudience(own)).toEqual({ ok: false, reason: "API Key Invalid", status: 401 });
  });

  it("asks for unsubscribes and hard bounces only, by a person or in Mailchimp, never YouGrow's own changes", async () => {
    answer({ id: "wh1" });
    expect(await addWebhook(own, "https://app.example.com/hook")).toMatchObject({ ok: true, data: { id: "wh1" } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect([init.method, url]).toEqual(["POST", "https://us21.api.mailchimp.com/3.0/lists/abc123/webhooks"]);
    expect(JSON.parse(init.body)).toEqual({
      url: "https://app.example.com/hook",
      events: { subscribe: false, unsubscribe: true, profile: false, cleaned: true, upemail: false, campaign: false },
      sources: { user: true, admin: true, api: false },
    });
  });

  it("lists and deletes an audience's webhooks", async () => {
    answer({ webhooks: [{ id: "wh1", url: "https://app.example.com/hook" }] });
    expect(await listWebhooks(own)).toEqual({ ok: true, data: [{ id: "wh1", url: "https://app.example.com/hook" }] });
    answer(null, 204);
    expect(await deleteWebhook(own, "wh1")).toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[1]![0]).toBe("https://us21.api.mailchimp.com/3.0/lists/abc123/webhooks/wh1");
    expect(fetchMock.mock.calls[1]![1].method).toBe("DELETE");
  });
});
