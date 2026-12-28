import { describe, expect, it } from "vitest";
import { bodyToHtml, escapeHtml } from "@/lib/email/emailRender";
import { isLinkCode, isShownAddressTagged } from "./code";
import { campaignSlug, codeOf, linkCode, makeLinkTagger, ownPages, type OwnPages } from "./tag";

/** Harbour Kiln, a pottery studio. Its site is harbourkiln.example; YouGrow's own address is launch.example. */
const SEND = { kind: "post", channel: "linkedin", id: "post:ws_1:plan_1:node_1", title: "A team day in clay" } as const;
const CODE = codeOf(SEND);
const TAG = `utm_source=linkedin&utm_medium=social&utm_campaign=a-team-day-in-clay&utm_content=${CODE}`;
const HTML_TAG = TAG.replace(/&/g, "&amp;");

const kiln = (over: Partial<Parameters<typeof ownPages>[0]> = {}): OwnPages =>
  ownPages({
    tenantId: "ten_kiln",
    tenant: {
      rootDomain: "harbourkiln.example",
      allowedOrigins: ["https://harbourkiln.example", "https://harbourkiln.studio"],
      emailSenderConfig: {
        domains: [
          { domain: "post.kilnmail.example", status: "verified" },
          { domain: "notyet.example", status: "pending" },
        ],
      },
    },
    linkDomains: ["bookings.example"],
    ideas: new Map([["cmp_clay", "page"], ["ul-updates", "private"]]),
    platform: "launch.example",
    ...over,
  });
const tagger = makeLinkTagger(SEND, kiln());
const { text, html, body } = tagger;
/** The address a link goes out with. */
const urlFrom = (t: ReturnType<typeof makeLinkTagger>) => (address: string) =>
  /^<a href="([^"]*)">x<\/a>$/.exec(t.html(`<a href="${escapeHtml(address)}">x</a>`))![1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const url = urlFrom(tagger);
const leavesAlone = (address: string) => {
  expect(url(address), address).toBe(address);
  expect(text(`See ${address} today`), address).toBe(`See ${address} today`);
  expect(html(`<p><a href="${address}">Look</a></p>`), address).toBe(`<p><a href="${address}">Look</a></p>`);
};

