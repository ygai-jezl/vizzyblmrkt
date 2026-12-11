import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { TEXT_VERSION } from "@/lib/ontology/consent";
import { listSettingsVersions } from "@/lib/settings/history";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import {
  applyWordingSave,
  DEFAULT_EDITION,
  DEFAULT_WORDING,
  defaultVersion,
  fillWords,
  formKindOf,
  ideaMatch,
  isVersionId,
  OFFERS_MATCH,
  offersFor,
  parseVersion,
  statementFor,
  WORDING_KINDS,
  WORDING_SUBJECT,
  WordingSaveSchema,
  type WordingSetting,
} from "./wording";
import { keptOffersVersion, keptVersion, readWording, saveWording, shownWords, wordsOfVersion } from "./wordingStore";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "usr_1" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", role: "admin", userId: "usr_2" };
const NOW = "2026-12-01T10:00:00.000Z";
const by = { type: "member" as const, id: "usr_1" };
const ON = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_WORDING_ENABLED"];

const campaign = (over: Partial<Campaign> = {}) => ({ id: "agency-audits", waitlistName: "Join the list", productName: "Agency audits", ...over }) as Campaign;
const tenant = { id: "ten_A", tenantName: "Loaf Lane" } as Tenant;

describe("YouGrow's words", () => {
  it("follow the house style: no dashes as punctuation and none of the AI tells", () => {
    for (const edition of Object.values(DEFAULT_WORDING)) {
      for (const kind of WORDING_KINDS) {
        expect(dashesIn(edition[kind]), kind).toEqual([]);
        expect(aiTellsIn(edition[kind]), kind).toEqual([]);
      }
    }
  });

  it("edition 1 is frozen: these exact words are in proofs for good", () => {
    // Never edit an edition. New default words are a new edition (DEFAULT_EDITION moves on); edition 1
    // stays, word for word, because every sign-up that saw d1.* reads its words from here.
    expect(DEFAULT_WORDING[1]).toEqual({
      signup: "Get early access and updates about {idea} from {brand} by email. Unsubscribe any time.",
      newsletter: "Get {idea} emails from {brand}. Unsubscribe any time.",
      offers: "Also email me news and offers from {brand}",
    });
  });

  it("name the brand and, for a form's own words, the idea", () => {
    const words = DEFAULT_WORDING[DEFAULT_EDITION]!;
    for (const kind of WORDING_KINDS) expect(words[kind]).toContain("{brand}");
    expect(words.signup).toContain("{idea}");
    expect(words.newsletter).toContain("{idea}");
    expect(fillWords(words.signup, { brand: "Loaf Lane", idea: "Agency audits" })).toBe("Get early access and updates about Agency audits from Loaf Lane by email. Unsubscribe any time.");
  });

  it("have version ids a proof can keep and read back", () => {
    for (const kind of WORDING_KINDS) {
      expect(TEXT_VERSION.test(defaultVersion(kind))).toBe(true);
      expect(parseVersion(defaultVersion(kind))).toEqual({ by: "default", edition: DEFAULT_EDITION, kind });
    }
    expect(parseVersion("7")).toEqual({ by: "brand", rev: 7 });
    expect(parseVersion("999999")).toEqual({ by: "brand", rev: 999999 });
    for (const bad of ["0", "07", "v7", "d1.other", "", null, "x".repeat(41), "1234567"]) expect(parseVersion(bad as string)).toBeNull();
  });

  it("never keeps an id that could carry an address or a phone number", () => {
    for (const ok of ["4", "123456", "d1.signup", "form-v2", "2026.12"]) expect(isVersionId(ok), ok).toBe(true);
    for (const bad of ["07700900123", "1234567", "sam@example.com", "+447700900123", "a b", "x".repeat(41), "", 42, null]) expect(isVersionId(bad), String(bad)).toBe(false);
  });

  it("fills the names in one pass, as typed", () => {
    expect(fillWords("From {brand} about {idea}.", { brand: "{idea} Labs", idea: "Price $& tips" })).toBe("From {idea} Labs about Price $& tips.");
    expect(fillWords("{brand}{brand}", { brand: "$1", idea: "x" })).toBe("$1$1");
  });
});

