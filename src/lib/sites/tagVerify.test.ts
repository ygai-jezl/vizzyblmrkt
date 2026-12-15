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

  it("never counts text a visitor could have written: inside an attribute, a title or raw text", () => {
    const bare = `<meta name=${TAG_NAME} content=${TOKEN}>`;
    for (const head of [
      `<link rel="alternate" title="${bare}">`,
      `<link rel="alternate" title='${tagHtml(TOKEN)}'>`,
      `<meta property="og:description" content="a > b ${bare}">`,
      `<meta property="og:title" content="x"${bare}">`,
      `<title>${bare}</title>`,
      `<noframes>${bare}</noframes>`,
      `<noscript>${bare}</noscript>`,
    ]) {
      expect(findTag(page(head), TOKEN), head).toBe("missing");
    }
    for (const body of [`<img alt="${bare}">`, `<iframe>${bare}</iframe>`, `<xmp>${bare}</xmp>`, `<noembed>${bare}</noembed>`, `<textarea>${bare}</textarea>`, `<plaintext>${bare}`]) {
      expect(findTag(`<!doctype html><title>x</title>${body}`, TOKEN), body).toBe("missing");
    }
  });

  it("ends the head where a browser does: at the first body element or text, even with no head tags", () => {
    expect(findTag(`<!doctype html><title>x</title><div>${tagHtml(TOKEN)}</div>`, TOKEN)).toBe("not_in_head");
    expect(findTag(`<!doctype html>hello ${tagHtml(TOKEN)}`, TOKEN)).toBe("not_in_head");
    expect(findTag(`<html><head><title>x</title></head>${tagHtml(TOKEN)}<body></body>`, TOKEN)).toBe("not_in_head");
    expect(findTag(`<head><p>${tagHtml(TOKEN)}`, TOKEN)).toBe("not_in_head");
    expect(findTag(`<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8">\n    <!-- a note -->\n    <link rel="icon" href="/x.png">\n    ${tagHtml(TOKEN)}\n  </head>`, TOKEN)).toBe("found");
  });

  it("reads an end tag's quotes as a browser does, so a quoted > in one hides nothing", () => {
    const bare = `<meta name=${TAG_NAME} content=${TOKEN}>`;
    expect(findTag(page(`</p x="${bare}">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<script>x</script x="${bare}">`), TOKEN)).toBe("missing");
    expect(findTag(page(`<title>x</title y='${bare}'>`), TOKEN)).toBe("missing");
  });

  it("folds only A to Z, so a Kelvin sign never makes a link, and refuses an ISO-2022 page", () => {
    // U+212A KELVIN SIGN lower-cases to k: a browser sees an unknown element, which starts the body.
    expect(findTag(`<head><lin\u212A rel="x">${tagHtml(TOKEN)}</head>`, TOKEN)).toBe("not_in_head");
    expect(findTag(page(`<META NAME="${TAG_NAME.toUpperCase()}" CONTENT="${TOKEN}">`), TOKEN)).toBe("found");
    expect(findTag(page(`\u001b$B${tagHtml(TOKEN)}`), TOKEN)).toBe("missing");
  });

  it("reads a page that starts with a byte order mark", () => {
    expect(findTag(`\uFEFF${page(tagHtml(TOKEN))}`, TOKEN)).toBe("found");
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
  const NOW = Date.parse("2026-12-15T12:00:00Z");
  const claim = (origin: string, over: Record<string, unknown> = {}) => ({ origin, token: TOKEN, state: "proven", addedAt: "2026-12-01T00:00:00Z", provenAt: "2026-12-01T00:00:00Z", lastCheckAt: "2026-12-14T00:00:00Z", lastFoundAt: "2026-12-14T00:00:00Z", ...over });
  const tenant = {
    allowedOrigins: ["https://fernhill.example"],
    pageTagOrigins: ["https://fernhill.base44.app", "https://fernhill.example"],
    pageTagClaims: [claim("https://fernhill.base44.app"), claim("https://fernhill.example")],
  };

  it("is the verified domains alone while the switch is off", () => {
    expect(brandPageAddresses(tenant, NOW)).toEqual(["https://fernhill.example"]);
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    expect(brandPageAddresses(tenant, NOW)).toEqual(["https://fernhill.example"]);
  });

  it("adds the proven addresses with the switch and page keys on, each once", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(brandPageAddresses(tenant, NOW)).toEqual(["https://fernhill.example", "https://fernhill.base44.app"]);
    expect(brandPageAddresses(null, NOW)).toEqual([]);
    expect(brandPageAddresses({ allowedOrigins: [], pageTagOrigins: null }, NOW)).toEqual([]);
  });

  it("leaves out a proven address whose tag was last found over 16 days ago, however recent a missed check", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const stale = { allowedOrigins: [], pageTagOrigins: ["https://fernhill.base44.app"], pageTagClaims: [claim("https://fernhill.base44.app", { lastFoundAt: "2026-11-28T11:00:00Z", lastCheckAt: "2026-12-10T00:00:00Z", misses: 1 })] };
    expect(brandPageAddresses(stale, NOW)).toEqual([]);
    expect(brandPageAddresses(stale, Date.parse("2026-12-14T11:00:00Z"))).toEqual(["https://fernhill.base44.app"]);
  });

  it("needs both the proven list and a proven claim: either one alone lets nothing in", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(brandPageAddresses({ allowedOrigins: [], pageTagOrigins: ["https://fernhill.base44.app"] }, NOW)).toEqual([]);
    expect(brandPageAddresses({ allowedOrigins: [], pageTagOrigins: [], pageTagClaims: [claim("https://fernhill.base44.app")] }, NOW)).toEqual([]);
    expect(brandPageAddresses({ allowedOrigins: [], pageTagOrigins: ["https://fernhill.base44.app"], pageTagClaims: [claim("https://fernhill.base44.app", { state: "pending" })] }, NOW)).toEqual([]);
  });
});