describe("what a tag says", () => {
  it("names the post, the newsletter or the journey's email, the same way every time", () => {
    expect(CODE).toMatch(/^yg-[0-9a-hjkmnp-tv-z]{8}$/);
    expect(codeOf({ ...SEND })).toBe(CODE);
    expect(codeOf({ ...SEND, title: "Renamed since", channel: "x" })).toBe(CODE);
    expect(codeOf({ kind: "journey", id: "lcj_1", step: "s1", title: "Welcome" })).toBe(linkCode("journey", "lcj_1", "s1"));
    const all = [CODE, linkCode("post", "b"), linkCode("newsletter", SEND.id), linkCode("journey", "lcj_1", "s1"), linkCode("journey", "lcj_1", "s2"), linkCode("journey", "lcj_1s", "1")];
    expect(new Set(all).size).toBe(all.length);
    for (const c of all) expect(isLinkCode(c)).toBe(true);
  });

  it("says where it went in the words Insights reads: X is x.com, never a plain x", () => {
    const query = (send: Parameters<typeof makeLinkTagger>[0]) => Object.fromEntries(new URL(urlFrom(makeLinkTagger(send, kiln()))("https://harbourkiln.example/classes")).searchParams);
    expect(query(SEND)).toEqual({ utm_source: "linkedin", utm_medium: "social", utm_campaign: "a-team-day-in-clay", utm_content: CODE });
    expect(query({ ...SEND, channel: "x" })).toMatchObject({ utm_source: "x.com", utm_medium: "social", utm_content: CODE });
    expect(query({ kind: "newsletter", id: "nl_1", title: "Spring glazes" })).toMatchObject({ utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring-glazes" });
    expect(query({ kind: "journey", id: "lcj_1", step: "s1", title: "First class" })).toMatchObject({ utm_source: "email", utm_medium: "email", utm_campaign: "first-class" });
  });

  it("makes a campaign name a person can read, in any script", () => {
    expect(campaignSlug("A team day in clay", "post")).toBe("a-team-day-in-clay");
    expect(campaignSlug("  What's new: Café & “Glaze” – 50% off!  ", "post")).toBe("whats-new-cafe-glaze-50-off");
    expect(campaignSlug("春の陶芸教室", "post")).toBe("春の陶芸教室");
    expect(campaignSlug("🎉 !!!", "post")).toBe("post");
    expect(campaignSlug("", "newsletter")).toBe("newsletter");
  });

  it("drops tokens and merge tags, so no name can get into a link", () => {
    expect(campaignSlug("Hi *|FNAME|*, your class is ready", "newsletter")).toBe("hi-your-class-is-ready");
    expect(campaignSlug("{{first_name}}, a seat at the wheel", "email")).toBe("a-seat-at-the-wheel");
    expect(campaignSlug("{{user.first_name|Ana}} *|FNAME|*", "email")).toBe("email");
  });

  it("cuts a long name at a word, and one with no spaces where it must", () => {
    const long = campaignSlug("Everything we learned from teaching two hundred beginners to throw their very first bowl", "post");
    expect(long).toBe("everything-we-learned-from-teaching-two-hundred-beginners-to");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(campaignSlug("x".repeat(200), "post")).toBe("x".repeat(60));
    const wide = campaignSlug("陶".repeat(200), "post");
    expect(wide.length).toBeGreaterThan(10);
    expect(encodeURIComponent(wide).length).toBeLessThanOrEqual(150);
  });
});

describe("whose page it is", () => {
  it.each([
    "https://harbourkiln.example/classes",
    "https://www.harbourkiln.example/classes",
    "https://shop.harbourkiln.example/mugs/blue",
    "https://harbourkiln.studio/visit",
    "https://post.kilnmail.example/spring",
    "https://my.bookings.example/harbour-kiln",
    "https://harbourkiln.example:8443/classes",
  ])("tags the brand's own page: %s", (address) => {
    expect(url(address)).toBe(`${address}?${TAG}`);
  });

  it.each([
    "https://elsewhere.example/classes",
    "https://notyet.example/classes",
    "https://harbourkiln.example.elsewhere.example/classes",
    "https://evilharbourkiln.example/classes",
    "https://harbourkiln.example@elsewhere.example/classes",
    "https://ana:clay@harbourkiln.example/classes",
    "https://elsewhere.example/?next=https://harbourkiln.example/classes",
    "https://elsewhere.example/share?url=https%3A%2F%2Fharbourkiln.example%2Fclasses",
    "https://www.linkedin.com/company/harbour-kiln",
  ])("leaves someone else's alone: %s", leavesAlone);

  it("tags its own YouGrow page, never another brand's on the same address", () => {
    for (const own of ["https://launch.example/waitlist/cmp_clay", "https://launch.example/waitlist/cmp_clay/", "https://launch.example/waitlist/cmp_clay/pt-br", "https://www.launch.example/waitlist/cmp_clay"]) {
      expect(url(own)).toBe(`${own}?${TAG}`);
    }
    expect(url("https://launch.example/waitlist/cmp_clay?t=ten_kiln")).toBe(`https://launch.example/waitlist/cmp_clay?t=ten_kiln&${TAG}`);
    leavesAlone("https://launch.example/waitlist/cmp_other");
    leavesAlone("https://launch.example/waitlist/cmp_other?t=ten_other");
    leavesAlone("https://launch.example/waitlist/cmp_clay?t=ten_other");
    leavesAlone("https://launch.example/waitlist/ul-updates");
    leavesAlone("https://launch.example/waitlist/cmp_clay/preview");
    leavesAlone("https://launch.example/waitlist/cmp_clay/confirm?token=abc");
    leavesAlone("https://launch.example/embed/cmp_clay");
    leavesAlone("https://launch.example/");
    leavesAlone("https://otherbrand.launch.example/");
  });

  it("knows another brand's page by the brand it names, whatever the address", () => {
    leavesAlone("https://harbourkiln.example/waitlist/cmp_other?t=ten_other");
    leavesAlone("https://harbourkiln.example/waitlist/ul-updates");
    expect(url("https://harbourkiln.example/waitlist/spring")).toBe(`https://harbourkiln.example/waitlist/spring?${TAG}`);
  });

  it("for the brand whose site is the copy's own address, tags the site and still not other brands' pages", () => {
    const own = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: "launch.example", allowedOrigins: ["https://launch.example"] }, ideas: new Map([["cmp_ours", "page"]]) })));
    for (const page of ["https://launch.example/features/email", "https://www.launch.example/help", "https://launch.example/waitlist/cmp_ours"]) expect(own(page)).toBe(`${page}?${TAG}`);
    for (const other of [
      "https://launch.example/waitlist/cmp_clay",
      "https://launch.example/room/r-abcdefghijklmnopqrstuvwx",
      "https://launch.example/looks/ten_kiln",
      "https://launch.example/embed/cmp_ours",
      "https://launch.example/report?page=cmp_clay",
      "https://launch.example/invite/abc123",
      "https://launch.example/api/v2/users",
      "https://harbourkiln.launch.example/",
    ]) expect(own(other), other).toBe(other);
  });

  it("a copy run on a subdomain of the brand's own site leaves the rest of that site the brand's", () => {
    const own = urlFrom(makeLinkTagger(SEND, kiln({ platform: "grow.harbourkiln.example" })));
    expect(own("https://shop.harbourkiln.example/mugs")).toBe(`https://shop.harbourkiln.example/mugs?${TAG}`);
    expect(own("https://grow.harbourkiln.example/waitlist/cmp_clay")).toBe(`https://grow.harbourkiln.example/waitlist/cmp_clay?${TAG}`);
    expect(own("https://grow.harbourkiln.example/waitlist/cmp_other")).toBe("https://grow.harbourkiln.example/waitlist/cmp_other");
  });

  it("never takes a site many businesses share for the brand's own", () => {
    // A website is kept as its host alone, so the brand's page on one of these can't be told from the next business's.
    for (const [website, path] of [
      ["etsy.com", "shop/harbourkiln"],
      ["www.etsy.com", "shop/harbourkiln"],
      ["harbourkiln.etsy.com", "listing/1"],
      ["instagram.com", "harbourkiln"],
      ["linktr.ee", "harbourkiln"],
      ["sites.google.com", "view/harbourkiln"],
      ["amazon.co.uk", "harbourkiln"],
      ["github.com", "harbourkiln"],
      ["calendly.com", "harbourkiln"],
      ["squarespace.com", "templates"],
    ] as const) {
      const shared = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: website, allowedOrigins: [`https://${website}`] }, linkDomains: [website] })));
      for (const page of [`https://${website}/${path}`, `https://${website}/someone-else`, `https://www.${website}/`]) expect(shared(page), page).toBe(page);
    }
  });

  it.each(["squarespace.com", "teachable.com", "substack.com", "notion.site", "github.io", "myshopify.com", "vercel.app"])("on %s, where each business has a sub-domain, tags the brand's and nobody else's", (builder) => {
    for (const own of [{ tenant: { rootDomain: `harbourkiln.${builder}` } }, { tenant: { rootDomain: "", allowedOrigins: [`https://harbourkiln.${builder}`] } }]) {
      const at = urlFrom(makeLinkTagger(SEND, kiln({ ...own, linkDomains: [] })));
      expect(at(`https://harbourkiln.${builder}/visit`)).toBe(`https://harbourkiln.${builder}/visit?${TAG}`);
      for (const other of [`https://glazeco.${builder}/`, `https://not-harbourkiln.${builder}/`, `https://${builder}/pricing`, `https://www.${builder}/`]) expect(at(other), other).toBe(other);
    }
  });

  it("a connected app on a host of its own is the brand's, and its neighbours aren't", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ linkDomains: ["kiln-app.vercel.app"] })));
    expect(at("https://kiln-app.vercel.app/book")).toBe(`https://kiln-app.vercel.app/book?${TAG}`);
    expect(at("https://someone-else.vercel.app/")).toBe("https://someone-else.vercel.app/");
  });

  it.each(["vercel.app", "beehiiv.com", "co.uk", "example"])("a website written as only %s makes nobody's page the brand's", (website) => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: website }, linkDomains: [] })));
    for (const other of [`https://harbourkiln.${website}/`, `https://glazeco.${website}/visit`]) expect(at(other), other).toBe(other);
  });

  it("a website on a sub-domain says nothing about the rest of the site, and a verified sending domain says it all", () => {
    const website = { rootDomain: "book.harbourkiln.example" };
    const typed = urlFrom(makeLinkTagger(SEND, kiln({ tenant: website })));
    for (const page of ["https://book.harbourkiln.example/saturday", "https://www.book.harbourkiln.example/", "https://eu.book.harbourkiln.example/"]) expect(typed(page)).toBe(`${page}?${TAG}`);
    for (const page of ["https://harbourkiln.example/", "https://shop.harbourkiln.example/mugs"]) expect(typed(page), page).toBe(page);
    const proven = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { ...website, emailSenderConfig: { domains: [{ domain: "mail.harbourkiln.example", status: "verified" }] } } })));
    for (const page of ["https://harbourkiln.example/", "https://shop.harbourkiln.example/mugs"]) expect(proven(page)).toBe(`${page}?${TAG}`);
  });

  it("knows an address that ends its host with a full stop", () => {
    expect(url("https://harbourkiln.example./classes")).toBe(`https://harbourkiln.example./classes?${TAG}`);
    const own = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: "launch.example" } })));
    expect(own("https://launch.example./waitlist/cmp_other")).toBe("https://launch.example./waitlist/cmp_other");
  });
});

