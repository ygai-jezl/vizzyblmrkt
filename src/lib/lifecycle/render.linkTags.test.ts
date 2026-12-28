import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EmailLayoutSchema } from "@/lib/types/emailLayout";
import { makeLinkTagger, ownPages } from "@/lib/linkTags/tag";
import { renderLifecycleEmail, type LinkTags, type RenderValues } from "./render";

/**
 * A product journey's email with its links tagged (LINK_TAGS_ENABLED). Harbour Kiln is a pottery
 * studio: its site is harbourkiln.example, and its booking app is on kilnbookings.example.
 */
const SITE = "https://harbourkiln.example/classes";
const APP = "https://my.kilnbookings.example/book?class=wheel";
const PRIVACY = "https://harbourkiln.example/privacy";
const UNSUB = "https://launch.example/unsubscribe?u=tok123";

beforeAll(() => void vi.stubEnv("LINK_TAGS_ENABLED", "true"));
afterAll(() => void vi.unstubAllEnvs());

const tagger = makeLinkTagger(
  { kind: "journey", id: "lcj_1", step: "email_first", title: "First visit" },
  ownPages({ tenantId: "ten_kiln", tenant: { rootDomain: "harbourkiln.example", allowedOrigins: [] }, apps: ["kilnbookings.example"], ideas: new Map(), platforms: ["launch.example"] }),
);
/** The steps' addresses are the ones in the product's catalog: the same for everyone. */
const links: LinkTags = { html: tagger.html, step: tagger.address };
const PLAIN_TAG = `utm_source=email&utm_medium=email&utm_campaign=first-visit&utm_content=${tagger.code}`;
const TAG = PLAIN_TAG.replaceAll("&", "&amp;");
/** An address in the words, as the link it becomes: it opens what it shows, so clicks on it aren't counted. */
const made = (address: string, tag: string) => `<a href="${address}${tag}" mc:disable-tracking>${address}</a>`;

const values = (over: Partial<RenderValues> = {}): RenderValues => ({
  user: { id: "u_1", first_name: "Ana", last_name: null, email: "ana@example.com" },
  product: { name: "Harbour Kiln" },
  traits: { class: "wheel", site: SITE },
  facts: [{ id: "next", label: "Next class", value: `Saturday, ${SITE}` }],
  nextStep: { label: "Book your class", url: APP },
  checklist: [
    { label: "Pick a class", done: true, url: SITE },
    { label: "Book your class", done: false, url: APP },
    { label: "Read about glazes", done: false, url: "https://glazesupply.example/blue" },
  ],
  insight: { sentence: `You looked at ${SITE} twice.`, aiLine: null },
  entity: { name: SITE, kind: "class" },
  entities: { count: 1, rows: [{ name: "Wheel", done: 1, total: 2, facts: [{ label: "Page", value: SITE }] }], more: 0 },
  whatsNew: { markdown: `**New kiln**\n\n[See the classes](${SITE})` },
  footer: { brand: "Harbour Kiln", unsubscribeUrl: UNSUB, managePreferencesUrl: UNSUB, privacyUrl: PRIVACY, postalAddress: "1 Quay Street" },
  ...over,
});

type Item = Parameters<typeof renderLifecycleEmail>[0]["item"];
const item = (body: string, over: Partial<Item> = {}): Item => ({ subject: "Your next class", body, previewText: null, format: "branded", layout: null, ...over });
const both = (it: Item, v = values()) => ({ sent: renderLifecycleEmail({ item: it, values: v, links }), plain: renderLifecycleEmail({ item: it, values: v }) });

