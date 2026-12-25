import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { BuiltPageCheckCode } from "@/lib/types/builtPage";
import { checkBuiltPage, factsFingerprint, type CheckFacts } from "./checks";
import { readScriptFields, readStyles, readTags, type FieldKind } from "./markup";

const FACTS: CheckFacts = { privacyUrl: "https://www.rareplants.example/privacy/", privacyPlace: "Sending", pageKey: "pk_box", origins: ["https://app.example"] };
const HEAD = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rare plant box</title><script src="https://app.example/sites.js" defer></script>`;
const BODY = `<h1>Rare plant box</h1><p>${"A small box of unusual plants, posted each month. ".repeat(5)}</p><yg-waitlist key="pk_box"></yg-waitlist><a href="https://rareplants.example/privacy">Privacy</a>`;
const html = (body = "", head = "") => `<!doctype html><html lang="en"><head>${HEAD}${head}</head><body>${BODY}${body}</body></html>`;

function run(files: Record<string, string>, facts: Partial<CheckFacts> = {}) {
  const enc = new TextEncoder();
  return checkBuiltPage(new Map(Object.entries(files).map(([k, v]) => [k, enc.encode(v)])), { ...FACTS, ...facts });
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
  });

  it("a title that only names a drawing", () => {
    expect(stops({ "index.html": html(`<svg><title>Menu</title></svg>`).replace("<title>Rare plant box</title>", "") })).toEqual(["title"]);
    expect(run({ "index.html": html().replace("<title>Rare plant box</title>", "<svg/><title>After</title>") }).title).toBe("After");
  });

  it("a file its scripts ask for from the top, when it's in the folder; one that isn't is advice", () => {
    const js = `s.jsx("img",{src:"/hero.png",alt:""}),s.jsx("img",{src:"/gone.png"}),fetch(base+"/data.json"),x("//cdn.example/a.png")`;
    const files = { ...page("", `<script type="module" src="./app.js"></script>`), "app.js": js, "hero.png": "x", "data.json": "{}" };
    expect(of(files, "files")).toEqual([["stops", "/hero.png"], ["advice", "/gone.png"]]);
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
    ["any words, in a form", `<form action="https://forms.example"><textarea></textarea></form>`, "a text field in a form in index.html"],
  ])("a form of its own: %s", (_n, field, name) => {
    expect(of(page(field), "own_form")).toEqual([["stops", name]]);
  });

  it("no stop for a field that asks for nothing of a person's own", () => {
    const fine = `<form><input type="range"><input type="checkbox"><input type="number"><input type="search"><select><option>1</option></select><button>Go</button></form><input type="text" id="grams"><!-- <input type="email"> -->`;
    expect(of(page(fine), "own_form")).toEqual([["passed"]]);
    // Looking something up, and a kind of phone.
    for (const look of [`<form role="search"><input name="term"></form>`, `<form><input name="q"></form>`, `<input id="mobile-search">`, `<input id="phone-model">`]) expect(of(page(look), "own_form"), look).toEqual([["passed"]]);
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
    for (const code of [`import{a as b}from"https://esm.example/a"`, `x();import "https://cdn.example/a.js"`, `const m=await import("https://cdn.example/a.mjs")`, `j.async=true;j.src=\n'https://www.googletagmanager.com/gtm.js?id='+i;`]) expect(js(code)[0]![0], code).toBe("stops");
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

  it("says when a page isn't set up for phones, and when a link leads nowhere", () => {
    const files = { "index.html": html(`<a href="about/">About</a><a href="faq.html">FAQ</a><a href="/">Home</a><a href="#top">Top</a><a href="mailto:hi@example.com">Write</a>`), "about/index.html": `<title>About</title>` };
    expect(of(files, "phone")).toEqual([["advice", "about/index.html"]]);
    expect(of(files, "files")).toEqual([["advice", "faq.html", "/"], ["passed"]]);
  });

  it("says when a script draws the page, so it can't be seen", () => {
    const drawn = { "index.html": `<!doctype html><head>${HEAD}<script type="module" src="./app.js"></script></head><body><div id="root"></div></body>`, "app.js": `o.jsx("yg-waitlist",{"page-key":"pk_box"}),o.jsx("a",{href:"https://rareplants.example/privacy",children:"Privacy"})` };
    expect(run(drawn).checks.map((c) => [c.code, c.result]).slice(0, 2)).toEqual([["drawn_by_script", "unchecked"], ["contrast", "unchecked"]]);
    expect(stops(drawn)).toEqual([]);
  });
});

describe("the fields a script draws", () => {
  const fields = (js: string) => {
    const out: FieldKind[] = [];
    readScriptFields(js, (k) => out.push(k));
    return out;
  };

  it.each<[string, string, FieldKind[]]>([
    ["React", `s.jsx("input",{value:e,onChange:n=>{t(n.target.value)},type:"email"})`, ["email"]],
    ["React, a component of the page's own", `(0,s.jsx)(Fe,{id:"p",type:"tel",placeholder:"Yours"})`, ["phone"]],
    ["React, a component that is handed the rest", `s.jsx(Fe,{type:"email",...r("contact")})`, ["email"]],
    ["React, with only a name to go by", `s.jsxs("form",{children:[s.jsx("input",{name:"email",placeholder:"Your email"}),s.jsx("textarea",{name:"message"})]})`, ["email"]],
    ["React, over a list", `const F=[{key:"m",type:"email",placeholder:"You"}];F.map(f=>s.jsx("input",{type:f.type}))`, ["email"]],
    ["Angular", `consts:[["type","email","formControlName","mail"]]`, ["email"]],
    ["React, before the new way", `h.createElement("input",Object.assign({},{type:"password"},r))`, ["password"]],
    ["a password that can be shown", `s.jsx("input",{type:v?"text":"password"})`, ["password"]],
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
    for (const js of [`z.object({kind:"email"})`, `{type:"file",name:"a.png"}`, `if(e.type==="password")return`, `const m={email:!0,tel:!0,password:!0}`, `s.jsx("a",{href:"mailto:x",type:"text/html"})`, `track({type:"email"})`, `s.jsx(Icon,{type:"email",size:20})`, `s.jsx(Contact,{type:"tel",onClick:c})`, `track({type:"email",...d})`, `s.jsx("input",{type:"text",name:"q"})`]) expect(fields(js), js).toEqual([]);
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
    const { letters } = readTags(`<!doctype html><p>1 < 2</p><a href=x.html title='a>b'>go</a><script>if (a<b) "<img src=no>"</script><textarea><img src=no></textarea><img src="y&amp;z.png"/><broken href="`, (t) => seen.push(`${t.name} ${t.attr("href") ?? t.attr("src") ?? ""}`.trim()));
    expect(seen).toEqual(["p", "a x.html", "script", "textarea", "img y&z.png", "broken \""]);
    expect(letters).toBe(4);
  });

  it("reads the addresses in styles, past comments and quotes", () => {
    const seen: string[] = [];
    readStyles(`@import "a.css"; @import url(b.css) screen; @font-face{src:local("X"),url( 'c.woff2' )} a{background:URL(d.png),url("e)f.png")} /* url(no.png) */ b{background:url(`, (address, use) => seen.push(`${use} ${address}`));
    expect(seen).toEqual(["import a.css", "import b.css", "font c.woff2", "picture d.png", "picture e)f.png"]);
  });

  it("takes no longer over a script made to be slow, whatever run of spaces it repeats", () => {
    const n = 1_000_000;
    const starts = ["import", "from", `import(`, "import a from", "type:", "type", `type:x"text"`, `"type"`, `"type","email"`, "autocomplete", "autocomplete:", "createElement(", ".type", ".type=", `"input"`, `"input",`, `"input",a(`, `"input",a({}`, `.src`, `+`, `"/a`, `<input `, "url(", "@import", "{", `"input",{`, `type:"email"`];
    const started = performance.now();
    for (const start of starts) {
      for (const js of [start + " ".repeat(n), (start + " ".repeat(30)).repeat(Math.floor(n / (start.length + 30))), start.repeat(Math.floor(n / start.length))]) run({ "index.html": `<title>x</title>`, "a.js": js });
    }
    expect((performance.now() - started) / (starts.length * 3)).toBeLessThan(250);
  }, 60_000);

  it("takes no longer over a page made to be slow", () => {
    const n = 1_000_000;
    const rep = (s: string) => s.repeat(Math.floor(n / s.length));
    const started = performance.now();
    run({ "index.html": rep("<div>"), "a.html": rep("<!--"), "b.html": rep("<title>x"), "c.html": rep(`<a b='c" `), "d.html": `<img srcset="${rep("a 1x,")}">`, "a.css": rep("url(a"), "b.css": rep("/*"), "a.js": rep(`type:"email"}`), "b.js": rep("type      ") });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("when a draft's checks are out of date", () => {
  it("changes with what they read from the brand, and not with the address the call came to", () => {
    const f = factsFingerprint(FACTS);
    expect(factsFingerprint({ ...FACTS, origins: ["https://other.example"] })).toBe(f);
    expect(factsFingerprint({ ...FACTS, pageKey: "pk_new" })).not.toBe(f);
    expect(factsFingerprint({ ...FACTS, privacyUrl: "" })).not.toBe(f);
  });
});
