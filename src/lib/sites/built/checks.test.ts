import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { BuiltPageCheckCode } from "@/lib/types/builtPage";
import { checkBuiltPage, checkSteps, factsFingerprint, type CheckFacts } from "./checks";
import { readScriptFields, readStyles, readTags, type FieldKind } from "./markup";

const FACTS: CheckFacts = { privacyUrl: "https://www.rareplants.example/privacy/", privacyPlace: "Sending", pageKey: "pk_box", origins: ["https://app.example"] };
const HEAD = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rare plant box</title><script src="https://app.example/sites.js" defer></script>`;
const BODY = `<h1>Rare plant box</h1><p>${"A small box of unusual plants, posted each month. ".repeat(5)}</p><yg-waitlist key="pk_box"></yg-waitlist><a href="https://rareplants.example/privacy">Privacy</a>`;
const html = (body = "", head = "") => `<!doctype html><html lang="en"><head>${HEAD}${head}</head><body>${BODY}${body}</body></html>`;

const enc = new TextEncoder();
const held = (files: Record<string, string>) => new Map(Object.entries(files).map(([k, v]) => [k, enc.encode(v)]));
function run(files: Record<string, string>, facts: Partial<CheckFacts> = {}) {
  const steps = checkSteps(held(files), { ...FACTS, ...facts });
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
/** What a check came out as, with what it named. */
function of(files: Record<string, string>, code: BuiltPageCheckCode, facts: Partial<CheckFacts> = {}) {
  const found = run(files, facts).checks.filter((c) => c.code === code);
  return found.map((c) => (c.names ? [c.result, ...c.names] : [c.result]));
}
const page = (body = "", head = "") => ({ "index.html": html(body, head) });
const stops = (files: Record<string, string>, facts: Partial<CheckFacts> = {}) => run(files, facts).checks.filter((c) => c.result === "stops").map((c) => c.code);

describe("a page that may go live", () => {
  it("passes every check that can stop it, and says what YouGrow can't see", () => {
    const r = run(page());
    expect(r.title).toBe("Rare plant box");
    expect(r.checks.map((c) => [c.code, c.result])).toEqual([
      ["contrast", "unchecked"],
      ["title", "passed"],
      ["files", "passed"],
      ["waitlist", "passed"],
      ["privacy", "passed"],
      ["own_form", "passed"],
      ["outside_files", "passed"],
    ]);
  });

  it("may use this copy's script and look, and files of its own", () => {
    const files = { ...page(`<img src="img/box.webp" alt="A box" srcset="img/box.webp 1x, img/box@2x.webp 2x"><img src="data:image/gif;base64,R0" alt="">`, `<link rel="stylesheet" href="https://app.example/looks/ten_a/look.css"><link rel="stylesheet" href="./a.css?v=2"><link rel="preconnect" href="https://fonts.gstatic.com">`), "a.css": `@font-face{src:url("fonts/f.woff2") format("woff2")} body{background:url(img/box.webp#x)}`, "img/box.webp": "x", "img/box@2x.webp": "x", "fonts/f.woff2": "x" };
    expect(stops(files)).toEqual([]);
    expect(of(files, "outside_media")).toEqual([]);
  });
});

