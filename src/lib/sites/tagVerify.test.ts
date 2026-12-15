import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TAG_NAME,
  brandPageAddresses,
  checkTag,
  claimableOrigin,
  findTag,
  isTagToken,
  newTagToken,
  tagHtml,
} from "./tagVerify";

// Page addresses proven by a tag: the token, the tag, where on the page it counts, and which
// addresses may be added at all.

afterEach(() => vi.unstubAllEnvs());

const TOKEN = "0123456789abcdef0123456789abcdef";
const page = (head: string, body = "<p>Fernhill</p>") => `<!doctype html><html><head><title>Fernhill</title>${head}</head><body>${body}</body></html>`;

describe("the token and the tag", () => {
  it("makes a fresh 32 hex token each time", () => {
    const a = newTagToken();
    const b = newTagToken();
    expect(isTagToken(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("writes the meta tag with the token", () => {
    expect(tagHtml(TOKEN)).toBe(`<meta name="${TAG_NAME}" content="${TOKEN}">`);
  });

  it("refuses anything that isn't a token", () => {
    for (const v of ["", "x".repeat(32), TOKEN.toUpperCase(), `${TOKEN}0`, null, 42]) expect(isTagToken(v)).toBe(false);
  });
});

describe("findTag", () => {
  it("finds the tag as we write it, in the head", () => {
    expect(findTag(page(tagHtml(TOKEN)), TOKEN)).toBe("found");
  });

  it("finds it in any attribute order, in either quote or none, any case for the name", () => {
    for (const tag of [
      `<meta content="${TOKEN}" name="${TAG_NAME}">`,
      `<meta name='${TAG_NAME}' content='${TOKEN}' />`,
      `<META NAME=${TAG_NAME.toUpperCase()} CONTENT=${TOKEN}>`,
      `<meta\n  data-x="1"\n  name="${TAG_NAME}"\n  content=" ${TOKEN} "\n/>`,
    ]) {
      expect(findTag(page(tag), TOKEN), tag).toBe("found");
    }
  });

  it("finds it on a page with no head or body tags, as a browser reads one", () => {
    expect(findTag(`${tagHtml(TOKEN)}<title>x</title>`, TOKEN)).toBe("found");
  });

  it("says when the tag is on the page but not in its head, and doesn't count it", () => {
    expect(findTag(page("", tagHtml(TOKEN)), TOKEN)).toBe("not_in_head");
    // A page that leaves out </head> still ends its head at <body.
    expect(findTag(`<html><head><title>x</title><body>${tagHtml(TOKEN)}</body></html>`, TOKEN)).toBe("not_in_head");
  });

  it("never counts a tag in a comment, a script, a style or a template", () => {
    for (const hidden of [
      `<!-- ${tagHtml(TOKEN)} -->`,
      `<script>document.head.innerHTML += '${tagHtml(TOKEN)}'</script>`,
      `<style>/* ${tagHtml(TOKEN)} */</style>`,
      `<template>${tagHtml(TOKEN)}</template>`,
      `<noscript>${tagHtml(TOKEN)}</noscript>`,
    ]) {
      expect(findTag(page(hidden), TOKEN), hidden).toBe("missing");
    }
  });

  it("never counts another token, another name, or a look-alike", () => {
    expect(findTag(page(tagHtml("f".repeat(32))), TOKEN)).toBe("missing");
    expect(findTag(page(`<meta name="google-site-verification" content="${TOKEN}">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<meta name="${TAG_NAME}x" content="${TOKEN}">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<meta-tag name="${TAG_NAME}" content="${TOKEN}">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<meta name="${TAG_NAME}" content="${TOKEN}0">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<meta property="${TAG_NAME}" content="${TOKEN}">`), TOKEN)).toBe("missing");
  });

  it("finds nothing for a token that isn't one, even if the page carries it", () => {
    expect(findTag(page(`<meta name="${TAG_NAME}" content="">`), "")).toBe("missing");
  });

  it("stays quick on a large page of half-open tags", () => {
    const junk = "<meta name=".repeat(50_000) + "<!--".repeat(20_000) + "<script".repeat(20_000);
    const started = Date.now();
    expect(findTag(junk, TOKEN)).toBe("missing");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("stays quick on a page of long tags with long names and no values", () => {
    const tag = `<meta ${"a".repeat(1_990)}>`;
    const junk = `<head>${tag.repeat(500)}</head>`;
    const started = Date.now();
    expect(findTag(junk, TOKEN)).toBe("missing");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("reads a tag with stray quotes and lone attributes around the real ones", () => {
    expect(findTag(page(`<meta " ' = async name="${TAG_NAME}" defer content=${TOKEN}>`), TOKEN)).toBe("found");
    expect(findTag(page(`<meta name="${TAG_NAME}" content="${TOKEN}`), TOKEN)).toBe("missing");
  });
});

describe("claimableOrigin", () => {
  it("takes a bare address or a full one, and keeps only its origin in lower case", () => {
    expect(claimableOrigin("fernhill.base44.app")).toEqual({ ok: true, origin: "https://fernhill.base44.app" });
    expect(claimableOrigin("  https://Fernhill.Base44.app/pricing?x=1#top ")).toEqual({ ok: true, origin: "https://fernhill.base44.app" });
    expect(claimableOrigin("fernhill.base44.app.")).toEqual({ ok: true, origin: "https://fernhill.base44.app" });
  });

  it("refuses http, a port, a user and anything that isn't a web address", () => {
    expect(claimableOrigin("http://fernhill.base44.app")).toEqual({ ok: false, error: "not_https" });
    expect(claimableOrigin("https://fernhill.base44.app:8443")).toEqual({ ok: false, error: "has_port" });
    for (const v of ["", "   ", "https://user:pw@fernhill.base44.app", "ftp://fernhill.base44.app", "fernhill", "not an address", "x".repeat(301), "javascript:alert(1)"]) {
      expect(claimableOrigin(v).ok, v).toBe(false);
    }
  });

  it("refuses localhost, IPs, internal names and the hosts YouGrow runs on", () => {
    for (const v of ["localhost", "127.0.0.1", "10.0.0.8", "[::1]", "printer.local", "db.internal", "app.localhost", "x.hosted.app", "x.web.app", "x.firebaseapp.com", "x.run.app"]) {
      expect(claimableOrigin(v), v).toMatchObject({ ok: false });
    }
  });

  it("refuses YouGrow's own address and its reserved domains", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.yougrow.example");
    vi.stubEnv("PLATFORM_RESERVED_DOMAINS", "yougrow.example");
    expect(claimableOrigin("app.yougrow.example")).toEqual({ ok: false, error: "reserved" });
    expect(claimableOrigin("pages.yougrow.example")).toEqual({ ok: false, error: "reserved" });
  });

  it("refuses an address the brand already has as a verified domain", () => {
    expect(claimableOrigin("fernhill.example", ["https://fernhill.example"])).toEqual({ ok: false, error: "already_verified" });
  });
});

describe("checkTag", () => {
  it("reads only the address's home page and says what it found", async () => {
    const read = vi.fn(async (_origin: string) => page(tagHtml(TOKEN)));
    expect(await checkTag("https://fernhill.base44.app", TOKEN, read)).toBe("found");
    expect(read).toHaveBeenCalledWith("https://fernhill.base44.app");
  });

  it("says unreachable when the page can't be read, and never reads a damaged origin", async () => {
    expect(await checkTag("https://fernhill.base44.app", TOKEN, async () => null)).toBe("unreachable");
    const read = vi.fn(async () => page(tagHtml(TOKEN)));
    expect(await checkTag("https://fernhill.base44.app/path", TOKEN, read)).toBe("unreachable");
    expect(await checkTag("http://fernhill.base44.app", TOKEN, read)).toBe("unreachable");
    expect(read).not.toHaveBeenCalled();
  });
});

describe("brandPageAddresses", () => {
  const tenant = { allowedOrigins: ["https://fernhill.example"], pageTagOrigins: ["https://fernhill.base44.app", "https://fernhill.example"] };

  it("is the verified domains alone while the switch is off", () => {
    expect(brandPageAddresses(tenant)).toEqual(["https://fernhill.example"]);
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    expect(brandPageAddresses(tenant)).toEqual(["https://fernhill.example"]);
  });

  it("adds the proven addresses with the switch and page keys on, each once", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(brandPageAddresses(tenant)).toEqual(["https://fernhill.example", "https://fernhill.base44.app"]);
    expect(brandPageAddresses(null)).toEqual([]);
    expect(brandPageAddresses({ allowedOrigins: [], pageTagOrigins: null })).toEqual([]);
  });
});