describe("links left alone on the brand's own site", () => {
  it.each([
    ["one with a tag", "https://harbourkiln.example/classes?utm_source=poster"],
    ["one with any utm at all", "https://harbourkiln.example/classes?day=sat&UTM_Term=clay"],
    ["one tagged after the #", "https://harbourkiln.example/#/classes?utm_campaign=poster"],
    ["one tagged for another tool", "https://harbourkiln.example/classes?mtm_campaign=poster"],
    ["unsubscribe", "https://harbourkiln.example/unsubscribe?u=abc"],
    ["unsubscribe, as a file", "https://harbourkiln.example/mail/unsubscribe.php"],
    ["opt out", "https://harbourkiln.example/opt_out"],
    ["preferences", "https://harbourkiln.example/email-preferences"],
    ["preferences in an app", "https://harbourkiln.example/app#/preferences"],
    ["a preference centre", "https://harbourkiln.example/preference-centre"],
    ["email settings", "https://harbourkiln.example/account/email-settings"],
    ["a subscription to manage", "https://harbourkiln.example/manage-subscription"],
    ["unsubscribe, in more words", "https://harbourkiln.example/newsletter-unsubscribe"],
    ["unsubscribe from the lot", "https://harbourkiln.example/unsubscribe-from-all"],
    ["confirm", "https://harbourkiln.example/confirm-email/abc"],
    ["verify", "https://harbourkiln.example/account/verify"],
    ["a new password", "https://harbourkiln.example/reset-password"],
    ["a referral", "https://harbourkiln.example/classes?ref=ANA12"],
    ["a referral in the path", "https://harbourkiln.example/refer/ana-12"],
    ["an invite", "https://harbourkiln.example/invite/8f2k"],
    ["YouGrow's own invite", "https://harbourkiln.example/start?yg_invite=8f2k"],
    ["the page as one person sees it once they have confirmed", "https://harbourkiln.example/launch?yg_verified=1&yg_rt=ANA12"],
    ["the same, before they have a link to share", "https://harbourkiln.example/launch?yg_verified=1"],
    ["a token", "https://harbourkiln.example/start?access_token=8f2k"],
    ["a token after the #", "https://harbourkiln.example/start#id_token=8f2k"],
    ["a signed token by any name", "https://harbourkiln.example/start?s=eyJhbGciOiJI.eyJzdWIiOiIx.c2ln"],
    ["a signed address", "https://harbourkiln.example/files/list.pdf?X-Amz-Expires=60&X-Amz-Signature=9f"],
    ["a one-time code", "https://harbourkiln.example/start?code=482913"],
    ["somebody's email address", "https://harbourkiln.example/start?email=ana%40example.com"],
    ["an API address", "https://harbourkiln.example/api/classes"],
    ["a merge tag", "https://harbourkiln.example/hello?n=*%7CFNAME%7C*"],
    ["a token written in percent codes", "https://harbourkiln.example/hello?n=%7B%7Bfirst_name%7D%7D"],
    ["a percent sign that starts nothing", "https://harbourkiln.example/hello?n=%recipient%"],
    ["http", "http://harbourkiln.example/classes"],
    ["no scheme", "harbourkiln.example/classes"],
    ["mailto", "mailto:hello@harbourkiln.example"],
    ["a phone number", "tel:+441234567890"],
    ["part of this page", "#classes"],
    ["nothing", ""],
  ])("%s", (_what, address) => leavesAlone(address));

  it.each(["{{user.first_name}}", "{{first_name|there}}", "*|FNAME|*", "<b>x</b>", "a b", 'a"b', "a\\b", "a^b", "[[name]]"])("an address holding %s", (token) => {
    for (const address of [`https://harbourkiln.example/hello?n=${token}`, `https://harbourkiln.example/${token}/classes`]) expect(url(address)).toBe(address);
  });

  it("one far too long to be an address", () => {
    const address = `https://harbourkiln.example/${"a".repeat(2_100)}`;
    expect(url(address)).toBe(address);
  });

  it("but a page about inviting people, or settings and subscriptions of other kinds, is a page like any other", () => {
    for (const page of ["invite", "refer", "settings/billing", "clay-subscriptions", "manage-your-studio"]) expect(url(`https://harbourkiln.example/${page}`)).toBe(`https://harbourkiln.example/${page}?${TAG}`);
    expect(url("https://harbourkiln.example/refer?class=wheel")).toBe(`https://harbourkiln.example/refer?class=wheel&${TAG}`);
  });
});

