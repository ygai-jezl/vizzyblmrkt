import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  KIT_WORDS,
  landingFrom,
  leaderName,
  lookStyle,
  missingFields,
  pageUrlOf,
  refFrom,
  refusalMessage,
  safeHref,
  say,
  scriptOrigin,
  shareLinks,
  signupBody,
  utmFrom,
  type KitInput,
  type KitSettings, visitBody } from "./kit";

const settings = (over: Partial<KitSettings> = {}): KitSettings => ({
  launch: "spring",
  name: "Spring list",
  closed: false,
  hideCounts: false,
  count: 12,
  contact: "EMAIL",
  names: false,
  questions: [
    { question: "What do you grow?", options: null, optional: true },
    { question: "Garden size", options: ["Small", "Large"], optional: false },
  ],
  joinLabel: null,
  leaderboard: true,
  consent: null,
  locale: "en",
  dir: "ltr",
  messages: {},
  recaptchaSiteKey: null,
  test: false,
  ...over,
});
const input = (over: Partial<KitInput> = {}): KitInput => ({ email: "maya@example.com", answers: { "Garden size": "Small" }, offers: false, ...over });

describe("say", () => {
  it("uses the language's words, else the parts' own, and fills names in", () => {
    expect(say({ "widget.signup.join": "Rejoindre" }, "widget.signup.join")).toBe("Rejoindre");
    expect(say({}, "widget.signup.join")).toBe("Join");
    expect(say(null, "widget.header.joinOthers", { count: "1,204" })).toBe("Join 1,204 others on the waitlist.");
    expect(say(null, "no.such.key")).toBe("no.such.key");
  });
});

describe("the parts' own words", () => {
  it("keep to the house writing rules", () => {
    for (const [key, text] of Object.entries(KIT_WORDS)) {
      expect(dashesIn(text), key).toEqual([]);
      expect(aiTellsIn(text), key).toEqual([]);
    }
  });
});

