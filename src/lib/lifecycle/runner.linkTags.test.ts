import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@/lib/email";
import { linkCode } from "@/lib/linkTags/tag";
import { forTenant } from "@/lib/tenant";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { translationIdOf } from "@/lib/types/translation";
import type { DeliveryMode } from "@/lib/types/lifecycle";
import { enrolUser, enrolmentDocId } from "./enrol";
import { processEnrolment } from "./runner";
import { contextStub, productContext, publishOnboarding, seedUser, seedWorld, sendStub, system, T0, TENANT_ID } from "./testing/fixtures";
import { enrolWaitlistSignup } from "./waitlist/enrol";
import { waitlistEnrolmentId } from "./waitlist/ids";
import { processWaitlistEnrolment } from "./waitlist/runner";
import { CAMPAIGN_ID, publishWaitlist, seedLaunch, seedSignup, welcomeDraft } from "./waitlist/testing/fixtures";

/**
 * Links tagged as a journey's email goes to a person (LINK_TAGS_ENABLED), on the engine that sends
 * product journeys and a launch's welcome journey. Practice runs, tests, and a brand that hasn't
 * ticked the box get exactly today's email. The brand is Harbour Kiln, a pottery studio.
 */
const CLASSES = "https://harbourkiln.example/classes";
const PAGE = `https://launch.example/waitlist/${CAMPAIGN_ID}`;
const SOMEONES = "https://launch.example/waitlist/another_brands";
const ISO0 = new Date(T0).toISOString();

const tagFor = (campaign: string, code: string) => `utm_source=email&utm_medium=email&utm_campaign=${campaign}&utm_content=${code}`;
const inHtml = (s: string) => s.replaceAll("&", "&amp;");
/** An address in the words, as the link it becomes. */
const made = (address: string, tag: string) => `<a href="${address}?${inHtml(tag)}" mc:disable-tracking>${address}</a>`;

beforeEach(() => {
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_MODE_CEILING", "live");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://launch.example");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://launch.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function kiln(db: FakeFirestore, on: boolean): void {
  const tenant = db.raw("tenants", TENANT_ID) as { emailSenderConfig: object };
  db.seed("tenants", TENANT_ID, {
    ...tenant,
    rootDomain: "harbourkiln.example",
    defaultLocale: "en",
    supportedLocales: ["en", "fr"],
    linkTags: { on },
    emailSenderConfig: { ...tenant.emailSenderConfig, privacyPolicyUrl: "https://harbourkiln.example/privacy" },
  });
}

/** An approved French version of an email, with a link in it. */
function inFrench(db: FakeFirestore, journeyId: string, poolId: string, itemId: string): void {
  for (const name of ["ASSET_TRANSLATIONS_ENABLED", "LANGUAGE_READERS_ENABLED", "CONTENT_LANGUAGE_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED"]) vi.stubEnv(name, "true");
  db.seed("translations", translationIdOf(journeyId, poolId, itemId, "fr"), {
    tenantId: TENANT_ID, kind: "journey_email", journeyId, poolId, itemId, lang: "fr", from: "en", state: "approved", rev: 1, sourceHash: "h", draft: null,
    approved: { fields: { subject: "Bienvenue", previewText: null, body: `Bonjour, voyez ${CLASSES}` }, sourceHash: "h", by: "ai", at: ISO0, from: "en", approvedBy: "usr_1", approvedAt: ISO0 },
    failReason: null, leaseUntil: null, createdAt: ISO0, updatedAt: ISO0,
  });
}

interface Opts {
  on?: boolean;
  mode?: DeliveryMode;
  french?: boolean;
  /** What the product sends about this person as the email is made. */
  live?: Parameters<typeof productContext>[0];
}

/** A product journey's first email, which lists the person's next steps in the product. */
async function productEmail({ on = true, mode = "live", french = false, live }: Opts = {}) {
  const db = new FakeFirestore();
  seedWorld(db);
  kiln(db, on);
  const user = seedUser(db, "ana", french ? { locale: "fr" } : {});
  const { journey, version } = await publishOnboarding(db, { mode, testUserIds: ["ana"], shadowInbox: "ops@sandbox.test" });
  if (french) inFrench(db, journey.id, "welcome", "w");
  await enrolUser(system, { journey, version, user, source: "trigger", anchorAt: ISO0 }, { db, nowMs: T0 });
  const sends = sendStub();
  let now = T0;
  const run = () => processEnrolment(system, enrolmentDocId(journey.id, user.id), { db, now: () => now, send: sends.send, fetchContext: contextStub(() => productContext(live)).fetchContext });
  await run();
  now += 15 * 60_000;
  expect(await run()).toBe("sent");
  return { m: sends.sent[0]!, tag: tagFor("onboarding", linkCode("journey", journey.id, "email_welcome")) };
}

