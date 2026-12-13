import { describe, it, expect } from "vitest";
import {
  ViewBeaconSchema,
  classifyUa,
  referrerHost,
  buildWidgetViewRow,
  clientIp,
  isIpLiteral,
  rateLimitExceeded,
  fixedWindowExceeded,
  recallCampaignExists,
  rememberCampaignExists,
  normalizePageUrl,
  pageKeyOf,
  readBeaconBody,
  beaconJson,
} from "./viewIngest";

describe("ViewBeaconSchema", () => {
  it("rejects unknown fields (strict) and a missing campaignId", () => {
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1", evil: 1 }).success).toBe(false);
    expect(ViewBeaconSchema.safeParse({ t: "x" }).success).toBe(false);
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1" }).success).toBe(true);
  });

  it("rejects unknown utm sub-fields (strict)", () => {
    expect(
      ViewBeaconSchema.safeParse({ campaignId: "c1", utm: { source: "x", junk: 1 } }).success,
    ).toBe(false);
  });
});

describe("classifyUa", () => {
  it("treats crawlers, unfurlers, HTTP libs and a missing UA as bots", () => {
    expect(classifyUa(undefined)).toBe("bot");
    expect(classifyUa("")).toBe("bot");
    expect(classifyUa("Googlebot/2.1 (+http://www.google.com/bot.html)")).toBe("bot");
    expect(classifyUa("facebookexternalhit/1.1")).toBe("bot");
    expect(classifyUa("python-requests/2.31")).toBe("bot");
    expect(classifyUa("curl/8.4.0")).toBe("bot");
  });
  it("recognises a real browser", () => {
    expect(
      classifyUa(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      ),
    ).toBe("browser");
  });
  it("treats an unrecognised agent as unknown", () => {
    expect(classifyUa("SomeRandomAgent/1.0")).toBe("unknown");
  });
});

describe("referrerHost", () => {
  it("reduces a URL to its lowercase host — no path, query, or PII", () => {
    expect(referrerHost("https://News.YCombinator.com/item?id=1&user=alice")).toBe(
      "news.ycombinator.com",
    );
  });
  it("returns null for empty/invalid input", () => {
    expect(referrerHost(undefined)).toBeNull();
    expect(referrerHost("")).toBeNull();
    expect(referrerHost("not a url")).toBeNull();
  });
});

describe("buildWidgetViewRow", () => {
  const browser = new Headers({ "user-agent": "Mozilla/5.0 Chrome/120 Safari/537.36" });
  const input = ViewBeaconSchema.parse({
    campaignId: "c1",
    t: "ten_ATTACKER", // a body-supplied tenant must NEVER become identity
    ref: "https://blog.example.com/some/post?secret=1",
    utm: { source: "twitter", medium: "cpc" },
  });

  it("builds a PII-free row keyed to the SERVER tenant/campaign", () => {
    const row = buildWidgetViewRow(input, browser, "ten_REAL", "c1");
    expect(row.tenant_id).toBe("ten_REAL"); // not input.t
    expect(row.campaign_id).toBe("c1");
    expect(row.referrer_host).toBe("blog.example.com"); // host only, no path/query
    expect(row.utm_source).toBe("twitter");
    expect(row.utm_medium).toBe("cpc");
    expect(row.utm_term).toBeNull();
    expect(row.ua_class).toBe("browser");
    expect(row.is_bot).toBe(false);
    expect(row.event_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(row.ingest_day).toBe(row.event_ts.slice(0, 10));
    // The schema carries NO IP / email / cookie / raw-UA / full-URL field.
    const keys = Object.keys(row);
    for (const banned of ["ip", "email", "cookie", "user_agent", "ua", "referrer_url"]) {
      expect(keys).not.toContain(banned);
    }
  });

  it("flags an unrecognised agent as a bot in the row", () => {
    const row = buildWidgetViewRow(input, new Headers({ "user-agent": "weird/1" }), "t", "c1");
    expect(row.ua_class).toBe("unknown");
    expect(row.is_bot).toBe(true);
  });

  it("classifies the CLIENT-supplied UA, not the edge-rewritten request header", () => {
    // App Hosting rewrites the request User-Agent to "Google" at the origin, so a
    // real browser would be misclassified from the header. The body UA wins.
    const edgeHeader = new Headers({ "user-agent": "Google" });
    const withUa = ViewBeaconSchema.parse({
      campaignId: "c1",
      ua: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
    });
    const row = buildWidgetViewRow(withUa, edgeHeader, "t", "c1");
    expect(row.ua_class).toBe("browser");
    expect(row.is_bot).toBe(false);
  });
});

describe("clientIp / isIpLiteral", () => {
  it("returns the first VALID ip literal and folds spoofed junk to one bucket", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }))).toBe("9.9.9.9");
    expect(clientIp(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientIp(new Headers())).toBe("unknown");
    // Non-IP garbage (per-request randomised to mint fresh buckets) → "unknown".
    expect(clientIp(new Headers({ "x-forwarded-for": "not-an-ip-xyz" }))).toBe("unknown");
    // Skips a junk first hop and uses the first valid literal.
    expect(clientIp(new Headers({ "x-forwarded-for": "junk, 1.2.3.4" }))).toBe("1.2.3.4");
  });
  it("validates IPv4/IPv6 literals", () => {
    expect(isIpLiteral("1.2.3.4")).toBe(true);
    expect(isIpLiteral("999.1.1.1")).toBe(false);
    expect(isIpLiteral("2001:db8::1")).toBe(true);
    expect(isIpLiteral("hello")).toBe(false);
  });
});