describe("where the tag goes in an address", () => {
  it.each([
    ["https://harbourkiln.example", `https://harbourkiln.example/?${TAG}`],
    ["https://harbourkiln.example/", `https://harbourkiln.example/?${TAG}`],
    ["https://harbourkiln.example#book", `https://harbourkiln.example/?${TAG}#book`],
    ["https://harbourkiln.example/classes#saturday", `https://harbourkiln.example/classes?${TAG}#saturday`],
    ["https://harbourkiln.example/classes?day=sat#top", `https://harbourkiln.example/classes?day=sat&${TAG}#top`],
    ["https://harbourkiln.example/classes?", `https://harbourkiln.example/classes?${TAG}`],
    ["https://harbourkiln.example/classes?day=sat&", `https://harbourkiln.example/classes?day=sat&${TAG}`],
    ["https://harbourkiln.example/#/book?class=2", `https://harbourkiln.example/?${TAG}#/book?class=2`],
    ["HTTPS://HarbourKiln.example/Classes", `HTTPS://HarbourKiln.example/Classes?${TAG}`],
    ["https://harbourkiln.example/caf%C3%A9?q=a%20b", `https://harbourkiln.example/caf%C3%A9?q=a%20b&${TAG}`],
  ])("%s", (before, after) => {
    expect(url(before)).toBe(after);
    expect(url(after)).toBe(after);
    expect(new URL(after).hash).toBe(new URL(before).hash);
  });
});