/** A launch's welcome email. */
async function launchEmail({ on = true, mode = "live", french = false }: Opts = {}) {
  const db = new FakeFirestore();
  seedLaunch(db, { waitlistName: "Studio opening", productName: "Harbour Kiln" });
  kiln(db, on);
  const ana = seedSignup(db, "ana", { referralLink: `${PAGE}?ref=ANA12`, ...(french ? { locale: "fr" } : {}) });
  const draft = welcomeDraft();
  draft.pools[0]!.items[0]!.body = `Hi {{first_name}}, you're #{{current_rank}}.\n\nSee ${CLASSES} and ${PAGE}, not ${SOMEONES}.\n\nBring a friend: {{referral_link}}`;
  const { journey, version } = await publishWaitlist(db, { draft, mode, testEmails: ["ana@example.test"], shadowInbox: "ops@sandbox.test" });
  if (french) inFrench(db, journey.id, "p_email1", "control");
  const campaign = (await forTenant(system, db).campaigns.getById(CAMPAIGN_ID))!;
  await enrolWaitlistSignup(system, { journey, version, campaign, signup: ana, source: "trigger" }, { db, nowMs: T0 });
  const sends = sendStub();
  expect(await processWaitlistEnrolment(system, waitlistEnrolmentId(journey.id, ana.id), { db, now: () => T0, send: sends.send, syncWeekly: vi.fn(async () => ({ ok: true })) })).toBe("sent");
  return { m: sends.sent[0]!, tag: tagFor("welcome-nurture-studio-opening", linkCode("journey", journey.id, "email1")) };
}

const words = ({ subject, html, text }: EmailMessage) => ({ subject, html, text });

describe("a product journey's email", () => {
  it("goes to the person with the links into the product tagged, and nothing else changed", async () => {
    const plain = words((await productEmail({ on: false })).m);
    const { m, tag } = await productEmail();
    const steps = ["https://app.example.com/brand", "https://app.example.com/audits?new=1", "https://app.example.com/prompts"];
    const join = (address: string) => (address.includes("?") ? "&" : "?");
    for (const step of steps) expect(plain.html).toContain(`href="${step}"`);
    expect(words(m)).toEqual({
      subject: plain.subject,
      html: steps.reduce((html, step) => html.replaceAll(`href="${step}"`, `href="${step}${inHtml(join(step) + tag)}"`), plain.html),
      text: steps.reduce((text, step) => text!.replaceAll(`(${step})`, `(${step}${join(step)}${tag})`), plain.text),
    });
    expect(m.html).toContain('href="https://harbourkiln.example/privacy"');
  });

  it("leaves the address the product sent for this one person exactly as it came", async () => {
    const hers = "https://app.example.com/sign-in/8f2kQ9abc";
    const live = { steps: [{ id: "create_brand", label: "Add your brand", done: false, url: hers }, { id: "run_audit", label: "Run an audit", done: false, url: "https://app.example.com/audits?new=1" }] };
    const plain = words((await productEmail({ on: false, live })).m);
    const { m, tag } = await productEmail({ live });
    expect(plain.html).toContain(`href="${hers}"`);
    const audit = "https://app.example.com/audits?new=1";
    expect(words(m)).toEqual({
      subject: plain.subject,
      html: plain.html.replaceAll(`href="${audit}"`, `href="${audit}&amp;${inHtml(tag)}"`),
      text: plain.text!.replaceAll(`(${audit})`, `(${audit}&${tag})`),
    });
  });

  it("is tagged the same in the reader's language", async () => {
    const { m, tag } = await productEmail({ french: true });
    expect(m.subject).toBe("Bienvenue");
    expect(m.html).toContain(`Bonjour, voyez ${made(CLASSES, tag)}`);
    expect(m.text).toContain(`Bonjour, voyez ${CLASSES}?${tag}\n`);
  });
});

describe("a launch's welcome email", () => {
  it("goes to the person with the brand's own links tagged, and nothing else changed", async () => {
    const plain = words((await launchEmail({ on: false })).m);
    const { m, tag } = await launchEmail();
    expect(words(m)).toEqual({
      subject: plain.subject,
      html: plain.html.replace(`See ${CLASSES} and ${PAGE},`, `See ${made(CLASSES, tag)} and ${made(PAGE, tag)},`),
      text: plain.text!.replace(`See ${CLASSES} and ${PAGE},`, `See ${CLASSES}?${tag} and ${PAGE}?${tag},`),
    });
    // Another brand's page, and the link made for Ana, are as they were.
    expect(m.html).toContain(`not ${SOMEONES}.`);
    expect(m.html).toContain(`Bring a friend: ${PAGE}?ref=ANA12</p>`);
  });

  it("is tagged the same in the reader's language", async () => {
    const { m, tag } = await launchEmail({ french: true });
    expect(m.subject).toBe("Bienvenue");
    expect(m.html).toContain(`Bonjour, voyez ${made(CLASSES, tag)}`);
  });
});

describe.each([
  ["a product journey's email", productEmail],
  ["a launch's welcome email", launchEmail],
])("%s", (_what, email) => {
  it.each<DeliveryMode>(["test", "shadow"])("isn't tagged in a %s send, so nobody counts it as one that went out", async (mode) => {
    const asked = vi.spyOn(TenantCollection.prototype, "find");
    const tagged = words((await email({ mode })).m);
    const reads = asked.mock.calls.length;
    asked.mockClear();
    expect(tagged).toEqual(words((await email({ mode, on: false })).m));
    expect(asked.mock.calls.length).toBe(reads);
    expect(tagged.html).not.toContain("utm_");
  });

  it("is today's email with the switch off or the box not ticked", async () => {
    const notTicked = words((await email({ on: false })).m);
    vi.stubEnv("LINK_TAGS_ENABLED", "");
    expect(words((await email({ on: true })).m)).toEqual(notTicked);
    expect(notTicked.html + notTicked.text).not.toContain("utm_");
  });
});