describe("what stops a page", () => {
  it("no title on index.html", () => {
    for (const t of ["", "<title> </title>", "<!-- <title>Hidden</title> -->"]) expect(stops({ "index.html": html().replace("<title>Rare plant box</title>", t) }), t).toEqual(["title"]);
    expect(run({ "index.html": html().replace("Rare plant box</title>", "Fern &amp; moss</title>") }).title).toBe("Fern & moss");
    // Cut at a whole character.
    expect(run({ "index.html": `<title>${"🌿".repeat(300)}</title>` }).title).toBe("🌿".repeat(200));
    expect(run({ "index.html": "<title>Fern&#xD83D;</title>" }).title).toBe("Fern\ufffd");
  });

  it("nothing hidden by a drawing's own empty tags", () => {
    const drawing = `<svg><title/><style/><path d="M0 0"/></svg>`;
    const files = { "index.html": html().replace("<h1>", `${drawing}<h1>`) };
    expect(stops(files)).toEqual([]);
    expect(of({ "index.html": html(`${drawing}<form><input type="email"></form>`) }, "own_form")).toEqual([["stops", "an email field in index.html"]]);
    // One drawing inside another.
    expect(of({ "index.html": html(`<svg><svg><path/></svg><g><title/><style/></g></svg><form><input type="email"></form>`) }, "own_form")).toEqual([["stops", "an email field in index.html"]]);
    // In a page's own HTML the slash means nothing, as in a browser: the title holds what comes after it.
    expect(run({ "index.html": "<title/>Ferns</title>" }).title).toBe("Ferns");
    expect(of({ ...page(), "logo.xml": `<x><title/><input type="password"/></x>` }, "own_form")).toEqual([["stops", "a password field in logo.xml"]]);
  });

  it("a title that only names a drawing", () => {
    expect(stops({ "index.html": html(`<svg><title>Menu</title></svg>`).replace("<title>Rare plant box</title>", "") })).toEqual(["title"]);
    expect(run({ "index.html": html().replace("<title>Rare plant box</title>", "<svg/><title>After</title>") }).title).toBe("After");
  });

  it("no stop for a file only its scripts name from the top: one may put the folder in front", () => {
    const js = `s.jsx("img",{src:"/hero.png",alt:""}),s.jsx("img",{src:"/gone.png"}),fetch(base+"/data.json"),x("//cdn.example/a.png")`;
    const files = { ...page("", `<script type="module" src="./app.js"></script>`), "app.js": js, "hero.png": "x", "data.json": "{}" };
    expect(of(files, "files")).toEqual([["advice", "/hero.png", "/gone.png"]]);
  });

  it("no stop for its tab's icon or app manifest, whatever a build tool wrote", () => {
    const files = { ...page("", `<link rel="icon" href="/favicon.ico" sizes="any"><link rel="apple-touch-icon" href="touch.png"><link rel="manifest" href="./app.webmanifest">`), "favicon.ico": "x", "app.webmanifest": "{}" };
    expect(of(files, "files")).toEqual([["advice", "/favicon.ico", "touch.png"], ["passed"]]);
  });

  it("reads a long list of picture sizes only as far as a whole one", () => {
    const sizes = Array.from({ length: 200 }, (_, i) => `img/a-fairly-long-picture-name.png ${i + 1}w`).join(", ");
    expect(of({ ...page(`<img alt="" srcset="${sizes}">`), "img/a-fairly-long-picture-name.png": "x" }, "files")).toEqual([["passed"]]);
  });

  it("a file it uses that isn't in the folder, from its page, its styles or its picture sizes", () => {
    const files = { ...page(`<img src="img/Box.webp" alt="" srcset="a.webp 1x,b.webp 2x"><script type="module" src="./assets/app.js"></script>`, `<link rel="stylesheet" href="a.css"><style>h1{background:url('bg.png')}</style>`), "a.css": "@import 'more.css';", "img/box.webp": "x" };
    expect(of(files, "files")).toEqual([["stops", "bg.png", "img/Box.webp", "a.webp", "b.webp", "assets/app.js"]]);
    expect(run(files).checks[0]!.message).toContain("and 1 more");
  });

  it("paths from the top of the site, and says how to fix them", () => {
    const files = { ...page("", `<script type="module" src="/assets/app.js"></script>`), "assets/app.js": "1" };
    expect(of(files, "files")).toEqual([["stops", "/assets/app.js"]]);
    expect(run(files).checks[0]!.message).toContain('set base to "./"');
    // A <base> that points at the top does the same to every path after it.
    expect(of({ ...page(`<img src="a.png" alt="">`, `<base href="/">`), "a.png": "x" }, "files")).toEqual([["stops", "/a.png"]]);
    expect(of(page(`<img src="../a.png" alt="">`), "files")).toEqual([["stops", "/a.png"]]);
  });

  it("no waitlist, another idea's, none to have, or no script to draw it", () => {
    const without = (what: string, by = "") => ({ "index.html": html().replace(what, by) });
    const message = (files: Record<string, string>, facts: Partial<CheckFacts> = {}) => run(files, facts).checks.find((c) => c.code === "waitlist")!;
    expect(message(without(`<yg-waitlist key="pk_box"></yg-waitlist>`)).message).toContain("no YouGrow waitlist");
    expect(message(without(`<yg-waitlist key="pk_box">`, `<yg-waitlist key="pk_other">`)).message).toContain("isn't this idea's");
    expect(message(without(`<yg-waitlist key="pk_box">`, `<!-- <yg-waitlist key="pk_box"> -->`)).message).toContain("no YouGrow waitlist");
    expect(message(page(), { pageKey: null }).message).toContain("no page key yet");
    expect(message(without("https://app.example/sites.js", "https://elsewhere.example/sites.js")).message).toContain("sites.js");
    expect(message(without(`<yg-waitlist key="pk_box">`, `<yg-waitlist page-key="pk_box" lang="de">`)).result).toBe("passed");
  });

  it("a waitlist on one page and its script on another, or the privacy link only on another", () => {
    const about = html().replace("Rare plant box</title>", "About</title>");
    const bare = html().replace(`<script src="https://app.example/sites.js" defer></script>`, "");
    expect(run({ "index.html": bare, "about.html": about.replace("yg-waitlist", "p") }).checks.find((c) => c.code === "waitlist")!.message).toContain("sites.js");
    expect(stops({ "index.html": bare.replace("yg-waitlist", "p"), "about.html": about })).toEqual([]);
    expect(stops({ "index.html": html().replace("https://rareplants.example/privacy", "#"), "about.html": about })).toEqual(["privacy"]);
  });

  it("no link to the brand's own privacy policy", () => {
    const linked = (href: string) => stops({ "index.html": html().replace("https://rareplants.example/privacy", href) });
    for (const same of ["http://www.rareplants.example/privacy/", "https://rareplants.example/privacy#cookies"]) expect(linked(same), same).toEqual([]);
    for (const other of ["https://rareplants.example/", "https://rareplants.example/privacy-old", "https://rareplants.example.evil.example/privacy", "privacy.html"]) expect(linked(other), other).toEqual(["privacy"]);
    // In a script, however its address is written there.
    const drawn = (code: string, privacyUrl = FACTS.privacyUrl) => stops({ "index.html": html().replace("https://rareplants.example/privacy", "#"), "a.js": code }, { privacyUrl });
    for (const code of ["`<a href=https://rareplants.example/privacy>Privacy</a>`", `h("a",{href:"https:\\/\\/rareplants.example\\/privacy"})`, "'[Privacy](https://www.rareplants.example/privacy)'"]) expect(drawn(code), code).toEqual([]);
    for (const code of [`"https://rareplants.example/privacy-old"`, `"https://not.example/rareplants.example/privacy"`]) expect(drawn(code), code).toEqual(["privacy"]);
    for (const code of [`"https://bücher.example/datenschutzerklärung"`, `"https://xn--bcher-kva.example/datenschutzerkl%C3%A4rung"`, `"https://b\\xFCcher.example/datenschutzerkl\\u00e4rung"`]) expect(drawn(code, "https://bücher.example/datenschutzerklärung"), code).toEqual([]);
    // Its address is escaped, or asks for something, or says more than it has to.
    const plain = { privacyUrl: "https://acme.example/?page_id=3" };
    const linkedTo = (href: string, facts = plain) => stops({ "index.html": html().replace("https://rareplants.example/privacy", href) }, facts);
    for (const href of ["https://acme.example/?page_id=3", "https://www.acme.example?page_id=3&amp;utm_source=page"]) expect(linkedTo(href), href).toEqual([]);
    for (const href of ["https://acme.example/?page_id=4", "https://acme.example/"]) expect(linkedTo(href), href).toEqual(["privacy"]);
    expect(linkedTo("https://rareplants.example/privacy?utm_source=page", FACTS as never)).toEqual([]);
    for (const code of [`"https://acme.example/?page_id=3"`, `"https://acme.example?page_id=3"`]) expect(drawn(code, plain.privacyUrl), code).toEqual([]);
    for (const code of [`"https://acme.example/p?a=1\\u0026b=2"`, "`<a href=\"https://acme.example/p/?a=1&amp;b=2\">`"]) expect(drawn(code, "https://acme.example/p?a=1&b=2"), code).toEqual([]);
    expect(drawn(`"https://acme.example/?page_id=33"`, plain.privacyUrl)).toEqual(["privacy"]);
    expect(drawn(`"https://Acme.example/?lang=en&page_id=3#top"`, plain.privacyUrl)).toEqual([]);
    for (const code of [`"https://acme.example/seite?name=erklärung"`, `"https://acme.example/seite?name=erkl%c3%a4rung"`]) expect(drawn(code, "https://acme.example/seite?name=erklärung"), code).toEqual([]);
    for (const [code, found] of [[`"https://acme.example/#/privacy"`, []], [`"https://acme.example/"`, ["privacy"]]] as const) expect(drawn(code, "https://acme.example/#/privacy"), code).toEqual(found);
    // An old page with its letters written as numbers.
    for (const code of [`"https://rareplants.example/privacy\\u002Dold"`, `"https://rareplants.example/privacy\\u{2d}old"`]) expect(drawn(code), code).toEqual(["privacy"]);
    // Drawn by a script of another type, whose words may well be on the page.
    for (const type of ["text/babel", "text/x-template"]) expect(stops({ "index.html": html(`<script type="${type}">"https://rareplants.example/privacy"</script>`).replace(`"https://rareplants.example/privacy">Privacy`, `"#">Privacy`) }), type).toEqual([]);
    // Only told to search engines, which is no link.
    expect(stops({ "index.html": html(`<script type="application/ld+json">{"publishingPrinciples":"https://rareplants.example/privacy"}</script>`).replace(`"https://rareplants.example/privacy">Privacy`, `"#">Privacy`) })).toEqual(["privacy"]);
    // Far into a long script, wherever a piece of it ends.
    for (const pad of [99_990, 100_000, 107_160, 107_199, 250_000]) {
      expect(drawn(`${" ".repeat(pad)}"https://rareplants.example/privacy"`), String(pad)).toEqual([]);
      for (const old of ["-old", "\\u002Dold"]) expect(drawn(`${" ".repeat(pad)}"https://rareplants.example/privacy${old}"`), `${pad} ${old}`).toEqual(["privacy"]);
    }
    const none = run(page(), { privacyUrl: "" }).checks.find((c) => c.code === "privacy")!;
    expect([none.result, none.message]).toEqual(["stops", "The brand has no privacy policy link yet. Add it in Sending, then link to it on the page."]);
  });

  it.each<[string, string, string]>([
    ["an email field", `<input type="email">`, "an email field in index.html"],
    ["an email field by its hint", `<input placeholder="you@example.com">`, "an email field in index.html"],
    ["a phone field", `<INPUT TYPE='tel'>`, "a phone field in index.html"],
    ["a password", `<input type=password>`, "a password field in index.html"],
    ["a card, by its name", `<input name="cardNumber">`, "a card or bank field in index.html"],
    ["a file upload", `<input type="file">`, "a file upload in index.html"],
    ["a message, in a form", `<form action="https://forms.example"><textarea name="message"></textarea></form>`, "a field for a name, an address or a message in index.html"],
    ["a name, in a form", `<form><input name="first_name"></form>`, "a field for a name, an address or a message in index.html"],
    ["an address, in a form", `<form><input id="x" placeholder="Street and number"></form>`, "a field for a name, an address or a message in index.html"],
    ["a birthday, in a form", `<form><input type="date" name="dob" autocomplete="bday"></form>`, "a field for a name, an address or a message in index.html"],
    ["an email to search with, that the browser fills in", `<input name="search" autocomplete="email">`, "an email field in index.html"],
    ["a card, typed as a number", `<input type="number" name="cardnumber" autocomplete="cc-number">`, "a card or bank field in index.html"],
  ])("a form of its own: %s", (_n, field, name) => {
    expect(of(page(field), "own_form")).toEqual([["stops", name]]);
  });

  it("no stop for a field that asks for nothing of a person's own", () => {
    const fine = `<form><input type="range"><input type="checkbox"><input type="number"><input type="search"><select><option>1</option></select><button>Go</button><input type="date" name="visit"></form><input type="number" id="grams"><!-- <input type="email"> -->`;
    expect(of(page(fine), "own_form")).toEqual([["passed"]]);
    // Looking something up, how many, and a price.
    for (const look of [`<form role="search"><input name="term"></form>`, `<form><input name="q"></form>`, `<input id="mobile-search">`, `<input type="number" placeholder="How many phones?">`, `<form><input inputmode="decimal" name="price"></form>`, `<form role="search"><input type="text" placeholder="Search by name or email"></form>`]) expect(of(page(look), "own_form"), look).toEqual([["passed"]]);
  });

  it("advice, and no stop, for a text field that may be a quiz, a calculator or a search", () => {
    for (const field of [`<form><input name="answer"></form>`, `<form><input name="term" placeholder="Find a plant"></form>`, `<form><textarea></textarea></form>`, `<form><input id="voicemail-greeting"></form>`, `<form><input name="plant-name" placeholder="Plant name"></form>`, `<input name="name" placeholder="Your name">`, `<input id="phone-model">`, `<label>Email address <input></label>`, `<input type="date" name="dob">`, `<input placeholder="Paste your email subject line">`]) expect(of(page(field), "own_form"), field).toEqual([["advice", "a text field in index.html"]]);
    // Its words say email or phone, and may as well be a search's, a number's or another thing's.
    for (const field of [`<form><input type="text" name="email" placeholder="Email me about water filters"></form>`, `<input name="password" id="search-login">`, `<input type="number" placeholder="Emails per month">`, `<input type="number" aria-label="Phone calls per day">`, `<form role="search"><input type="date" name="birthday"></form>`]) expect(of(page(field), "own_form"), field).toEqual([["advice", "a text field in index.html"]]);
    // The same answer from a script, which can't show whether it's in a form.
    expect(of({ ...page("", `<script type="module" src="./app.js"></script>`), "app.js": `s.jsx("input",{name:"name"}),s.jsx("input",{inputMode:"decimal",name:"price"})` }, "own_form")).toEqual([["advice", "a text field in app.js"]]);
  });

  it("a form in a picture or a data file opened on its own", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><input xmlns="http://www.w3.org/1999/xhtml" type="password"/></foreignObject></svg>`;
    expect(of({ ...page(), "logo.svg": svg }, "own_form")).toEqual([["stops", "a password field in logo.svg"]]);
  });

  it("scripts, fonts and styles from other sites", () => {
    const files = {
      ...page("", `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><script src="//cdn.example/lib.js"></script><script type="importmap">{"imports":{"x":"https://esm.example/x"}}</script><script type="module">import y from "https://esm.example/y.js"</script>`),
      "a.css": `/* url(https://hidden.example/a.woff2) */ @import url("https://type.example/a.css"); @font-face { font-family: X; src: url(https://type.example/f.woff2) } p { background: url(https://pictures.example/p.png) }`,
    };
    const found = run(files).checks.find((c) => c.code === "outside_files")!;
    expect(found.result).toBe("stops");
    expect(found.names).toEqual(["fonts.googleapis.com/css2", "cdn.example/lib.js", "esm.example/x", "esm.example/y.js", "type.example/a.css"]);
    expect(found.message).toContain("and 1 more");
    expect(of(files, "outside_media")).toEqual([["advice", "pictures.example"]]);
  });
});