describe("rateLimitExceeded / fixedWindowExceeded", () => {
  it("allows up to the cap, then drops, then resets after the window", () => {
    const key = `1.2.3.4:t:c-${Math.random()}`;
    const t0 = 1_000_000;
    let dropped = 0;
    for (let i = 0; i < 35; i += 1) if (rateLimitExceeded(key, t0)) dropped += 1;
    expect(dropped).toBe(5); // 30 allowed, 5 over the per-minute cap
    // A new window resets the counter.
    expect(rateLimitExceeded(key, t0 + 61_000)).toBe(false);
  });

  it("honours a caller-supplied ceiling (coarse + miss budgets)", () => {
    const key = `miss:tenant-${Math.random()}`;
    const t0 = 2_000_000;
    let dropped = 0;
    for (let i = 0; i < 6; i += 1) if (fixedWindowExceeded(key, t0, 3)) dropped += 1;
    expect(dropped).toBe(3); // 3 allowed, 3 over
  });
});

describe("campaign existence cache", () => {
  it("recalls positive AND negative answers within the TTL, expires after", () => {
    const key = `t:camp-${Math.random()}`;
    const now = 5_000_000;
    expect(recallCampaignExists(key, now)).toBeUndefined();
    rememberCampaignExists(key, false, now); // negative cache (forged-id spam)
    expect(recallCampaignExists(key, now + 1000)).toBe(false);
    expect(recallCampaignExists(key, now + 6 * 60_000)).toBeUndefined(); // expired
  });
});

describe("a visit's page (SITES_VISITS_ENABLED)", () => {
  it("takes the page's address and which page sent it, but never a page kind the beacon can't send", () => {
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1", page: "https://x.example/a", kind: "hosted" }).success).toBe(true);
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1", kind: "embed" }).success).toBe(true);
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1", kind: "page" }).success).toBe(false);
    expect(ViewBeaconSchema.safeParse({ campaignId: "c1", page: "x".repeat(2001) }).success).toBe(false);
  });

  it("keeps only the origin and path of a page's address", () => {
    expect(normalizePageUrl("https://Fernhill.Example/plants/?email=a@example.com#top")).toBe("https://fernhill.example/plants/");
    expect(normalizePageUrl("http://127.0.0.1:5501/index.html?x=1")).toBe("http://127.0.0.1:5501/index.html");
    expect(normalizePageUrl("https://fernhill.example")).toBe("https://fernhill.example/");
    expect(normalizePageUrl("javascript:alert(1)")).toBeNull();
    expect(normalizePageUrl("ftp://fernhill.example/x")).toBeNull();
    expect(normalizePageUrl("not a url")).toBeNull();
    expect(normalizePageUrl("")).toBeNull();
    expect(normalizePageUrl(`https://fernhill.example/${"a".repeat(600)}`)).toBeNull();
  });

  it("gives each page a short stable key", () => {
    const a = pageKeyOf("https://fernhill.example/plants/");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(pageKeyOf("https://fernhill.example/plants/")).toBe(a);
    expect(pageKeyOf("https://fernhill.example/pots/")).not.toBe(a);
  });

  it("adds a visit's page and source to the row only when given", () => {
    const headers = new Headers({ "user-agent": "Mozilla/5.0 Chrome/120 Safari/537.36" });
    const plain = buildWidgetViewRow({ ref: "https://www.google.com/" }, headers, "ten_a", "c1");
    expect("page_kind" in plain).toBe(false);
    const visit = buildWidgetViewRow({ ref: "https://www.google.com/" }, headers, "ten_a", "c1", {
      page_url: "https://fernhill.example/",
      page_kind: "page",
      source: "search",
    });
    expect(visit).toMatchObject({ referrer_host: "www.google.com", page_url: "https://fernhill.example/", page_kind: "page", source: "search" });
  });
});

describe("readBeaconBody", () => {
  const streamOf = (text: string, chunks = 4) => {
    const bytes = new TextEncoder().encode(text);
    const size = Math.ceil(bytes.length / chunks);
    return new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
        c.close();
      },
    });
  };
  const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("https://app.example/api/sites/visit", { method: "POST", body, headers, duplex: "half" } as RequestInit);

  it("reads a small body, as text and as JSON", async () => {
    const text = await readBeaconBody(post(JSON.stringify({ page: "https://fernhill.example/" })));
    expect(beaconJson(text)).toEqual({ page: "https://fernhill.example/" });
    expect(beaconJson("not json")).toBeNull();
    expect(beaconJson(null)).toBeNull();
  });

  it("drops a body past the cap, even one sent without a length", async () => {
    expect(await readBeaconBody(post(streamOf("x".repeat(5000))))).toBeNull();
    expect(await readBeaconBody(post("y", { "content-length": "9999" }))).toBeNull();
    expect(await readBeaconBody(post(streamOf("z".repeat(4096))))).toBe("z".repeat(4096));
  });
});
