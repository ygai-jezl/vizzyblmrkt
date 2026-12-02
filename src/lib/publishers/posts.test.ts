import { describe, expect, it } from "vitest";
import { PUBLISHER_LIMITS } from "@/lib/types/publisher";
import { isNewsSitemap, parseNewsSitemap } from "./newsSitemap";
import { parseWordpressPosts, wordpressPostsUrl } from "./history";
import { commonFeedUrls, feedLinks, rankFeedLinks } from "./find";
import { addToRing, countedDay, dayDocId, daysBefore, lastDays, monthDays, postHash } from "./posts";

const NOW = Date.parse("2026-12-02T12:00:00Z");

describe("a publisher's posts", () => {
  it("keys a post by its normalised address, the same with or without tracking, slash or http", () => {
    const h = postHash("https://www.health-desk.example/running/knees");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(postHash("http://www.health-desk.example/running/knees/?utm_source=rss")).toBe(h);
    expect(postHash("https://www.health-desk.example/running/hips")).not.toBe(h);
  });

  it("keeps the newest 2,000 in the ring, new first and each once", () => {
    const old = Array.from({ length: PUBLISHER_LIMITS.RING }, (_, i) => i.toString(16).padStart(16, "0"));
    const fresh = ["ffffffffffffff01", "ffffffffffffff02", old[5]!];
    const ring = addToRing(old, fresh);
    expect(ring).toHaveLength(PUBLISHER_LIMITS.RING);
    expect(ring.slice(0, 3)).toEqual(fresh);
    expect(new Set(ring).size).toBe(ring.length);
    // The oldest fell off the end.
    expect(ring).not.toContain(old.at(-1));
  });

  it("counts a post on its published day within the last 120 days, else today", () => {
    expect(countedDay("2026-11-30", NOW)).toBe("2026-11-30");
    expect(countedDay("2026-11-30T23:00:00Z", NOW)).toBe("2026-11-30");
    expect(countedDay(null, NOW)).toBe("2026-12-02");
    expect(countedDay("2026-12-09", NOW)).toBe("2026-12-02");
    expect(countedDay(daysBefore(NOW, 119), NOW)).toBe(daysBefore(NOW, 119));
    expect(countedDay(daysBefore(NOW, 120), NOW)).toBe("2026-12-02");
    expect(countedDay("not a date", NOW)).toBe("2026-12-02");
  });

  it("names a brand's day, and the month's and last days in UTC", () => {
    expect(dayDocId("ten_A", "2026-12-02")).toBe("pd_ten_A_2026-12-02");
    expect(monthDays(NOW)).toEqual(["2026-12-01", "2026-12-02"]);
    expect(lastDays(NOW, 3)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(daysBefore(Date.parse("2026-03-01T01:00:00Z"), 1)).toBe("2026-02-28");
  });
});

describe("a news sitemap", () => {
  const xml = `<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
<url><loc>https://www.health-desk.example/running/knees</loc><image:image><image:loc>https://cdn.example/k.jpg</image:loc></image:image>
<news:news><news:publication><news:name>The Health Desk</news:name></news:publication><news:publication_date>2026-11-30T08:00:00+00:00</news:publication_date><news:title><![CDATA[Running after 50: what the research says]]></news:title></news:news></url>
<url><loc>https://www.health-desk.example/food/oats</loc><news:news><news:publication_date>2026-12-01</news:publication_date><news:title>Oats &amp; energy</news:title></news:news></url>
<url><loc>https://www.health-desk.example/untitled</loc><news:news><news:publication_date>2026-12-01</news:publication_date></news:news></url>
</urlset>`;

  it("reads each post's address, title and day, and leaves out one without a title", () => {
    expect(isNewsSitemap(xml)).toBe(true);
    expect(parseNewsSitemap(xml)).toEqual([
      { url: "https://www.health-desk.example/running/knees", title: "Running after 50: what the research says", publishedAt: "2026-11-30" },
      { url: "https://www.health-desk.example/food/oats", title: "Oats & energy", publishedAt: "2026-12-01" },
    ]);
  });

  it("reads nothing from an ordinary sitemap or a feed", () => {
    const plain = `<urlset><url><loc>https://www.health-desk.example/a</loc></url></urlset>`;
    expect(isNewsSitemap(plain)).toBe(false);
    expect(parseNewsSitemap(plain)).toEqual([]);
    expect(parseNewsSitemap("<rss><channel><item><title>A</title></item></channel></rss>")).toEqual([]);
  });
});

describe("a WordPress site's posts API", () => {
  it("asks for 100 posts after a day, with only the link, date and title", () => {
    const url = new URL(wordpressPostsUrl("https://www.health-desk.example", "2026-09-03T00:00:00", 2));
    expect(url.pathname).toBe("/wp-json/wp/v2/posts");
    expect(Object.fromEntries(url.searchParams)).toEqual({ after: "2026-09-03T00:00:00", per_page: "100", _fields: "link,date,title", page: "2" });
  });

  it("reads each post's link, day and plain title, and refuses anything that isn't its answer", () => {
    const text = JSON.stringify([
      { link: "https://www.health-desk.example/running/knees", date: "2026-11-30T08:00:00", title: { rendered: "Knees &#038; <em>hills</em>" } },
      { link: "https://www.health-desk.example/x", date: "2026-11-29T08:00:00", title: { rendered: "" } },
      { link: "javascript:alert(1)", date: "2026-11-29T08:00:00", title: { rendered: "Bad" } },
    ]);
    expect(parseWordpressPosts(text)).toEqual([{ url: "https://www.health-desk.example/running/knees", title: "Knees & hills", publishedAt: "2026-11-30" }]);
    expect(parseWordpressPosts('{"code":"rest_no_route"}')).toBeNull();
    expect(parseWordpressPosts("<html></html>")).toBeNull();
  });
});

describe("finding a feed's address", () => {
  const W = "https://www.health-desk.example";
  const page = `<html><head>
<link rel="alternate" type="application/rss+xml" title="Feed" href="/feed/">
<link rel="alternate" type="application/rss+xml" title="Comments" href="/comments/feed/">
<link rel="alternate" type="application/rss+xml" title="Running" href="/running/feed/">
<link rel="alternate" type="application/rss+xml" href="https://elsewhere.example/feed/">
</head></html>`;

  it("lists every feed a page links to on the site, in order", () => {
    expect(feedLinks(page, `${W}/running/`, "health-desk.example")).toEqual([`${W}/feed/`, `${W}/comments/feed/`, `${W}/running/feed/`]);
  });

  it("puts the watched section's feed first and never a comments feed", () => {
    const links = feedLinks(page, `${W}/running/`, "health-desk.example");
    expect(rankFeedLinks(links, `${W}/running/`)).toEqual([`${W}/running/feed/`, `${W}/feed/`]);
    expect(rankFeedLinks(links, `${W}/`)).toEqual([`${W}/feed/`, `${W}/running/feed/`]);
  });

  it("tries the section's usual feeds before the site's", () => {
    expect(commonFeedUrls(`${W}/running/`).slice(0, 4)).toEqual([`${W}/running/feed`, `${W}/running/feed/`, `${W}/running/rss`, `${W}/feed`]);
    expect(commonFeedUrls(`${W}/`)).toEqual([`${W}/feed`, `${W}/feed/`, `${W}/rss`, `${W}/rss.xml`, `${W}/feed.xml`, `${W}/atom.xml`, `${W}/index.xml`]);
  });
});