describe("code from other sites in a script", () => {
  const js = (code: string) => of({ ...page("", `<script type="module" src="./app.js"></script>`), "app.js": code }, "outside_files");

  it("stops a page that loads it", () => {
    for (const code of [`import{reimport as a}from "https://esm.example/a"`, `import${" ".repeat(30)}x from "https://esm.example/x"`, `import{a as b}from"https://esm.example/a"`, `x();import "https://cdn.example/a.js"`, `const m=await import("https://cdn.example/a.mjs")`, `j.async=true;j.src=\n'https://www.googletagmanager.com/gtm.js?id='+i;`]) expect(js(code)[0]![0], code).toBe("stops");
  });

  it("is advice when its text only names it, and nothing when it's just a link", () => {
    expect(js(`s.jsx("link",{rel:"stylesheet",href:"https://fonts.googleapis.com/css2?family=Inter"}),s.jsx("style",{children:"@import url('https://type.example/a.css')"})`)).toEqual([["advice", "fonts.googleapis.com/css2", "type.example/a.css"]]);
    expect(js('const sample=`import x from "https://esm.example/x.js"`')).toEqual([["advice", "esm.example/x.js"]]);
    for (const code of [`/*! adapted from "https://github.example/a/b" */`, `const u="https://react.example/errors/"`, `s.jsx("a",{href:"https://shop.example/js-course"})`]) expect(js(code), code).toEqual([["passed"]]);
  });
});

