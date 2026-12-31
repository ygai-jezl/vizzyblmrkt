import { describe, expect, it } from "vitest";
import { AI_CRAWLERS, allowedFor, blockedCrawlers, crawlerLabel, parseRobots, robotsSitemaps } from "./crawlers";

const all = AI_CRAWLERS.map((c) => c.agent);

describe("which AI crawlers a robots.txt keeps out", () => {
  it("keeps nobody out when there are no rules, or only an empty Disallow", () => {
    expect(blockedCrawlers("")).toEqual([]);
    expect(blockedCrawlers("User-agent: *\nDisallow:\n\nSitemap: https://acme.example/sitemap.xml")).toEqual([]);
  });

  it("keeps everyone out when everyone is told to stay away", () => {
    expect(blockedCrawlers("User-agent: *\nDisallow: /")).toEqual(all);
  });

  it("finds the crawlers named on their own — the usual way an AI crawler gets blocked", () => {
    const robots = ["# keep the AI bots out", "User-agent: GPTBot", "User-agent: ClaudeBot", "Disallow: /", "", "User-agent: *", "Allow: /"].join("\n");
    expect(blockedCrawlers(robots)).toEqual(["GPTBot", "ClaudeBot"]);
    // The name is matched whatever its capitals, and a comment is not part of it.
    expect(blockedCrawlers("user-agent: perplexitybot # sorry\ndisallow: /")).toEqual(["PerplexityBot"]);
  });

  it("gives a crawler its own group's rules, not everyone's, once it is named", () => {
    const robots = ["User-agent: *", "Disallow: /", "", "User-agent: Googlebot", "Disallow: /admin/"].join("\n");
    expect(blockedCrawlers(robots, "/blog/post")).toEqual(all.filter((a) => a !== "Googlebot"));
  });

  it("reads the rules for the article's own path", () => {
    const robots = ["User-agent: *", "Disallow: /blog/drafts/", "Disallow: /private"].join("\n");
    expect(blockedCrawlers(robots, "/blog/how-it-works")).toEqual([]);
    expect(blockedCrawlers(robots, "/blog/drafts/how-it-works")).toEqual(all);
    expect(blockedCrawlers(robots, "/")).toEqual([]);
  });

  it("lets the longest matching rule decide, and Allow win a tie", () => {
    const robots = ["User-agent: GPTBot", "Disallow: /", "Allow: /blog/"].join("\n");
    expect(blockedCrawlers(robots, "/blog/post")).toEqual([]);
    expect(blockedCrawlers(robots, "/pricing")).toEqual(["GPTBot"]);
    expect(blockedCrawlers("User-agent: GPTBot\nDisallow: /blog\nAllow: /blog", "/blog")).toEqual([]);
  });

  it("understands * and a closing $", () => {
    const robots = ["User-agent: ClaudeBot", "Disallow: /*.pdf$", "Disallow: /*/print/"].join("\n");
    expect(blockedCrawlers(robots, "/reports/2026.pdf")).toEqual(["ClaudeBot"]);
    expect(blockedCrawlers(robots, "/reports/2026.pdf.html")).toEqual([]);
    expect(blockedCrawlers(robots, "/blog/print/post")).toEqual(["ClaudeBot"]);
    expect(blockedCrawlers(robots, "/blog/post")).toEqual([]);
  });

  it("reads a pattern full of stars in the time its length takes", () => {
    const robots = `User-agent: *\nDisallow: /${"*a".repeat(250)}*b`;
    const started = Date.now();
    expect(blockedCrawlers(robots, `/${"a".repeat(1900)}`)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reads hundreds of long rules in the time their length takes", () => {
    const rule = `/*${"a".repeat(590)}b`;
    const robots = `User-agent: *\n${`Disallow: ${rule}\n`.repeat(330)}Disallow: /n/`;
    const started = Date.now();
    for (let i = 0; i < 20; i++) expect(allowedFor(robots, "yougrowbot", `/n/${"a".repeat(1990)}`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("looks for no more than 250 letters after a star, where JavaScript's own search stops being quick", () => {
    const robots = `User-agent: *\n${`Disallow: /*${"a".repeat(40)}b${"a".repeat(260)}\n`.repeat(640)}`;
    const started = Date.now();
    for (let i = 0; i < 50; i++) expect(allowedFor(robots, "yougrowbot", `/n/news-${i}-${"a".repeat(1_970)}`)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
    // The rest of a rule is still read: before the first star, after a piece like that, and up to its end.
    const long = "b".repeat(300);
    const allowed = (rule: string, path: string) => allowedFor(`User-agent: *\nDisallow: ${rule}`, "yougrowbot", path);
    expect(allowed(`/${long}`, `/${long}/x`)).toBe(false);
    expect(allowed(`/${long}`, `/${long.slice(1)}/x`)).toBe(true);
    expect(allowed(`/*${long}*/x`, `/shop/${long}/x`)).toBe(false);
    expect(allowed(`/*${long}*/x`, `/shop/${long}/y`)).toBe(true);
    expect(allowed(`/*${long}$`, `/shop/${long}`)).toBe(false);
    expect(allowed(`/*${long}$`, `/shop/${long.slice(1)}`)).toBe(true);
  });

  it("matches the pieces between stars in order, none of them twice", () => {
    const allowed = (rule: string, path: string) => allowedFor(`User-agent: *\nDisallow: ${rule}`, "yougrowbot", path);
    expect(allowed("/a*b*c", "/a1b2c3")).toBe(false);
    expect(allowed("/a*b*c", "/a1c2b3")).toBe(true);
    // One "ab" can't be both the middle and the end.
    expect(allowed("/*ab*ab$", "/ab")).toBe(true);
    expect(allowed("/*ab*ab$", "/abab")).toBe(false);
    expect(allowed("/x*$", "/x/anything")).toBe(false);
    expect(allowed("/x$", "/x/anything")).toBe(true);
  });

  it("groups several names over one set of rules, and starts a new group after the rules", () => {
    const groups = parseRobots(["User-agent: a", "User-agent: b", "Crawl-delay: 5", "Disallow: /x", "User-agent: c", "Allow: /"].join("\n"));
    expect(groups).toEqual([
      { agents: ["a", "b"], rules: [{ allow: false, path: "/x" }] },
      { agents: ["c"], rules: [{ allow: true, path: "/" }] },
    ]);
  });

  it("names a crawler with the engine it reads for", () => {
    expect(crawlerLabel("GPTBot")).toBe("GPTBot (ChatGPT)");
    expect(crawlerLabel("googlebot")).toBe("Googlebot (Google Search and AI Overviews)");
    expect(crawlerLabel("SomeOtherBot")).toBe("SomeOtherBot");
  });
});

describe("robots.txt for Competitors", () => {
  const robots = "User-agent: *\nDisallow: /private\n\nUser-agent: yougrowbot\nDisallow: /news/drafts\n\nSitemap: https://acme.example/sitemap_index.xml\nsitemap: https://acme.example/news-sitemap.xml # news\nSitemap: ftp://acme.example/x.xml\nSitemap: https://acme.example/sitemap_index.xml\n";

  it("lists the Sitemap lines, http(s) only, each once, and leaves parseRobots as it was", () => {
    expect(robotsSitemaps(robots)).toEqual(["https://acme.example/sitemap_index.xml", "https://acme.example/news-sitemap.xml"]);
    expect(parseRobots(robots).map((g) => g.agents)).toEqual([["*"], ["yougrowbot"]]);
  });

  it("follows a crawler's own group when it is named, else everyone's", () => {
    expect(allowedFor(robots, "yougrowbot", "/news/drafts/x")).toBe(false);
    expect(allowedFor(robots, "yougrowbot", "/private")).toBe(true);
    expect(allowedFor(robots, "someotherbot", "/private")).toBe(false);
    expect(allowedFor("", "yougrowbot", "/anything")).toBe(true);
  });
});