describe("a post's words", () => {
  const A = "https://harbourkiln.example/classes";
  const T = `${A}?${TAG}`;
  it.each([
    ["on its own", A, T],
    ["in a sentence", `Book at ${A} before Friday.`, `Book at ${T} before Friday.`],
    ["at the end of one", `Book at ${A}.`, `Book at ${T}.`],
    ["before a comma, a mark and an ellipsis", `${A}, ${A}! ${A}… ${A}...`, `${T}, ${T}! ${T}… ${T}...`],
    ["in brackets and quotes", `(${A}) [${A}] "${A}" '${A}' “${A}” <${A}>`, `(${T}) [${T}] "${T}" '${T}' “${T}” <${T}>`],
    ["with its own brackets", `${A}/(beginners) or (${A}/(beginners))`, `${A}/(beginners)?${TAG} or (${A}/(beginners)?${TAG})`],
    ["on lines of their own", `Two ways in:\n${A}\n${A}#kids\n\n#pottery`, `Two ways in:\n${T}\n${A}?${TAG}#kids\n\n#pottery`],
    ["after a label or an emoji", `Link:${A} 👉${A}🎉`, `Link:${T} 👉${T}🎉`],
    ["beside someone else's", `${A} and https://elsewhere.example/classes`, `${T} and https://elsewhere.example/classes`],
  ])("tags an address %s", (_where, before, after) => {
    expect(text(before)).toBe(after);
    expect(text(after)).toBe(after);
  });

  it.each([
    `${A}{{next}}`,
    `${A}?n={{first_name}}`,
    `${A}*|FNAME|*`,
    `${A}é`,
    `${A}をご覧ください`,
    `xhttps://harbourkiln.example/classes`,
    `elsewhere.example/?to=${A}`,
    `http://elsewhere.example/?to=${A}`,
    `myapp://open?to=${A}`,
    `${A}),next`,
    `${A}(new times`,
    `No link at all, only harbourkiln.example.`,
    "",
  ])("leaves an address it can't be sure of alone: %s", (before) => {
    expect(text(before)).toBe(before);
  });

  it("changes nothing but the links", () => {
    const words = "Clay day 🎨\r\n\r\n  Café “spin” – 50% off & more…  \u00a0\t<3 #clay @harbourkiln\n1. one\n2. two";
    expect(text(words)).toBe(words);
    expect(text(`${words} ${A} ${words}`)).toBe(`${words} ${T} ${words}`);
  });
});