describe("advice", () => {
  it("names pictures with no description, and leaves ones marked as decoration", () => {
    expect(of({ ...page(`<img src="a/box.png"><img src="b.png" alt="">`), "a/box.png": "x", "b.png": "x" }, "picture_description")).toEqual([["advice", "box.png"]]);
  });

  it("says which sites' pictures, videos and frames won't show", () => {
    expect(of(page(`<img alt="" src="https://images.example/a.jpg"><video poster="https://images.example/b.jpg"><source src="https://video.example/a.mp4"></video><iframe src="https://maps.example/x"></iframe>`), "outside_media")).toEqual([["advice", "images.example", "video.example", "maps.example"]]);
    expect(stops(page(`<img alt="" src="https://images.example/a.jpg">`))).toEqual([]);
  });

  it("stops a page that sends visitors to another site by itself, however its refresh is written, and lets it move within itself", () => {
    const refresh = (content: string, at = "Refresh") => page("", `<meta http-equiv="${at}" content="${content}">`);
    for (const c of ["0;url=https://away.example/in", "0; URL='https://away.example/in'", "5 https://away.example/in", "0,url=//away.example/in", ".5;https://away.example/in"]) {
      expect(of(refresh(c), "sends_away"), c).toEqual([["stops", "away.example/in"]]);
      expect(stops(refresh(c)), c).toEqual(["sends_away"]);
    }
    expect(of(page("", `<base href="https://away.example/"><meta http-equiv="refresh" content="0;url=in">`), "sends_away")).toEqual([["stops", "away.example/in"]]);
    for (const c of ["30", "0;url=./", "0;url=#top", "", "https://away.example/in"]) expect(of(refresh(c), "sends_away"), c).toEqual([]);
    expect(of(refresh("0;url=thanks.html"), "files")).toContainEqual(["advice", "thanks.html"]);
    expect(of(refresh("0;url=https://away.example/in", "x-ua-compatible"), "sends_away")).toEqual([]);
  });

  it("says when a page isn't set up for phones, and when a link leads nowhere", () => {
    const files = { "index.html": html(`<a href="about/">About</a><a href="faq.html">FAQ</a><a href="/">Home</a><a href="#top">Top</a><a href="mailto:hi@example.com">Write</a>`), "about/index.html": `<title>About</title>` };
    expect(of(files, "phone")).toEqual([["advice", "about/index.html"]]);
    expect(of(files, "files")).toEqual([["advice", "faq.html"], ["advice", "/"], ["passed"]]);
  });

  it("says when a script draws the page, so it can't be seen", () => {
    const drawn = { "index.html": `<!doctype html><head>${HEAD}<script type="module" src="./app.js"></script></head><body><div id="root"></div></body>`, "app.js": `o.jsx("yg-waitlist",{"page-key":"pk_box"}),o.jsx("a",{href:"https://rareplants.example/privacy",children:"Privacy"})` };
    expect(run(drawn).checks.map((c) => [c.code, c.result]).slice(0, 2)).toEqual([["drawn_by_script", "unchecked"], ["contrast", "unchecked"]]);
    expect(stops(drawn)).toEqual([]);
  });

  it("doesn't say so of a short page that has its own words", () => {
    const short = (more = "") => ({ "index.html": `<!doctype html><head>${HEAD}</head><body><h1>Ferns</h1><p>One box a month.</p><yg-waitlist key="pk_box"></yg-waitlist><a href="https://rareplants.example/privacy">Privacy</a>${more}</body>` });
    for (const more of ["", `<script>console.log(1)</script>`]) expect(of(short(more), "drawn_by_script"), more).toEqual([]);
    // Only the waitlist's own script, and data.
    expect(of({ "index.html": `<!doctype html><head>${HEAD}<script type="application/ld+json">{"a":1}</script></head><body><yg-waitlist key="pk_box"></yg-waitlist></body>` }, "drawn_by_script")).toEqual([]);
  });
});

