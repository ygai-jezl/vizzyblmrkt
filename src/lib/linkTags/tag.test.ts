import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bodyToHtml, escapeHtml, htmlToText } from "@/lib/email/emailRender";
import { isLinkCode, isShownAddressTagged } from "./code";
import { campaignSlug, codeOf, linkCode, makeLinkTagger, opensElsewhere, ownPages, type OwnPages } from "./tag";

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
    apps: ["bookings.example"],
    ideas: new Map([["cmp_clay", "page"], ["ul-updates", "private"]]),
    platforms: ["launch.example"],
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
    "https://:clay@harbourkiln.example/classes",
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
    // An idea's page is on the copy's own address, never on somebody's sub-domain of it.
    leavesAlone("https://otherbrand.launch.example/waitlist/cmp_clay");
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
      "https://launch.example/oauth/authorize",
      "https://launch.example/report?page=cmp_clay",
      "https://launch.example/invite/abc123",
      "https://launch.example/api/v2/users",
      "https://harbourkiln.launch.example/",
    ]) expect(own(other), other).toBe(other);
  });

  it("a copy run on a subdomain of the brand's own site leaves the rest of that site the brand's", () => {
    const own = urlFrom(makeLinkTagger(SEND, kiln({ platforms: ["grow.harbourkiln.example"] })));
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
      ["patreon.com", "harbourkiln"],
      ["eventbrite.co.uk", "o/harbourkiln"],
      ["fresha.com", "a/harbourkiln"],
      ["squarespace.com", "templates"],
    ] as const) {
      const shared = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: website, allowedOrigins: [`https://${website}`] }, apps: [website] })));
      for (const page of [`https://${website}/${path}`, `https://${website}/someone-else`, `https://www.${website}/`]) expect(shared(page), page).toBe(page);
    }
  });

  it.each(["squarespace.com", "teachable.com", "substack.com", "notion.site", "github.io", "myshopify.com", "vercel.app"])("on %s, where each business has a sub-domain, tags the brand's and nobody else's", (builder) => {
    for (const own of [{ tenant: { rootDomain: `harbourkiln.${builder}` } }, { tenant: { rootDomain: "", allowedOrigins: [`https://harbourkiln.${builder}`] } }]) {
      const at = urlFrom(makeLinkTagger(SEND, kiln({ ...own, apps: [] })));
      expect(at(`https://harbourkiln.${builder}/visit`)).toBe(`https://harbourkiln.${builder}/visit?${TAG}`);
      for (const other of [`https://glazeco.${builder}/`, `https://not-harbourkiln.${builder}/`, `https://${builder}/pricing`, `https://www.${builder}/`]) expect(at(other), other).toBe(other);
    }
  });

  it("a connected app on a host of its own is the brand's, and its neighbours aren't", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ apps: ["kiln-app.vercel.app"] })));
    expect(at("https://kiln-app.vercel.app/book")).toBe(`https://kiln-app.vercel.app/book?${TAG}`);
    expect(at("https://someone-else.vercel.app/")).toBe("https://someone-else.vercel.app/");
  });

  // manus.space stands for the builders no list has.
  it.each(["vercel.app", "teachable.com", "base44.app", "lovable.app", "manus.space"])("a connected app on %s is known by its own address there, and nobody else's is", (builder) => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ apps: [`https://kiln-app.${builder}/sign-up`] })));
    expect(at(`https://kiln-app.${builder}/book`)).toBe(`https://kiln-app.${builder}/book?${TAG}`);
    for (const other of [`https://someone-else.${builder}/`, `https://not-kiln-app.${builder}/`, `https://${builder}/pricing`]) expect(at(other), other).toBe(other);
  });

  it("a page it connected is the brand's, and the rest of that site isn't", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ pages: ["https://spring.lovable.app", "https://studio.glazeco.example"] })));
    for (const own of ["https://spring.lovable.app/", "https://studio.glazeco.example/visit"]) expect(at(own)).toBe(`${own}?${TAG}`);
    for (const other of ["https://summer.lovable.app/", "https://glazeco.example/visit"]) expect(at(other), other).toBe(other);
  });

  it("with nothing to say which address is the copy's own, leaves every page that could be another brand's", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ platforms: [] })));
    for (const page of ["https://harbourkiln.example/waitlist/cmp_other", "https://harbourkiln.example/room/r-abc", "https://harbourkiln.example/report"]) expect(at(page), page).toBe(page);
    expect(at("https://harbourkiln.example/classes")).toBe(`https://harbourkiln.example/classes?${TAG}`);
  });

  it("knows its YouGrow page on either of the copy's addresses", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ platforms: ["launch.example", "test-copy.example"] })));
    for (const host of ["launch.example", "test-copy.example"]) {
      expect(at(`https://${host}/waitlist/cmp_clay`)).toBe(`https://${host}/waitlist/cmp_clay?${TAG}`);
      expect(at(`https://${host}/waitlist/cmp_other`)).toBe(`https://${host}/waitlist/cmp_other`);
    }
  });

  it.each(["vercel.app", "beehiiv.com", "co.uk", "example"])("a website written as only %s makes nobody's page the brand's", (website) => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: website }, apps: [] })));
    for (const other of [`https://harbourkiln.${website}/`, `https://glazeco.${website}/visit`]) expect(at(other), other).toBe(other);
  });

  it("a website written as a host company's own address makes none of its customers' pages the brand's", () => {
    const at = urlFrom(makeLinkTagger(SEND, kiln({ tenant: { rootDomain: "amazonaws.com" }, apps: [] })));
    expect(at("https://glazeco.s3.amazonaws.com/visit")).toBe("https://glazeco.s3.amazonaws.com/visit");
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

describe("whether a link opens a page YouGrow doesn't serve", () => {
  const elsewhere = (written: string, platforms = ["launch.example"]) => opensElsewhere(written, platforms);

  it.each([
    ["an idea's page", "Join us: https://launch.example/waitlist/cmp_clay"],
    ["the same in another language, with www. and capitals", "https://www.Launch.example/waitlist/cmp_clay/pt-br?utm_content=yg-0123abcd"],
    ["an idea's page at the brand's own address", "https://harbourkiln.example/waitlist/cmp_clay/"],
    ["a form, a room or a report on the copy's address", "https://launch.example/embed/cmp_clay https://launch.example/room/r_1 https://launch.example/report"],
    ["a page on a host under the copy's", "https://harbour-kiln.launch.example/cmp_clay/"],
    ["no address at all", "Join us on Friday at harbourkiln.example"],
    ["one that isn't an address", "https://"],
  ])("no: %s", (_what, written) => {
    expect(elsewhere(written)).toBe(false);
  });

  it.each([
    ["a page on the brand's site", "Mugs: https://harbourkiln.example/shop"],
    ["one beside an idea's page", "https://launch.example/waitlist/cmp_clay or https://harbourkiln.example/shop"],
    ["one in an email's HTML", `<p><a href="https://harbourkiln.example/shop">Mugs</a></p>`],
    ["a page of the brand's own that is only kept under waitlist", "https://harbourkiln.example/waitlist/cmp_clay/thanks/you"],
    ["the site of the brand that runs the copy", "https://launch.example/pricing"],
    ["one whose name only ends like the copy's", "https://mylaunch.example/"],
  ])("yes: %s", (_what, written) => {
    expect(elsewhere(written)).toBe(true);
  });

  it("knows an idea's page when nothing says which address is the copy's own", () => {
    expect([elsewhere("https://launch.example/waitlist/cmp_clay", []), elsewhere("https://launch.example/classes", [])]).toEqual([false, true]);
  });
});

describe("links left alone on the brand's own site", () => {
  it.each([
    ["one with a tag", "https://harbourkiln.example/classes?utm_source=poster"],
    ["one with any utm at all", "https://harbourkiln.example/classes?day=sat&UTM_Term=clay"],
    ["one tagged after the #", "https://harbourkiln.example/#/classes?utm_campaign=poster"],
    ["one tagged for another tool", "https://harbourkiln.example/classes?mtm_campaign=poster"],
    ["one tagged for a third", "https://harbourkiln.example/classes?pk_campaign=poster"],
    ["one tagged with semicolons", "https://harbourkiln.example/classes?day=sat;utm_source=poster"],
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
    ["confirm, as one word", "https://harbourkiln.example/confirmemail"],
    ["a link that signs someone in", "https://harbourkiln.example/magic-link/8f2k"],
    ["a new account to open", "https://harbourkiln.example/activate"],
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
    ["a signed address", "https://harbourkiln.example/files/list?X-Amz-Expires=60&X-Amz-Signature=9f"],
    ["one signed under a name of its own", "https://harbourkiln.example/guide?w=600&s=0f3a9c1d5b7e2f4a6c8d0e1f2a3b4c5d"],
    ["one signed with letters of any kind", "https://harbourkiln.example/guide?h=Zm9vYmFy7x9KqL2mN4pR"],
    ["a PDF", "https://harbourkiln.example/classes/spring-timetable.pdf"],
    ["a picture, in capitals", "https://harbourkiln.example/Kiln.JPG"],
    ["a one-time code", "https://harbourkiln.example/start?code=482913"],
    ["somebody's email address", "https://harbourkiln.example/start?email=ana%40example.com"],
    ["somebody's email address by any name", "https://harbourkiln.example/start?for=ana%40example.com"],
    ["the same, as an app keeps it after the #", "https://harbourkiln.example/#/start?for=ana@example.com"],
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

  it.each([
    ...["unsubscribe", "unsub", "newsletter/unsubscribe", "optout", "opt-out-of-emails", "opt-in", "double-opt-in", "stop-emails", "remove-me"],
    ...["cancel-subscription", "subscription/cancel", "subscriptions/manage", "membership/cancel", "manage-notifications", "account/delete", "close-my-account"],
    ...["preferences", "my-preferences", "subscription-preferences", "preference-center", "settings/email", "settings/notifications", "newsletter-settings", "communications/settings"],
    ...["confirm", "confirm/8f2k", "confirmation", "verify-email", "verifyemail", "verification/8f2k"],
    ...["forgot-password", "password/reset", "password-reset", "set-password", "change-password", "resetpassword", "magiclink", "activation"],
    ...["sign-in/8f2k", "login/8f2k", "invites/8f2k", "invitation/8f2k", "invitations/8f2k", "ref/ana-12", "referral/ana-12", "referrals/ana-12"],
  ])("a page that acts for one person, wherever it is: /%s", (path) => {
    for (const address of [`https://harbourkiln.example/${path}`, `https://harbourkiln.example/en/${path}/`, `https://harbourkiln.example/app#/${path}`]) leavesAlone(address);
  });

  it.each([
    ["German", ["abmelden", "newsletter/abmelden", "newsletterabmeldung", "newsletter-abbestellen", "anmeldung/bestaetigen", "anmeldung/bestätigen", "e-mail-einstellungen", "passwort-zurücksetzen"]],
    ["Spanish", ["darse-de-baja", "baja-newsletter", "newsletter-baja", "boletin/baja", "desuscribirse", "cancelar-suscripcion", "cancelar-suscripción", "preferencias", "confirmar", "confirmación", "recuperar-contraseña"]],
    ["French", ["desabonnement", "désabonnement-newsletter", "se-desabonner", "desinscription", "se-désinscrire", "gérer-mon-abonnement", "confirmer", "mot-de-passe-oublié"]],
    ["Japanese", ["配信停止", "メール設定", "購読解除", "登録解除", "退会"]],
    ["Arabic", ["إلغاء-الاشتراك", "الغاء-الاشتراك", "تفضيلات", "تأكيد"]],
  ])("the same pages, in %s", (_language, paths) => {
    for (const path of paths) for (const address of [`https://harbourkiln.example/${encodeURI(path)}`, `https://harbourkiln.example/${encodeURI(path)}.html`]) leavesAlone(address);
  });

  it.each([
    ...["ref", "refcode", "via", "aff", "rt", "u", "uid", "user", "user_id", "member", "memberId", "subscriber", "subscriber_id", "customer_id", "contactId", "mc_eid"],
    ...["code", "key", "auth", "sig", "hash", "sid", "jwt", "pin", "pwd"],
    ...["yg_anything", "email", "user_email", "prefilled_email", "emailAddress", "access_token", "X-Signature", "hmac", "nonce", "client_secret", "password", "passcode", "credentials"],
    ...["api_key", "accessKey", "session_id", "PHPSESSID", "otp", "totp", "invite_code", "referrer", "referral", "unsubscribe", "opt_out", "magic", "user[id]", "user%5Bid%5D"],
  ])("a link that names a person or proves who they are, with %s in it", (name) => {
    for (const address of [`https://harbourkiln.example/start?${name}=8f2k`, `https://harbourkiln.example/start?day=sat&${name}`, `https://harbourkiln.example/#/start?day=sat&${name}=8f2k`]) leavesAlone(address);
  });

  it.each(["{{user.first_name}}", "{{first_name|there}}", "*|FNAME|*", "<b>x</b>", "a b", 'a"b', "a\\b", "a^b", "[[name]]"])("an address holding %s", (token) => {
    for (const address of [`https://harbourkiln.example/hello?n=${token}`, `https://harbourkiln.example/${token}/classes`]) expect(url(address)).toBe(address);
  });

  it("one far too long to be an address", () => {
    const address = `https://harbourkiln.example/${"a".repeat(2_100)}`;
    expect(url(address)).toBe(address);
  });

  it("but a long id, a day or a page with a dot in its name is part of a page like any other", () => {
    for (const page of [
      "book?class=3f2504e0-4f89-11d3-9a0c-0305e82c3301",
      "shop/mug?variant=40123456789012345",
      "book?day=2027-01-16T10:00&title=spring-classes-for-beginners",
      "shop/mug?glaze=celadonwithcoppercarbonate",
    ]) expect(url(`https://harbourkiln.example/${page}`)).toBe(`https://harbourkiln.example/${page}&${TAG}`);
    for (const page of ["classes.html", "v1.2/notes", "mr.potter"]) expect(url(`https://harbourkiln.example/${page}`)).toBe(`https://harbourkiln.example/${page}?${TAG}`);
  });

  it("but a page about inviting people, or settings and subscriptions of other kinds, is a page like any other", () => {
    for (const page of [
      ...["invite", "refer", "sign-in", "login", "settings/billing", "clay-subscriptions", "subscriptions/clay-club", "manage-your-studio", "email-marketing", "account", "cancel-or-move-a-class", "options"],
      // Signing up in German, a place to travel to, and an address kept in letters an older site wrote.
      ...["anmeldung", "tours/baja-california", "caf%E9"],
      // Each holds the name of one of those pages inside a longer word: honey, an okapi, a guide to confirming orders in German, "we will confirm" in French.
      ...["apiary-honey", "tours/okapi", "blog/auftragsbestaetigung-vorlage", "nous-confirmerons"],
    ]) expect(url(`https://harbourkiln.example/${page}`), page).toBe(`https://harbourkiln.example/${page}?${TAG}`);
    for (const asked of ["class=wheel", "session=morning", "customer=business", "options=glaze", "q=how+to+email+us", "mc_cid=1a2b3c"]) {
      expect(url(`https://harbourkiln.example/refer?${asked}`), asked).toBe(`https://harbourkiln.example/refer?${asked}&${TAG}`);
    }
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
    ["https://harbourkiln.example/ask?q=Can+I+bring+my+dog?", `https://harbourkiln.example/ask?q=Can+I+bring+my+dog?&${TAG}`],
    ["https://harbourkiln.example/ask?q=What%20should%20I%20bring?#answers", `https://harbourkiln.example/ask?q=What%20should%20I%20bring?&${TAG}#answers`],
  ])("%s", (before, after) => {
    expect(url(before)).toBe(after);
    expect(url(after)).toBe(after);
    expect(new URL(after).hash).toBe(new URL(before).hash);
  });

  it.each(["?a=1", "?a=1&b=2", "?a=1&b=2?", "??", "?a", "?a=", "?a=1;b=2", "?a=1&&", "?&", "?a=b?c=d", "?a=b?&", "?q=clay+%26+tea&page=2"])("keeps every value the page was asked with, as it was: %s", (asked) => {
    const before = `https://harbourkiln.example/ask${asked}`;
    const after = url(before);
    expect(after.startsWith(before)).toBe(true);
    expect([...new URL(after).searchParams]).toEqual([...new URL(before).searchParams, ...new URLSearchParams(TAG)]);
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
    ["before any other mark that ends one", [..."?;:*~$@'"].map((mark) => `Why not ${A}${mark} Yes`).join("\n"), [..."?;:*~$@'"].map((mark) => `Why not ${T}${mark} Yes`).join("\n")],
    ["with a number in square brackets", `${A}[2] or [${A}[2]]`, `${A}[2]?${TAG} or [${A}[2]?${TAG}]`],
    ["in brackets and quotes", `(${A}) [${A}] "${A}" '${A}' “${A}” <${A}>`, `(${T}) [${T}] "${T}" '${T}' “${T}” <${T}>`],
    ["with its own brackets", `${A}/(beginners) or (${A}/(beginners))`, `${A}/(beginners)?${TAG} or (${A}/(beginners)?${TAG})`],
    ["on lines of their own", `Two ways in:\n${A}\n${A}#kids\n\n#pottery`, `Two ways in:\n${T}\n${A}?${TAG}#kids\n\n#pottery`],
    ["after a label or an emoji", `Link:${A} 👉${A}🎉`, `Link:${T} 👉${T}🎉`],
    ["beside someone else's", `${A} and https://elsewhere.example/classes`, `${T} and https://elsewhere.example/classes`],
    ["before a hidden character and a space", `${A}\u200b now`, `${T}\u200b now`],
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
    ...["\u0301", "７", "٣", "{", "}", "|x", "\\x", "^x"].map((next) => `${A}${next}`),
    `xhttps://harbourkiln.example/classes`,
    `elsewhere.example/?to=${A}`,
    `http://elsewhere.example/?to=${A}`,
    // A copy of it that somebody else keeps, on a site without https.
    `http://elsewhere.example/saved,${A}`,
    `myapp://open?to=${A}`,
    `${A}),next`,
    `${A}(new times`,
    `${A}[new times`,
    `${A}/)beginners(`,
    // X takes a long dash as part of the address. Characters nobody sees can be, too.
    `https://harbourkiln.example/2024\u201325`,
    `${A}\u2014book now`,
    `https://harbourkiln.example/spring\u200b-classes`,
    `https://harbourkiln.example/spring\u00ad\u200dclasses`,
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
  /** An address in the words: a link that still shows it as it was written, and that nobody counts clicks on. */
  const W = `<a href="${T}" mc:disable-tracking>${A}</a>`;

  it("tags its links, written as HTML writes them", () => {
    expect(html(`<p>Hi {{first_name}}, <a class="b" href="${A}" target="_blank">book</a></p>`)).toBe(`<p>Hi {{first_name}}, <a class="b" href="${T}" target="_blank">book</a></p>`);
    expect(html(`<a href='${A}?a=1&amp;b=2#x'>x</a>`)).toBe(`<a href='${A}?a=1&amp;b=2&amp;${HTML_TAG}#x'>x</a>`);
    expect(html(`<a href="${A}?a=1&b=2">x</a>`)).toBe(`<a href="${A}?a=1&b=2&amp;${HTML_TAG}">x</a>`);
    expect(html(`<A HREF = "${A}">x</A><map><area href="${A}"></map>`)).toBe(`<A HREF = "${T}">x</A><map><area href="${T}"></map>`);
    for (const and of ["&#38;", "&#x26;", "&#X26;"]) expect(html(`<a href="${A}?a=1${and}b=2#x">x</a>`)).toBe(`<a href="${A}?a=1${and}b=2&amp;${HTML_TAG}#x">x</a>`);
    // Written twice, the first is the one that opens.
    expect(html(`<a href="${A}" href="https://elsewhere.example/">x</a><a href="https://elsewhere.example/" href="${A}">x</a>`)).toBe(`<a href="${T}" href="https://elsewhere.example/">x</a><a href="https://elsewhere.example/" href="${A}">x</a>`);
  });

  it.each(["address", "blockquote", "br", "button", "caption", "center", "div", "dd", "dt", "h1", "h3", "hr", "img", "li", "ol", "p", "section", "table", "td", "th", "tr", "ul"])("an address ends with its line, at a <%s>", (name) => {
    for (const mark of [`<${name}>`, `</${name}>`, `<${name} class="x" />`]) expect(html(`${A}${mark}next to it`)).toBe(`${W}${mark}next to it`);
  });

  it("reads on past a link that closes twice", () => {
    expect(html(`</a><p>${A}</p><a href="${A}">${A}</a></a> ${A}`)).toBe(`</a><p>${W}</p><a href="${T}">${A}</a></a> ${W}`);
  });

  it("makes an address in the words a link that shows the same words", () => {
    expect(html(`<p>Book at ${A}.</p>`)).toBe(`<p>Book at ${W}.</p>`);
    expect(html(`(${A}), ${A}&nbsp;now &ldquo;${A}&rdquo;`)).toBe(`(${W}), ${W}&nbsp;now &ldquo;${A}&rdquo;`);
    expect(html(`<td>${A}?a=1&amp;b=2#sat<br>${A}?a=1&b=2</td>`)).toBe(
      `<td><a href="${A}?a=1&amp;b=2&amp;${HTML_TAG}#sat" mc:disable-tracking>${A}?a=1&amp;b=2#sat</a><br><a href="${A}?a=1&b=2&amp;${HTML_TAG}" mc:disable-tracking>${A}?a=1&b=2</a></td>`,
    );
    expect(html(`${A}/o&#39;clock`)).toBe(`<a href="${A}/o&#39;clock?${HTML_TAG}" mc:disable-tracking>${A}/o&#39;clock</a>`);
  });

  it("changes the address, never the words a link shows", () => {
    expect(html(`<a href="${A}">${A}</a>`)).toBe(`<a href="${T}">${A}</a>`);
    expect(html(`<p>${A} or <a href="${A}">${A}</a></p>`)).toBe(`<p>${W} or <a href="${T}">${A}</a></p>`);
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
    ["the document's title", `<title>${A} <a href="${A}">x</a></title>`],
    ["a box to type in", `<textarea>${A} <a href="${A}">x</a></textarea>`],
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

  it("tags one address on its own, as it is kept", () => {
    expect(tagger.address(`${A}?a=1&b=2#sat`)).toBe(`${A}?a=1&b=2&${TAG}#sat`);
    expect(tagger.address("https://elsewhere.example/x")).toBe("https://elsewhere.example/x");
  });

  it("a body kept as plain text becomes the HTML it is sent as, only when it has a link to tag", () => {
    expect(body(`<p>${A}</p>`)).toBe(`<p>${W}</p>`);
    const plain = `Tea & "cake" > a rush\n\n{{first_name}}, book at\n${A}?a=1&b=2.`;
    const made = `<p>Tea &amp; &quot;cake&quot; &gt; a rush</p>\n<p>{{first_name}}, book at<br>${A}?a=1&amp;b=2.</p>`;
    // The same words and the same HTML the email is made with, but for the link.
    expect(bodyToHtml(plain)).toBe(made);
    expect(body(plain)).toBe(made.replace(`${A}?a=1&amp;b=2`, `<a href="${A}?a=1&amp;b=2&amp;${HTML_TAG}" mc:disable-tracking>${A}?a=1&amp;b=2</a>`));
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

  it("one with a brace missing takes no link after it along, and what a token falls back to stays whole", () => {
    expect(html(`<p>Hi {{first_name}, ${A} <a href="${A}">x</a> {{product.name}}</p>`)).toBe(`<p>Hi {{first_name}, ${W} <a href="${T}">x</a> {{product.name}}</p>`);
    expect(text(`Hi *|FNAME, ${A} *|LNAME|*`)).toBe(`Hi *|FNAME, ${A}?${TAG} *|LNAME|*`);
    const odd = `{{trait.class|see ${A} or {{trait.day}}`;
    expect(html(`${odd} ${A}`)).toBe(`${odd} ${W}`);
  });

  it("reads an address as a reader does, past bold, colours and what nobody sees", () => {
    // Part of it in bold, or cut by a tag with nothing in it: the first part alone is another page.
    for (const before of [
      `<p>Book: https://harbourkiln.example/<b>spring-classes</b></p>`,
      `<p><b>https://harbourkiln.example</b>/spring-classes</p>`,
      `<p>https://harbourkiln.example/spring<wbr>-classes</p>`,
      `<p>https://harbourkiln.example/spring<!-- -->-classes</p>`,
      `<p>https://harbourkiln.example/spring&shy;-classes https://harbourkiln.example/spring&#8203;-classes</p>`,
      `<p>https://harbourkiln.example/<a href="https://elsewhere.example/x">spring</a></p>`,
      `<p>https://harbourkiln.example/<code>spring</code></p>`,
      `<p>https://harbourkiln.example/spring<b class="x`,
      `<p>elsewhere.example/?to=<i>${A}</i></p>`,
    ]) expect(html(before), before).toBe(before);
    // The whole of it in one place, whatever is around it.
    for (const [before, after] of [
      [`<p><b>${A}</b></p>`, `<p><b>${W}</b></p>`],
      [`<p>Book: <b>${A}</b>, then <i>come</i></p>`, `<p>Book: <b>${W}</b>, then <i>come</i></p>`],
      [`<b>${A}</b>.<br>${A}<br>next`, `<b>${W}</b>.<br>${W}<br>next`],
      [`<td>${A}</td><td>next</td>`, `<td>${W}</td><td>next</td>`],
      [`${A}<img src="x.png">`, `${W}<img src="x.png">`],
      [`${A} <a href="${A}">x</a> ${A}<a href="${A}"> y</a>`, `${W} <a href="${T}">x</a> ${W}<a href="${T}"> y</a>`],
    ] as const) expect(html(before), before).toBe(after);
  });

  it("reads even a very long body in a moment, however it is written", () => {
    const long = 50_000;
    for (const body of [
      `${A} <p${"a".repeat(long)}`,
      `${A} <p ${"a ".repeat(long / 2)}`,
      `${A} <p ${'"x"'.repeat(long / 3)}`,
      `${A} ${"<".repeat(long)}`,
      `${A} ${"<b>".repeat(long / 3)}`,
      `${A} ${"<style></style>".repeat(long / 15)}`,
      `${A} ${"<!-- ".repeat(long / 5)}`,
      `${A} ${"{{".repeat(long / 2)}`,
      `${A} ${"a.".repeat(long / 2)}`,
      `${A}${"\u200b".repeat(long)}`,
      `https://harbourkiln.example/${")".repeat(long)}`,
    ]) {
      const from = performance.now();
      html(body);
      text(body);
      expect(performance.now() - from, body.slice(38, 60)).toBeLessThan(1_000);
    }
  });

  it("reads the same without formatting when a token on a line of its own comes out empty", () => {
    const plain = `Hi\n\n{{voice_chat_link}}\n\nBook at ${A}`;
    const filled = (s: string) => s.replace("{{voice_chat_link}}", "");
    // A paragraph with nothing in it takes up no room.
    expect(filled(body(plain))).toBe(`<p>Hi</p>\n<p></p>\n<p>Book at ${W}</p>`);
    expect(htmlToText(filled(body(plain)))).toBe(htmlToText(bodyToHtml(filled(plain))).replace(A, `${A} (${A}?${TAG})`));
  });

  it("stays plain text when it quotes a person's own answer, which can hold line breaks", () => {
    expect(body(`You said: {{metadata.goal}}\n\nSee ${A}`)).toBe(`You said: {{metadata.goal}}\n\nSee ${A}?${TAG}`);
    // And when it writes its own unsubscribe link: as HTML it would be taken for one with a footer, and lose ours.
    expect(body(`See ${A}\n\nLeave: {{unsubscribe_url}}`)).toBe(`See ${A}?${TAG}\n\nLeave: {{unsubscribe_url}}`);
  });
});

describe("a plain text email's address, shown once", () => {
  const A = "https://harbourkiln.example/classes";
  beforeEach(() => void vi.stubEnv("LINK_TAGS_ENABLED", "true"));
  afterEach(() => void vi.unstubAllEnvs());
  it("knows its own tag, as text or as HTML, and nobody else's", () => {
    expect(isShownAddressTagged(A, url(A))).toBe(true);
    expect(isShownAddressTagged(`${A}#sat`, url(`${A}#sat`))).toBe(true);
    expect(isShownAddressTagged(`${A}?a=1&amp;b=2`, `${A}?a=1&amp;b=2&amp;${HTML_TAG}`)).toBe(true);
    expect(isShownAddressTagged("https://harbourkiln.example", url("https://harbourkiln.example"))).toBe(true);
    expect(isShownAddressTagged("Book a class", url(A))).toBe(false);
    expect(isShownAddressTagged(A, `${A}?utm_source=poster&utm_content=blue`)).toBe(false);
    expect(isShownAddressTagged(A, A)).toBe(false);
  });

  it("does nothing while the switch is off, and nothing slow to a very long address", () => {
    const from = performance.now();
    expect(isShownAddressTagged(A, `${A}${"?utm_source=".repeat(10_000)}`)).toBe(false);
    expect(performance.now() - from).toBeLessThan(200);
    vi.stubEnv("LINK_TAGS_ENABLED", "");
    expect(isShownAddressTagged(A, url(A))).toBe(false);
  });
});