describe("addresses", () => {
  it("call the YouGrow that served the script", () => {
    expect(scriptOrigin("https://app.yougrow.test/sites.js", "https://shop.example.com/launch")).toBe("https://app.yougrow.test");
    expect(scriptOrigin(null, "https://shop.example.com/launch")).toBe("https://shop.example.com");
  });

  it("send the page's address without its query or fragment", () => {
    expect(pageUrlOf("https://shop.example.com/launch?utm_source=x&token=secret#join")).toBe("https://shop.example.com/launch");
  });

  it("read a confirm link's landing, a share link's ref and the utm values", () => {
    expect(landingFrom("?yg_verified=1&yg_rt=REF_1")).toEqual({ verified: true, referralToken: "REF_1", test: false });
    expect(landingFrom("?yg_verified=1&yg_rt=<script>&yg_test=1")).toEqual({ verified: true, referralToken: null, test: true });
    expect(refFrom("?ref=K7M2P9QXA")).toBe("K7M2P9QXA");
    // A site's own ref is nobody's code: another length, small letters, or a character we never use.
    for (const own of ["producthunt", "nav", "newslette", "K7M2P9QX", "K7M2P9QXAB", "K7M2P9QX0", "a%20b", ""]) expect(refFrom(`?ref=${own}`), own).toBeNull();
    expect(utmFrom("?utm_source=news&utm_medium=email&x=1")).toEqual({ source: "news", medium: "email" });
    expect(utmFrom("?x=1")).toBeUndefined();
  });

  it("open only http(s) and mailto links", () => {
    expect(safeHref("https://example.com/privacy")).toBe("https://example.com/privacy");
    expect(safeHref("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "", null, "not a url"]) expect(safeHref(bad), String(bad)).toBeNull();
  });
});

describe("missingFields", () => {
  it("asks for what the launch needs", () => {
    expect(missingFields(settings(), input())).toEqual([]);
    expect(missingFields(settings(), input({ email: "" }))).toEqual(["email"]);
    expect(missingFields(settings(), input({ answers: {} }))).toEqual(["Garden size"]);
    expect(missingFields(settings({ contact: "EITHER" }), input({ email: "", phone: "" }))).toEqual(["contact"]);
    expect(missingFields(settings({ contact: "EITHER" }), input({ email: "", phone: "+44 7700 900000" }))).toEqual([]);
    expect(missingFields(settings({ contact: "BOTH" }), input())).toEqual(["phone"]);
    expect(missingFields(settings({ names: true }), input({ firstName: "Maya" }))).toEqual(["lastName"]);
  });

  it("wants one tick or more on a question that takes several", () => {
    const s = settings({ questions: [{ question: "Which treats?", options: ["Chews", "Bones"], optional: false, several: true, id: "q_aaaaaaaa" }] });
    expect(missingFields(s, input({ answers: { "Which treats?": [] } }))).toEqual(["Which treats?"]);
    expect(missingFields(s, input({ answers: { "Which treats?": ["Bones"] } }))).toEqual([]);
  });
});

describe("signupBody", () => {
  it("sends what the sign-up route takes from a page, and nothing empty", () => {
    const body = signupBody(settings(), input({ answers: { "Garden size": "Small", "What do you grow?": "  " } }), {
      ref: "REF",
      recaptchaToken: "tok",
      pageUrl: "https://shop.example.com/launch",
      test: false,
      utm: { source: "news" },
      referrer: "https://news.example.com/",
    });
    expect(body).toEqual({
      locale: "en",
      pageUrl: "https://shop.example.com/launch",
      email: "maya@example.com",
      answers: [{ question_value: "Garden size", answer_value: "Small" }],
      referredBySignupToken: "REF",
      recaptchaToken: "tok",
      utm: { source: "news" },
      referrerUrl: "https://news.example.com/",
    });
  });

  it("sends an answer for each one ticked, with the question's id", () => {
    const questions = [
      { question: "Which treats?", options: ["Chews", "Bones"], optional: true, several: true, id: "q_aaaaaaaa" },
      { question: "What would you pay?", options: ["£8", "£12"], optional: true, id: "q_bbbbbbbb" },
    ];
    const body = signupBody(settings({ questions }), input({ answers: { "Which treats?": ["Chews", "Bones"], "What would you pay?": "£12" } }), { ref: null, recaptchaToken: null, pageUrl: "https://x.test/", test: false });
    expect(body.answers).toEqual([
      { question_value: "Which treats?", answer_value: "Chews", question_id: "q_aaaaaaaa" },
      { question_value: "Which treats?", answer_value: "Bones", question_id: "q_aaaaaaaa" },
      { question_value: "What would you pay?", answer_value: "£12", question_id: "q_bbbbbbbb" },
    ]);
  });

  it("keeps two questions that say the same apart, by their ids", () => {
    const questions = [
      { question: "Which?", options: ["Chews"], optional: false, id: "q_aaaaaaaa" },
      { question: "Which?", options: ["Small"], optional: false, id: "q_bbbbbbbb" },
    ];
    const said = input({ answers: { q_aaaaaaaa: "Chews", q_bbbbbbbb: "Small" } });
    expect(missingFields(settings({ questions }), said)).toEqual([]);
    expect(missingFields(settings({ questions }), input({ answers: { q_aaaaaaaa: "Chews" } }))).toEqual(["Which?"]);
    expect(signupBody(settings({ questions }), said, { ref: null, recaptchaToken: null, pageUrl: "https://x.test/", test: false }).answers).toEqual([
      { question_value: "Which?", answer_value: "Chews", question_id: "q_aaaaaaaa" },
      { question_value: "Which?", answer_value: "Small", question_id: "q_bbbbbbbb" },
    ]);
  });

  it("sends the words' version, the offers box's only when ticked, and test only when asked", () => {
    const consent = { words: "By joining you agree.", version: "cw_1", privacyUrl: null, privacyLabel: "Privacy", offers: { words: "Send me offers", version: "co_1" } };
    expect(signupBody(settings({ consent }), input(), { ref: null, recaptchaToken: null, pageUrl: "https://x.test/", test: false })).toMatchObject({ consentVersion: "cw_1" });
    expect(signupBody(settings({ consent }), input(), { ref: null, recaptchaToken: null, pageUrl: "https://x.test/", test: false })).not.toHaveProperty("offersVersion");
    expect(signupBody(settings({ consent }), input({ offers: true }), { ref: null, recaptchaToken: null, pageUrl: "https://x.test/", test: true })).toMatchObject({ consentVersion: "cw_1", offersVersion: "co_1", test: true });
  });
});

describe("refusalMessage", () => {
  it("shows the server's own message, else a plain one for the reason", () => {
    expect(refusalMessage({ error: "origin_not_verified", message: "This site isn't verified." }, {})).toBe("This site isn't verified.");
    expect(refusalMessage({ error: "captcha_failed" }, {})).toBe("Verification failed. Try again.");
    expect(refusalMessage({ error: "waitlist_closed" }, {})).toBe("This waitlist is closed and is no longer accepting signups.");
    expect(refusalMessage(null, {})).toBe("Something went wrong. Try again.");
  });
});

describe("shareLinks", () => {
  it("builds the launch's platforms with the link and message encoded", () => {
    const links = shareLinks({ referralLink: "https://shop.example.com/launch?ref=R1", shareMessage: "I joined & you should too", enabledSharePlatforms: ["twitter", "linkedin", "myspace"] });
    expect(links.map((l) => l.id)).toEqual(["twitter", "linkedin"]);
    expect(links[0]!.href).toBe("https://twitter.com/intent/tweet?text=I%20joined%20%26%20you%20should%20too&url=https%3A%2F%2Fshop.example.com%2Flaunch%3Fref%3DR1");
  });

  it("builds none for a link it wouldn't open", () => {
    expect(shareLinks({ referralLink: "javascript:alert(1)", shareMessage: "x", enabledSharePlatforms: ["twitter"] })).toEqual([]);
  });
});

describe("leaderName", () => {
  it("shows the masked name, else the masked address, else Someone", () => {
    const row = { rank: 1, amount_referred: 3, first_name: "M***", last_name: null, email: "m***@e***.com", phone: null };
    expect(leaderName(row, {})).toBe("M***");
    expect(leaderName({ ...row, first_name: null }, {})).toBe("m***@e***.com");
    expect(leaderName({ ...row, first_name: null, email: null }, {})).toBe("Someone");
  });
});

describe("visitBody (SITES_VISITS_ENABLED)", () => {
  it("sends the page's address without its query, where the visitor came from, and the tags", () => {
    const body = visitBody("https://fernhill.example/plants/?utm_source=chatgpt.com&email=a@example.com#top", "https://chatgpt.com/", "Mozilla/5.0 Chrome/131");
    expect(body).toEqual({ page: "https://fernhill.example/plants/", ref: "https://chatgpt.com/", ua: "Mozilla/5.0 Chrome/131", utm: { source: "chatgpt.com" } });
    expect(JSON.stringify(body)).not.toContain("email");
  });

  it("leaves out what the page doesn't have", () => {
    expect(visitBody("https://fernhill.example/", "", "")).toEqual({ page: "https://fernhill.example/" });
  });
});

describe("the brand's look as the parts' defaults", () => {
  it("is a :host rule of --yg-look-* values, read only under the page's own variables", () => {
    expect(lookStyle({ accent: "#2F5D46", accentText: "#FFFFFF", radius: 16, buttonRadius: 999 })).toBe(
      ":host { --yg-look-accent: #2F5D46; --yg-look-accent-text: #FFFFFF; --yg-look-radius: 16px; --yg-look-button-radius: 999px; }",
    );
  });

  it("adds no style at all for a damaged or missing value", () => {
    expect(lookStyle(null)).toBeNull();
    expect(lookStyle(undefined)).toBeNull();
    expect(lookStyle({ accent: "red; } * { display: none", accentText: "#FFFFFF", radius: 8, buttonRadius: 8 })).toBeNull();
    expect(lookStyle({ accent: "#2F5D46", accentText: "#FFF", radius: 8, buttonRadius: 8 })).toBeNull();
    expect(lookStyle({ accent: "#2F5D46", accentText: "#FFFFFF", radius: 3.5, buttonRadius: 8 })).toBeNull();
    expect(lookStyle({ accent: "#2F5D46", accentText: "#FFFFFF", radius: 8, buttonRadius: -1 })).toBeNull();
    expect(lookStyle({ accent: "#2F5D46", accentText: "#FFFFFF", radius: "8px; }" as never, buttonRadius: 8 })).toBeNull();
  });
});