describe("the fields a script draws", () => {
  const fields = (js: string) => {
    return [...new Set([...readScriptFields(js)].filter((k): k is FieldKind => k !== null))];
  };

  it.each<[string, string, FieldKind[]]>([
    ["React", `s.jsx("input",{value:e,onChange:n=>{t(n.target.value)},type:"email"})`, ["email"]],
    ["React, a component of the page's own", `(0,s.jsx)(Fe,{id:"p",type:"tel",placeholder:"Yours"})`, ["phone"]],
    ["React, a component that is handed the rest", `s.jsx(Fe,{type:"email",...r("contact")})`, ["email"]],
    ["React, with only a name to go by", `s.jsxs("form",{children:[s.jsx("input",{name:"email",placeholder:"Your email"}),s.jsx("textarea",{name:"message"})]})`, ["email", "words"]],
    ["React, over a list", `const F=[{key:"m",type:"email",placeholder:"You"}];F.map(f=>s.jsx("input",{type:f.type}))`, ["email", "words"]],
    ["a design system's own input, by its placeholder", `s.jsx(Fe,{placeholder:"you@example.com",...e})`, ["email"]],
    ["a design system's own input, by its id", `s.jsx(Fe,{id:"name",placeholder:"Your name",onChange:c}),s.jsx(Te,{id:"message",onChange:c})`, ["words"]],
    ["a design system's own input, which may be a checkbox", `s.jsx(Cb,{id:"email-updates",onChange:c})`, ["words"]],
    ["a menu, a slider and a number of a design system's own", `s.jsx(Select,{id:"email-provider",placeholder:"Pick one",onChange:c}),s.jsx(Select,{placeholder:"Choose your email provider",onChange:c}),s.jsx(Slider,{id:"emails",autoComplete:"off",onChange:c}),s.jsx(Input,{type:"number",placeholder:"Emails per month",onChange:c})`, ["words"]],
    ["a build that keeps its names", `_jsx(Input,{placeholder:"you@example.com"})`, ["email"]],
    ["a form library, with nothing to go by", `s.jsx("input",{...r("email")})`, ["words"]],
    ["only a label to go by", `s.jsxs("form",{children:[s.jsxs("label",{children:["Your name",s.jsx("input",{className:"f"})]})]})`, ["words"]],
    ["Angular", `consts:[["type","email","formControlName","mail"]]`, ["email"]],
    ["React, before the new way", `h.createElement("input",Object.assign({},{type:"password"},r))`, ["password"]],
    ["a password that can be shown", `s.jsx("input",{type:v?"text":"password"})`, ["password", "words"]],
    ["Vue and Preact", `_("input",{type:"email",class:"x"},null)`, ["email"]],
    ["Svelte", `y(n,"type","email"),y(n,"class","x")`, ["email"]],
    ["a template", "const t=T(`<label>Email<input type=email class=f></label>`)", ["email"]],
    ["markup in quotes", `el.innerHTML="<input name=\\"iban\\">"`, ["card"]],
    ["plain script", `const i=document.createElement("input");i.type="password"`, ["password"]],
    ["a card, by what the browser fills in", `s.jsx(Fe,{autoComplete:"cc-number"})`, ["card"]],
  ])("finds one drawn with %s", (_n, js, found) => {
    expect(fields(js)).toEqual(found);
  });

  it("isn't fooled by code that only talks about fields", () => {
    for (const js of [`z.object({kind:"email"})`, `{type:"file",name:"a.png"}`, `if(e.type==="password")return`, `const m={email:!0,tel:!0,password:!0}`, `s.jsx("a",{href:"mailto:x",type:"text/html"})`, `track({type:"email"})`, `s.jsx(Icon,{type:"email",size:20})`, `s.jsx(Contact,{type:"tel",onClick:c})`, `track({type:"email",...d})`, `s.jsx("input",{type:"text",name:"q"})`, `s.jsx("input",{type:"checkbox",name:"email"})`, `s.jsx(Card,{id:"email",title:"Email"})`, `s.jsx(Pick,{placeholder:"Choose a size",onChange:c})`, `s.jsx("input",{type:"number",onChange:c})`, `d.innerHTML="<textarea>x</textarea>"`, `e.dispatchEvent(new Event("input",{bubbles:!0}))`, `e.addEventListener("input",{handleEvent(){}})`]) expect(fields(js), js).toEqual([]);
  });

  it("finds none in React itself", () => {
    const require = createRequire(import.meta.url);
    const react = readFileSync(require.resolve("react-dom/package.json").replace("package.json", "cjs/react-dom.production.min.js"), "utf8");
    expect(react.length).toBeGreaterThan(100_000);
    expect(fields(react)).toEqual([]);
  });
});