describe("which words a form shows", () => {
  const setting: WordingSetting = {
    items: [
      { key: "signup", label: "Idea sign-up", text: "Brand words about {idea}.", version: 2 },
      { key: "idea:own-idea", label: "Own words for Own", text: "Own words.", version: 3 },
      { key: "idea:back", label: "Own words for Back", text: "Old own words.", version: 4, archivedAt: NOW },
      { key: "offers", label: "Offers tick box", text: null, version: null, on: false },
    ],
  };

  it("an idea's own words, else the brand's for its kind, else YouGrow's", () => {
    expect(statementFor(setting, "own-idea", "signup")).toEqual({ text: "Own words.", version: "3", by: "idea" });
    expect(statementFor(setting, "back", "signup")).toEqual({ text: "Brand words about {idea}.", version: "2", by: "brand" });
    expect(statementFor(setting, "any", "newsletter")).toEqual({ text: DEFAULT_WORDING[1]!.newsletter, version: "d1.newsletter", by: "default" });
    expect(statementFor(null, "any", "signup").version).toBe("d1.signup");
    expect(formKindOf({ idea: { justAList: true } })).toBe("newsletter");
    expect(formKindOf({})).toBe("signup");
  });

  it("the offers box only while the brand has it on", () => {
    expect(offersFor(setting)).toBeNull();
    expect(offersFor(null)).toBeNull();
    const on = { items: setting.items.map((i) => (i.key === "offers" ? { ...i, on: true } : i)) };
    expect(offersFor(on)).toEqual({ text: DEFAULT_WORDING[1]!.offers, version: "d1.offers", by: "default" });
    const own = { items: on.items.map((i) => (i.key === "offers" ? { ...i, text: "Also send me offers", version: 5 } : i)) };
    expect(offersFor(own)).toEqual({ text: "Also send me offers", version: "5", by: "brand" });
  });
});

