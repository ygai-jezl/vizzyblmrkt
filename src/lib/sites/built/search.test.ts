import { strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { builtPageStub, builtPageWords } from "./search";
import { takeBuiltPageOffline } from "./publish";
import { FERN, World } from "./testing/world";

// A live page in brand search: the words visitors read, from the live version and never the draft.

const words = (files: Record<string, string>) => builtPageWords(new Map(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

describe("a page's words", () => {
  it("are what visitors read, index.html first, with no code, styles or markup", async () => {
    const got = await words({
      "about.html": "<p>About us</p>",
      "index.html": `<!doctype html><head><title>Fern club</title><style>.a{color:red}</style><script>let hidden = 1</script></head><body><!-- a note --><h1>Ferns &amp; moss</h1>\n  <p>Posted   <b>monthly</b>.</p></body>`,
      "app.js": "const secret = 2",
      "a.css": ".x{}",
    });
    expect(got).toBe("Ferns & moss\nPosted\nmonthly\n.\nAbout us");
  });

  it("stop at a length, however long the page", async () => {
    expect((await words({ "index.html": `<p>${"fern ".repeat(20_000)}</p>`.repeat(5) })).length).toBeLessThanOrEqual(40_000);
  });
});

describe("the sweep's view of a live page", () => {
  let w: World;
  beforeEach(() => {
    w = new World();
  });
  afterEach(() => vi.unstubAllEnvs());
  const stub = async () => builtPageStub(FERN, (await forTenant(FERN, w.db).builtPages.getById("spring"))!, w.deps);

  it("holds the live version's words, changes when another goes live, and is gone once offline", async () => {
    await w.save(FERN, "spring", "One");
    expect(await stub()).toBeNull();
    await w.publish(FERN, "spring");
    await w.save(FERN, "spring", "Only a draft");
    const one = (await stub())!;
    expect(await one.load()).toEqual({ kind: "page", ref: "built_spring", title: "One", body: "One\nPrivacy", url: "/admin/launches/spring/widget" });
    await w.publish(FERN, "spring");
    const two = (await stub())!;
    expect(two.version).not.toBe(one.version);
    expect((await two.load())!.body).toContain("Only a draft");
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    expect(await stub()).toBeNull();
  });
});