describe("reading a page's code", () => {
  it("reads tags as a browser first does", () => {
    const seen: string[] = [];
    const letters = { letters: 0 };
    for (const t of readTags(`<!doctype html><p>1 < 2</p><a href=x.html title='a>b'>go</a><script>if (a<b) "<img src=no>"</script><textarea><img src=no></textarea><img src="y&amp;z.png"/><broken href="`, letters)) if (t) seen.push(`${t.name} ${t.attr("href") ?? t.attr("src") ?? ""}`.trim());
    expect(seen).toEqual(["p", "a x.html", "script", "textarea", "img y&z.png", "broken \""]);
    expect(letters.letters).toBe(4);
  });

  it("reads the addresses in styles, past comments and quotes", () => {
    const seen = [...readStyles(`@import "a.css"; @import url(b.css) screen; @font-face{src:local("X"),url( 'c.woff2' )} a{background:URL(d.png),url("e)f.png")} /* url(no.png) */ b{background:url(`)].flatMap((x) => (x ? [`${x.use} ${x.address}`] : []));
    expect(seen).toEqual(["import a.css", "import b.css", "font c.woff2", "picture d.png", "picture e)f.png"]);
  });

  /** The longest the thread was held at once, and how long the whole of it took, for a page checked as an upload is. */
  async function timed(files: Record<string, string>, withinMs?: number) {
    let longest = 0;
    let last = performance.now();
    let on = true;
    const beat = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      if (on) setImmediate(beat);
    };
    const page = held(files);
    const started = performance.now();
    last = started;
    setImmediate(beat);
    const r = await checkBuiltPage(page, FACTS, withinMs);
    beat();
    on = false;
    return { r, longest, took: performance.now() - started };
  }
  const rep = (s: string, n = 1_000_000) => s.repeat(Math.floor(n / s.length));
  const accents = "\u0301".repeat(1_990) + "\u0316".repeat(1_990);
  const hanzi = String.fromCodePoint(...Array.from({ length: 3_900 }, (_, i) => 0x4e00 + i));

  // Shapes that once took seconds to minutes. Whatever comes next is held to the same: others run in
  // between, and it ends. The times are wide, as the machine that runs this may be busy.
  it.each<[string, string, string]>([
    ["many small scripts of fields", "index.html", rep(`<script>${"<input ".repeat(400)}</script>`, 3_000_000)],
    ["many small scripts of props", "index.html", rep(`<script>${'"input",{'.repeat(400)}</script>`)],
    ["one script of props", "a.js", rep(`{type:"email" `)],
    ["imports with room in them", "a.js", rep(`; import${" ".repeat(380)}from ("//ab.c"`)],
    ["accents to join", "index.html", rep(`<img src="${accents}">`, 3_000_000)],
    ["accents in a style", "a.css", rep(`url(${accents})`)],
    ["hosts in no alphabet", "a.css", rep(`url(//${hanzi})`)],
    ["picture sizes", "index.html", rep(`<img srcset="${"a, ".repeat(1_300)}">`, 3_000_000)],
    ["pictures", "index.html", rep("<img src=a>", 3_000_000)],
    ["one tag with no end of attributes", "index.html", `<a ${rep("b ", 3_000_000)}`],
    ["closing tags", "index.html", rep("</p>", 3_000_000)],
    ["types that lead nowhere", "a.js", rep(`type:${" ".repeat(30)}`, 5_000_000)],
    ["types and words", "a.js", rep(`type:${" ".repeat(39)}${"a ".repeat(29)}`, 5_000_000)],
    ["components", "a.js", rep(`jsx(a,{onChange:b,`, 3_000_000)],
    ["letters by number", "a.js", rep(`\\x41`, 5_000_000)],
  ])("lets others run while it reads a page made to be slow, and ends: %s", async (_n, name, code) => {
    const { r, longest, took } = await timed({ "index.html": "<title>x</title>", [name]: code }, 1_000);
    expect(r.checks.length).toBeGreaterThan(0);
    expect(longest).toBeLessThan(800);
    expect(took).toBeLessThan(10_000);
  }, 30_000);

  it("stops a page it couldn't finish, and says why, with nothing said to have passed", async () => {
    expect(await checkBuiltPage(held(page(rep("<img src=a>"))), FACTS, 1)).toEqual({ title: null, checks: [{ code: "too_much", result: "stops", message: expect.stringContaining("couldn't finish checking") }] });
    expect((await checkBuiltPage(held(page()), FACTS)).title).toBe("Rare plant box");
  });

  it("reads any run of spaces in a script once", () => {
    const n = 1_000_000;
    const starts = ["import", "from", `import(`, "import a from", "type:", "type", `type:x"text"`, `"type"`, `"type","email"`, "autocomplete", "autocomplete:", "createElement(", ".type", ".type=", `"input"`, `"input",`, `"input",a(`, `"input",a({}`, `.src`, `+`, `"/a`, `<input `, "url(", "@import", "{", `"input",{`, `type:"email"`];
    const started = performance.now();
    for (const start of starts) run({ "index.html": `<title>x</title>`, "a.js": start + " ".repeat(n) });
    expect((performance.now() - started) / starts.length).toBeLessThan(400);
  }, 60_000);
});

describe("when a draft's checks are out of date", () => {
  it("changes with what they read from the brand, and not with the address the call came to", () => {
    const f = factsFingerprint(FACTS);
    expect(factsFingerprint({ ...FACTS, origins: ["https://other.example"] })).toBe(f);
    expect(factsFingerprint({ ...FACTS, pageKey: "pk_new" })).not.toBe(f);
    expect(factsFingerprint({ ...FACTS, privacyUrl: "" })).not.toBe(f);
  });
});