describe("a save", () => {
  it("takes one of new words, the box on or off, or back to the words before", () => {
    expect(WordingSaveSchema.safeParse({ key: "signup", baseRev: 0, text: "Hello {brand}." }).success).toBe(true);
    expect(WordingSaveSchema.safeParse({ key: "idea:agency-audits", baseRev: 2, reset: true }).success).toBe(true);
    expect(WordingSaveSchema.safeParse({ key: "offers", baseRev: 1, on: true }).success).toBe(true);
    for (const bad of [
      { key: "signup", baseRev: 0 },
      { key: "signup", baseRev: 0, text: "a", reset: true },
      { key: "signup", baseRev: 0, on: true },
      { key: "signup", baseRev: 0, text: "" },
      { key: "signup", baseRev: 0, text: "two\nlines" },
      { key: "signup", baseRev: 0, text: "<b>bold</b>" },
      { key: "signup", baseRev: 0, text: "x".repeat(301) },
      { key: "other", baseRev: 0, text: "Hello" },
      { key: "idea:has space", baseRev: 0, text: "Hello" },
      { key: "signup", baseRev: -1, text: "Hello" },
      { key: "signup", baseRev: 0, text: "Hello", tenantId: "ten_B" },
    ]) {
      expect(WordingSaveSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("archives instead of removing, and keeps the box's row to hold on", () => {
    const first = applyWordingSave(null, { key: "signup", baseRev: 0, text: "One" }, 1, "", NOW);
    expect(first).toEqual({ items: [{ key: "signup", label: "Idea sign-up", text: "One", version: 1, since: NOW, archivedAt: null }] });
    const reset = applyWordingSave(first as WordingSetting, { key: "signup", baseRev: 1, reset: true }, 2, "", NOW);
    expect(reset).toEqual({ items: [{ key: "signup", label: "Idea sign-up", text: "One", version: 1, since: NOW, archivedAt: NOW }] });
    expect(applyWordingSave(reset as WordingSetting, { key: "signup", baseRev: 2, reset: true }, 3, "", NOW)).toBe("unchanged");
    const box = applyWordingSave(null, { key: "offers", baseRev: 0, on: true }, 1, "", NOW) as WordingSetting;
    expect(box.items[0]).toMatchObject({ key: "offers", on: true, text: null, version: null });
    const worded = applyWordingSave(box, { key: "offers", baseRev: 1, text: "Offers please" }, 2, "", NOW) as WordingSetting;
    expect(worded.items[0]).toMatchObject({ on: true, text: "Offers please", version: 2 });
    expect((applyWordingSave(worded, { key: "offers", baseRev: 2, reset: true }, 3, "", NOW) as WordingSetting).items[0]).toMatchObject({ on: true, text: null, version: null });
    expect(applyWordingSave(worded, { key: "offers", baseRev: 2, text: "Offers please" }, 3, "", NOW)).toBe("unchanged");
  });
});

describe("the store", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("makes a version on each change, kept in the settings log with who saved it", async () => {
    const db = new FakeFirestore();
    expect(await readWording(A, db)).toEqual({ setting: null, rev: 0 });
    expect(await saveWording(A, { key: "signup", baseRev: 0, text: "First {idea}." }, by, { db, nowIso: NOW })).toMatchObject({ ok: true, rev: 1 });
    expect(await saveWording(A, { key: "signup", baseRev: 1, text: "Second {idea}." }, by, { db, nowIso: NOW })).toMatchObject({ ok: true, rev: 2 });
    expect(await saveWording(A, { key: "offers", baseRev: 2, on: true }, by, { db, nowIso: NOW })).toMatchObject({ ok: true, rev: 3 });
    const { versions } = await listSettingsVersions(A, WORDING_SUBJECT, {}, db);
    expect(versions.map((v) => v.rev)).toEqual([3, 2, 1]);
    expect(versions.every((v) => v.by.type === "member" && v.by.id === "usr_1")).toBe(true);
    expect(versions[1]!.items).toEqual([expect.objectContaining({ key: "signup", change: "changed" })]);
    // Each version keeps its own words: a sign-up that saw version 1 still reads them.
    const idea = ideaMatch("agency-audits");
    expect(await wordsOfVersion(A, "1", idea, db)).toEqual({ text: "First {idea}.", since: NOW });
    expect(await wordsOfVersion(A, "2", idea, db)).toEqual({ text: "Second {idea}.", since: NOW });
    expect(await wordsOfVersion(A, "3", idea, db)).toBeNull();
    expect(await wordsOfVersion(A, "d1.offers", OFFERS_MATCH, db)).toEqual({ text: DEFAULT_WORDING[1]!.offers, since: null });
    expect(await wordsOfVersion(A, "d9.signup", idea, db)).toBeNull();
    expect(await wordsOfVersion(A, "nonsense", idea, db)).toBeNull();
  });

  it("refuses a stale save, an unchanged one and another brand's idea, and leaves other brands alone", async () => {
    const db = new FakeFirestore();
    await saveWording(A, { key: "signup", baseRev: 0, text: "Mine." }, by, { db, nowIso: NOW });
    expect(await saveWording(A, { key: "signup", baseRev: 0, text: "Stale." }, by, { db, nowIso: NOW })).toEqual({ ok: false, error: "settings_changed" });
    expect(await saveWording(A, { key: "signup", baseRev: 1, text: "Mine." }, by, { db, nowIso: NOW })).toEqual({ ok: false, error: "unchanged" });
    await forTenant(B, db).campaigns.create("their-idea", { ...campaign({ id: "their-idea" }), tenantId: "ten_B" } as never);
    expect(await saveWording(A, { key: "idea:their-idea", baseRev: 1, text: "Theirs." }, by, { db, nowIso: NOW })).toEqual({ ok: false, error: "idea_not_found" });
    expect(await readWording(B, db)).toEqual({ setting: null, rev: 0 });
    // B's version 1 is B's own, never A's words.
    await saveWording(B, { key: "signup", baseRev: 0, text: "Brand B." }, { type: "member", id: "usr_2" }, { db, nowIso: NOW });
    expect((await wordsOfVersion(A, "1", ideaMatch("x"), db))?.text).toBe("Mine.");
    expect((await wordsOfVersion(B, "1", ideaMatch("x"), db))?.text).toBe("Brand B.");
  });

  it("labels an idea's own words with its name", async () => {
    const db = new FakeFirestore();
    await forTenant(A, db).campaigns.create("agency-audits", { ...campaign(), tenantId: "ten_A" } as never);
    const r = await saveWording(A, { key: "idea:agency-audits", baseRev: 0, text: "Just this idea." }, by, { db, nowIso: NOW });
    expect(r).toMatchObject({ ok: true, setting: { items: [{ key: "idea:agency-audits", label: "Own words for Agency audits", version: 1 }] } });
  });

  it("shows nothing new while the switch is off, and the filled in words while it is on", async () => {
    const db = new FakeFirestore();
    expect(await shownWords(A, campaign(), tenant, db)).toBeNull();
    for (const s of ON) vi.stubEnv(s, "true");
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
    expect(await shownWords(A, campaign(), tenant, db)).toEqual({
      statement: { words: "Get early access and updates about Agency audits from Loaf Lane by email. Unsubscribe any time.", version: "d1.signup" },
      offers: null,
      privacyUrl: null,
    });
    await saveWording(A, { key: "offers", baseRev: 0, on: true }, by, { db, nowIso: NOW });
    const withPolicy = { ...tenant, emailSenderConfig: { privacyPolicyUrl: "https://loaflane.example/privacy", domains: [] } } as Tenant;
    expect(await shownWords(A, campaign({ idea: { justAList: true } } as Partial<Campaign>), withPolicy, db)).toEqual({
      statement: { words: "Get Agency audits emails from Loaf Lane. Unsubscribe any time.", version: "d1.newsletter" },
      offers: { words: "Also email me news and offers from Loaf Lane", version: "d1.offers" },
      privacyUrl: "https://loaflane.example/privacy",
    });
  });

  it("keeps what a page sent, as sent, and nothing when it sent nothing: never today's words in its place", () => {
    expect(keptVersion("1")).toBe("1");
    expect(keptVersion("99")).toBe("99");
    expect(keptVersion("d1.signup")).toBe("d1.signup");
    expect(keptVersion(undefined)).toBeNull();
    expect(keptVersion(null)).toBeNull();
    expect(keptVersion("not one")).toBeNull();
  });

  it("keeps a ticked box only while the brand has it on now: with it off a sent tick is ignored", () => {
    expect(keptOffersVersion("d1.offers", true)).toBe("d1.offers");
    expect(keptOffersVersion(undefined, true)).toBeNull();
    expect(keptOffersVersion("d1.offers", false)).toBeNull();
    expect(keptOffersVersion("4", false)).toBeNull();
  });

  it("reads a version's words only for the statement its place could show", async () => {
    const db = new FakeFirestore();
    await forTenant(A, db).campaigns.create("agency-audits", { ...campaign(), tenantId: "ten_A" } as never);
    await saveWording(A, { key: "signup", baseRev: 0, text: "Sign up for {idea}." }, by, { db, nowIso: NOW });
    await saveWording(A, { key: "offers", baseRev: 1, text: "Offers please." }, by, { db, nowIso: NOW });
    await saveWording(A, { key: "idea:agency-audits", baseRev: 2, text: "Only this idea." }, by, { db, nowIso: NOW });
    // The sign-up's words never stand for the box, nor the box's for a sign-up.
    expect(await wordsOfVersion(A, "1", OFFERS_MATCH, db)).toBeNull();
    expect(await wordsOfVersion(A, "2", ideaMatch("agency-audits"), db)).toBeNull();
    expect((await wordsOfVersion(A, "2", OFFERS_MATCH, db))?.text).toBe("Offers please.");
    // An idea's own words are that idea's, never another's.
    expect((await wordsOfVersion(A, "3", ideaMatch("agency-audits"), db))?.text).toBe("Only this idea.");
    expect(await wordsOfVersion(A, "3", ideaMatch("another-idea"), db)).toBeNull();
    expect(await wordsOfVersion(A, "d1.signup", OFFERS_MATCH, db)).toBeNull();
    expect(await wordsOfVersion(A, "d1.offers", ideaMatch("agency-audits"), db)).toBeNull();
  });
});