describe("an email's HTML", () => {
  const A = "https://harbourkiln.example/classes";
  const T = `${A}?${HTML_TAG}`;
  /** An address in the words: a link that still shows it as it was written. */
  const W = `<a href="${T}">${A}</a>`;

  it("tags its links, written as HTML writes them", () => {
    expect(html(`<p>Hi {{first_name}}, <a class="b" href="${A}" target="_blank">book</a></p>`)).toBe(`<p>Hi {{first_name}}, <a class="b" href="${T}" target="_blank">book</a></p>`);
    expect(html(`<a href='${A}?a=1&amp;b=2#x'>x</a>`)).toBe(`<a href='${A}?a=1&amp;b=2&amp;${HTML_TAG}#x'>x</a>`);
    expect(html(`<a href="${A}?a=1&b=2">x</a>`)).toBe(`<a href="${A}?a=1&b=2&amp;${HTML_TAG}">x</a>`);
    expect(html(`<A HREF = "${A}">x</A><map><area href="${A}"></map>`)).toBe(`<A HREF = "${T}">x</A><map><area href="${T}"></map>`);
  });

  it("makes an address in the words a link that shows the same words", () => {
    expect(html(`<p>Book at ${A}.</p>`)).toBe(`<p>Book at ${W}.</p>`);
    expect(html(`(${A}), ${A}&nbsp;now &ldquo;${A}&rdquo;`)).toBe(`(${W}), ${W}&nbsp;now &ldquo;${A}&rdquo;`);
    expect(html(`<td>${A}?a=1&amp;b=2#sat<br>${A}?a=1&b=2</td>`)).toBe(
      `<td><a href="${A}?a=1&amp;b=2&amp;${HTML_TAG}#sat">${A}?a=1&amp;b=2#sat</a><br><a href="${A}?a=1&b=2&amp;${HTML_TAG}">${A}?a=1&b=2</a></td>`,
    );
    expect(html(`${A}/o&#39;clock`)).toBe(`<a href="${A}/o&#39;clock?${HTML_TAG}">${A}/o&#39;clock</a>`);
  });

  it("changes the address, never the words a link shows", () => {
    expect(html(`<a href="${A}">${A}</a>`)).toBe(`<a href="${T}">${A}</a>`);
    expect(html(`<a href="${A}"><img src="https://harbourkiln.example/clay.png" alt="${A}"><b>${A}</b></a>`)).toBe(`<a href="${T}"><img src="https://harbourkiln.example/clay.png" alt="${A}"><b>${A}</b></a>`);
  });

  it.each([
    ["a picture's address", `<img src="${A}">`],
    ["a name that only ends in href", `<a data-href="${A}" title="${A}">x</a>`],
    ["another element's href", `<link href="${A}"><base href="${A}">`],
    ["a comment", `<!-- <a href="${A}">x</a> ${A} -->`],
    ["Outlook's own copy", `<!--[if mso]><v:rect href="${A}"><a href="${A}">x</a></v:rect><![endif]-->`],
    ["a style", `<style>@import url(${A}); a > b { color: red }</style>`],
    ["a script", `<script>go("${A}")</script>`],
    ["an example of code", `<pre>curl ${A}</pre><code>${A}</code>`],
    ["a link marked not to be tracked", `<a href="${A}" mc:disable-tracking>x</a>`],
    ["an address with no quotes", `<a href=${A}?a=1>x</a>`],
    ["a quote that never closes", `<a href="${A}>x</a> ${A}`],
    ["a tag that never closes", `<a href="${A}" ${A}`],
    ["a comment that never closes", `<!-- ${A} <a href="${A}">x</a>`],
    ["a style that never closes", `<style>a{} ${A} <a href="${A}">x</a>`],
    ["a token", `<a href="{{next_step.url}}">x</a><a href="${A}?n={{user.id}}">x</a><a href="*|UNSUB|*">x</a>`],
    ["an address cut by something we can't read", `${A}&copy;2026 ${A}&eacute;`],
    ["the footer", `<div data-vzb-footer="1"><div><a href="${A}">x</a></div>${A} <a href="{{unsubscribe_url}}">Unsubscribe</a></div>`],
  ])("leaves %s alone", (_what, before) => {
    expect(html(before)).toBe(before);
  });

  it("reads as far as a tag that never closes, and past a stray <", () => {
    expect(html(`<p>${A}</p> 2 < 3 <3 ${A} <a href="${A}`)).toBe(`<p>${W}</p> 2 < 3 <3 ${W} <a href="${A}`);
  });

  it("carries on after the footer, a comment and a style", () => {
    const skipped = `<style>a{}</style><!-- x --><div data-vzb-footer="1"><div>x</div></div>`;
    expect(html(`${skipped}<a href="${A}">x</a> ${A}`)).toBe(`${skipped}<a href="${T}">x</a> ${W}`);
  });

  it("tagging twice is the same as once, and taking the tag out gives back every character", () => {
    const email = `<!doctype html><!--[if mso]><i>${A}</i><![endif]--><table bgcolor=#fff><tr><td title='a > b'>Hi&nbsp;Ana&#39;s “class” ${A}, <a href="${A}?day=sat&amp;x=1#top">Sat</a><br/>&amp; <a href="https://elsewhere.example/a?b=1&c=2">them</a></td></tr></table>\r\n`;
    const once = html(email);
    expect(once.split(HTML_TAG).length - 1).toBe(2);
    expect(html(once)).toBe(once);
    expect(once.replace(W, A).replace(`&amp;${HTML_TAG}`, "")).toBe(email);
  });

  it("a body kept as plain text becomes the HTML it is sent as, only when it has a link to tag", () => {
    expect(body(`<p>${A}</p>`)).toBe(`<p>${W}</p>`);
    const plain = `Tea & "cake" > a rush\n\n{{first_name}}, book at\n${A}?a=1&b=2.`;
    const made = `<p>Tea &amp; &quot;cake&quot; &gt; a rush</p>\n<p>{{first_name}}, book at<br>${A}?a=1&amp;b=2.</p>`;
    // The same words and the same HTML the email is made with, but for the link.
    expect(bodyToHtml(plain)).toBe(made);
    expect(body(plain)).toBe(made.replace(`${A}?a=1&amp;b=2`, `<a href="${A}?a=1&amp;b=2&amp;${HTML_TAG}">${A}?a=1&amp;b=2</a>`));
    expect(body(body(plain))).toBe(body(plain));
    for (const untouched of [`Tea & "cake" at https://elsewhere.example`, "No link here.\n\nBye", ""]) expect(body(untouched)).toBe(untouched);
  });

  it("never puts anything inside a token or a merge tag, which is filled in later as words", () => {
    for (const token of [
      `{{trait.class|see ${A} for dates}}`,
      `{{trait.class|${A} }}`,
      `{{fact.next|<a href="${A}">next class</a>}}`,
      `*|FEED:${A} [$count=3]|*`,
      `*|IFNOT:FNAME|*`,
    ]) {
      expect(html(`<p>Hi, ${token}.</p>`), token).toBe(`<p>Hi, ${token}.</p>`);
      expect(html(`<p>${token} ${A} ${token}</p>`), token).toBe(`<p>${token} ${W} ${token}</p>`);
      expect(text(`${token} ${A}`), token).toBe(`${token} ${A}?${TAG}`);
    }
    // What two merge tags show or hide is words like any other. One that never closes is no token.
    expect(html(`*|IF:FNAME|* ${A} *|END:IF|*`)).toBe(`*|IF:FNAME|* ${W} *|END:IF|*`);
    expect(html(`{{ ${A} *| ${A}`)).toBe(`{{ ${W} *| ${W}`);
  });

  it("stays plain text when it quotes a person's own answer, which can hold line breaks", () => {
    expect(body(`You said: {{metadata.goal}}\n\nSee ${A}`)).toBe(`You said: {{metadata.goal}}\n\nSee ${A}?${TAG}`);
    // And when it writes its own unsubscribe link: as HTML it would be taken for one with a footer, and lose ours.
    expect(body(`See ${A}\n\nLeave: {{unsubscribe_url}}`)).toBe(`See ${A}?${TAG}\n\nLeave: {{unsubscribe_url}}`);
  });
});

describe("a plain text email's address, shown once", () => {
  const A = "https://harbourkiln.example/classes";
  it("knows its own tag, as text or as HTML, and nobody else's", () => {
    expect(isShownAddressTagged(A, url(A))).toBe(true);
    expect(isShownAddressTagged(`${A}#sat`, url(`${A}#sat`))).toBe(true);
    expect(isShownAddressTagged(`${A}?a=1&amp;b=2`, `${A}?a=1&amp;b=2&amp;${HTML_TAG}`)).toBe(true);
    expect(isShownAddressTagged("https://harbourkiln.example", url("https://harbourkiln.example"))).toBe(true);
    expect(isShownAddressTagged("Book a class", url(A))).toBe(false);
    expect(isShownAddressTagged(A, `${A}?utm_source=poster&utm_content=blue`)).toBe(false);
    expect(isShownAddressTagged(A, A)).toBe(false);
  });
});