describe.each(["branded", "letter"] as const)("a %s email with its links tagged", (format) => {
  it("tags what the author wrote and what the blocks add, and nothing else moves", () => {
    const { sent, plain } = both(item(`<p>Hi {{user.first_name}}, <a href="${SITE}">see the classes</a>.</p><p>{{block.checklist}}</p><p>{{block.next_step}}</p><p>{{block.whats_new}}</p>`, { format }));
    const href = (address: string, tag = "") => `href="${address}${tag}"`;
    expect(plain.html.split(href(SITE)).length - 1).toBe(2);
    expect(plain.html.split(href(APP)).length - 1).toBe(2);
    expect(sent.html).toBe(plain.html.replaceAll(href(SITE), href(SITE, `?${TAG}`)).replaceAll(href(APP), href(APP, `&amp;${TAG}`)));
    // The plain text part carries the same links.
    expect(sent.text).toBe(plain.text.replaceAll(`(${SITE})`, `(${SITE}?${PLAIN_TAG})`).replaceAll(`(${APP})`, `(${APP}&${PLAIN_TAG})`));
    expect({ ...sent, html: "", text: "" }).toEqual({ ...plain, html: "", text: "" });
  });

  it("tags the next step's address wherever the author put it, but not inside a longer one", () => {
    const { sent, plain } = both(
      item(`<p><a href="{{next_step.url}}">Book</a> or go to {{ next_step.url }}.</p><p><a href="https://harbourkiln.example/go?to={{next_step.url}}">x</a> {{next_step.url}}/edit</p>`, { format }),
    );
    expect(sent.html).toBe(
      plain.html
        .replace(`<a href="${APP}">Book</a>`, `<a href="${APP}&amp;${TAG}">Book</a>`)
        .replace(`go to ${APP}.`, `go to ${made(APP, `&amp;${TAG}`)}.`),
    );
    expect(sent.missing).toEqual([]);
  });

  it("never tags what is one person's, the footer, or a token's own words", () => {
    const { sent, plain } = both(
      item(
        `<p>{{trait.site}} {{fact.next}} {{entity.name}} <a href="{{trait.site}}">x</a> {{trait.nothing|see ${SITE} for dates}}</p><p>{{block.insight}}</p><p>{{block.entities}}</p>`,
        { format, subject: `Classes at ${SITE}`, previewText: `More at ${SITE}` },
      ),
    );
    expect(plain.html).toContain(`href="${PRIVACY}"`);
    expect(sent).toEqual(plain);
  });

  it("a plain text email reads the same, and its text part prints a tagged address once", () => {
    const { sent, plain } = both(item(`Hi {{user.first_name}},\n\nBook at ${SITE}.\n\n{{next_step.url}}`, { format }));
    expect(sent.html).toBe(plain.html.replace(`at ${SITE}.`, `at ${made(SITE, `?${TAG}`)}.`).replace(`<p>${APP}</p>`, `<p>${made(APP, `&amp;${TAG}`)}</p>`));
    expect(sent.text).toBe(plain.text.replace(`at ${SITE}.`, `at ${SITE}?${PLAIN_TAG}.`).replace(APP, `${APP}&${PLAIN_TAG}`));
  });

  it("still says what is missing, and is today's email when it has no link to tag", () => {
    const none = values({ nextStep: null });
    const { sent, plain } = both(item(`<p><a href="{{next_step.url}}">Book</a> <a href="https://glazesupply.example/blue">Glazes</a></p>`, { format }), none);
    expect(sent).toEqual(plain);
    expect(sent.missing).toEqual(["next_step.url"]);
  });

  it("tags the address the author gave for when there is no next step", () => {
    const { sent, plain } = both(item(`<p><a href="{{next_step.url|${SITE}}}">Book</a> or go to {{next_step.url|${SITE}}}.</p>`, { format }), values({ nextStep: null }));
    expect(sent.html).toBe(plain.html.replace(`<a href="${SITE}">Book</a>`, `<a href="${SITE}?${TAG}">Book</a>`).replace(`go to ${SITE}.`, `go to ${made(SITE, `?${TAG}`)}.`));
    expect(sent.missing).toEqual([]);
  });

  it("never fills in a token that is written inside the next step's fallback", () => {
    const { sent, plain } = both(item(`<p>Go to {{next_step.url|${SITE}/{{user.first_name}}}}.</p>`, { format }), values({ nextStep: null }));
    expect(plain.html).not.toContain("Ana");
    expect(sent).toEqual(plain);
  });
});

it.each(["branded", "letter"] as const)("a %s email never tags an address its app sent for this one person", (format) => {
  // Each opens the app as Ana. No list could know every shape such an address takes.
  for (const hers of ["https://my.kilnbookings.example/sign-in/8f2kQ9abc", "https://my.kilnbookings.example/accounts/reset/MQ/c7x-4f1/", "https://my.kilnbookings.example/anmelden/8f2kQ9"]) {
    const v = values({ nextStep: { label: "Book your class", url: hers }, checklist: [{ label: "Finish your booking", done: false, url: hers }, { label: "Pick a class", done: false, url: APP }] });
    const it_ = item(`<p>{{block.next_step}}</p><p>{{block.checklist}}</p><p><a href="{{next_step.url}}">Book</a> or go to {{next_step.url}}, or <a href="${SITE}">see the classes</a></p>`, { format });
    const plain = renderLifecycleEmail({ item: it_, values: v });
    const sent = renderLifecycleEmail({ item: it_, values: v, links: { html: tagger.html, step: (url) => (url === APP ? tagger.address(url) : url) } });
    expect(plain.html.split(`href="${hers}"`).length - 1).toBe(3);
    expect(sent.html).toBe(plain.html.replace(`href="${APP}"`, `href="${APP}&amp;${TAG}"`).replace(`href="${SITE}"`, `href="${SITE}?${TAG}"`));
    expect(sent.missing).toEqual([]);
  }
});

it("tags a layout's links, pictures and buttons, and leaves its footer alone", () => {
  const layout = EmailLayoutSchema.parse({
    blocks: [
      { id: "t1", kind: "text", html: `<p>Hi {{user.first_name}}, <a href="${SITE}">the classes</a></p>` },
      { id: "i1", kind: "image", src: "https://harbourkiln.example/clay.png", alt: "Clay", href: SITE },
      { id: "b1", kind: "button", label: "Book", href: "{{next_step.url}}" },
      { id: "s1", kind: "social", links: [{ platform: "instagram", url: "https://www.instagram.com/harbourkiln" }, { platform: "website", url: SITE }] },
      { id: "f1", kind: "footer" },
    ],
  });
  const { sent, plain } = both(item("", { layout }));
  expect(plain.html.split(`href="${SITE}"`).length - 1).toBe(3);
  expect(plain.html).toContain(`href="${APP}"`);
  expect(plain.html).toContain(`href="${PRIVACY}"`);
  expect(sent.html).toBe(plain.html.replaceAll(`href="${APP}"`, `href="${APP}&amp;${TAG}"`).replaceAll(`href="${SITE}"`, `href="${SITE}?${TAG}"`));
});
