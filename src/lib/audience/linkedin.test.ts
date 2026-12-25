import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import { deterministicAgentActionId, deterministicCompanyId } from "@/lib/crm/identifiers";
import { T0, TENANT_ID, ctx, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { exportWholePerson } from "./personExport";
import type { Contact } from "@/lib/types/contact";
import { addPerson, newPersonKey, type PastedPerson } from "./addPerson";
import { personIdOf, syncPerson } from "./personSync";
import { isLinkedInCompanyPage, isLinkedInKey, linkedinKey, linkedinPages, linkedinProfile, LINKEDIN_WORDS, lostItsCapitals } from "./linkedin";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/** Made-up people and profiles only. */

const NOW = new Date(T0).toISOString();

function pasted(over: Partial<PastedPerson>): PastedPerson {
  return {
    email: null,
    phone: null,
    firstName: "Jo",
    lastName: "Example",
    fields: {},
    via: "paste",
    agreed: null,
    draftId: null,
    source: "A test list",
    agentActionId: deterministicAgentActionId(TENANT_ID, "paste:test"),
    ...over,
  } as PastedPerson;
}

describe("linkedinProfile", () => {
  it("reads a profile however it is written, kept tidy", () => {
    for (const raw of [
      "https://www.linkedin.com/in/Jo-Example/",
      "linkedin.com/in/jo-example",
      "http://uk.linkedin.com/in/jo-example?trk=abc",
      "www.linkedin.com/in/jo-example/details/experience/",
      // As LinkedIn's own emails and its mobile site link to it.
      "https://www.linkedin.com/comm/in/jo-example?midToken=abc",
      "https://www.linkedin.com/mwlite/in/jo-example",
    ]) {
      expect(linkedinProfile(raw)).toEqual({ handle: "jo-example", url: "https://www.linkedin.com/in/jo-example" });
    }
  });

  it("reads a handle in any script, and an accent however it was typed", () => {
    const hangul = String.fromCodePoint(0xae40, 0xbbfc, 0xc900);
    const arabic = String.fromCodePoint(0x633, 0x627, 0x631, 0x629);
    for (const handle of [`${hangul}-1a2b3c`, `${arabic}-example`]) {
      const page = `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
      for (const raw of [page, `linkedin.com/in/${handle}/`]) expect(linkedinProfile(raw)).toEqual({ handle, url: page });
    }
    const whole = linkedinProfile(`linkedin.com/in/jos${String.fromCodePoint(0xe9)}-example`);
    expect(whole?.url).toBe("https://www.linkedin.com/in/jos%C3%A9-example");
    expect(linkedinProfile(`linkedin.com/in/jose${String.fromCodePoint(0x301)}-example`)).toEqual(whole);
  });

  it("keeps the capitals of LinkedIn's own member id, which its page doesn't open without", () => {
    const id = "ACoAABcDeFgHiJkLmNoPqRsTuVwXyZ012345678";
    const p = linkedinProfile(`https://www.linkedin.com/in/${id}/`)!;
    expect(p.url).toBe(`https://www.linkedin.com/in/${id}`);
    // One person, though their page was kept in lower case before.
    expect(linkedinKey(p)).toBe(`li:${id.toLowerCase()}`);
    expect(linkedinPages(p)).toEqual([p.url, p.url.toLowerCase()]);
    expect(linkedinPages(linkedinProfile("linkedin.com/in/Acoaa-Example")!)).toEqual(["https://www.linkedin.com/in/acoaa-example"]);
    // One that came without them says so, and a handle never does.
    expect([p, linkedinProfile(p.url.toLowerCase())!, linkedinProfile("linkedin.com/in/jo-example")!].map(lostItsCapitals)).toEqual([false, true, false]);
  });

  it("never reads a company page, another site or junk as a person", () => {
    for (const raw of ["https://www.linkedin.com/company/meadow-seed", "https://example.test/in/jo", "linkedin.com", "jo-example", "", "https://linkedin.com/in/a", "mailto:jo@example.com", "https://user:pw@linkedin.com/in/jo-example", "https://www.linkedin.com/comm/jo-example", "https://www.linkedin.com/jobs/in/jo-example", "https://www.linkedin.com/in/jo%2Fexample"]) {
      expect(linkedinProfile(raw), raw).toBeNull();
    }
    expect(isLinkedInCompanyPage("https://www.linkedin.com/company/meadow-seed/")).toBe(true);
    expect(isLinkedInCompanyPage("https://www.linkedin.com/comm/company/meadow-seed/")).toBe(true);
    expect(isLinkedInCompanyPage("https://www.linkedin.com/in/jo-example")).toBe(false);
  });

  it("keys a LinkedIn only person by their handle, and email always first", () => {
    expect(linkedinKey({ handle: "jo-example" })).toBe("li:jo-example");
    expect(isLinkedInKey("li:jo-example")).toBe(true);
    expect(isLinkedInKey("jo@example.com")).toBe(false);
    expect(newPersonKey({ email: null, phone: null, linkedin: "linkedin.com/in/Jo-Example" })).toBe("li:jo-example");
    expect(newPersonKey({ email: "Jo@Example.com", phone: null, linkedin: "linkedin.com/in/jo-example" })).toBe("jo@example.com");
    expect(newPersonKey({ email: null, phone: "+44 7700 900123", linkedin: "linkedin.com/in/jo-example" })).toBe("+44 7700 900123");
  });

  it("speaks in house style", () => {
    for (const s of Object.values(LINKEDIN_WORDS)) expect([...dashesIn(s), ...aiTellsIn(s)]).toEqual([]);
  });
});

describe("a LinkedIn only person", () => {
  it("is added with reach no, their profile kept and searchable, linked to the firm on their row", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const firm = deterministicCompanyId(TENANT_ID, "meadowseed.test");
    const r = await addPerson(ctx, pasted({ linkedin: "https://www.linkedin.com/in/jo-example/", companyId: firm }), { db, nowIso: NOW });
    const id = personIdOf(TENANT_ID, "li:jo-example");
    expect(r).toMatchObject({ outcome: "created", personId: id });
    const c = { id, ...db.raw("contacts", id) } as Contact;
    expect(c).toMatchObject({ contactKey: "li:jo-example", email: null, phone: null, linkedin: "https://www.linkedin.com/in/jo-example", reach: "no", companyId: firm });
    expect(c.searchTokens).toEqual(expect.arrayContaining(["jo-example", "jo", "example"]));
  });

  it("is the same person when the same profile is pasted again", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(ctx, pasted({ linkedin: "linkedin.com/in/jo-example" }), { db, nowIso: NOW });
    const again = await addPerson(ctx, pasted({ linkedin: "https://uk.linkedin.com/in/JO-EXAMPLE" }), { db, nowIso: NOW });
    expect(again).toEqual({ outcome: "existing", personId: personIdOf(TENANT_ID, "li:jo-example") });
  });

  it("keeps the profile on someone keyed by their email", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(ctx, pasted({ email: "kim@example.com", linkedin: "linkedin.com/in/kim-sample" }), { db, nowIso: NOW });
    const c = db.raw("contacts", personIdOf(TENANT_ID, "kim@example.com")) as Contact;
    expect(c.contactKey).toBe("kim@example.com");
    expect(c.linkedin).toBe("https://www.linkedin.com/in/kim-sample");
  });

  it("stays reach no through a sync: no sign-up or product user can hold their key", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(ctx, pasted({ linkedin: "linkedin.com/in/jo-example" }), { db, nowIso: NOW });
    const r = await syncPerson(ctx, "li:jo-example", { db, nowMs: T0 + 1000 });
    expect(r.personId).toBe(personIdOf(TENANT_ID, "li:jo-example"));
    const c = db.raw("contacts", personIdOf(TENANT_ID, "li:jo-example")) as Contact;
    expect(c.reach).toBe("no");
    expect(c.linkedin).toBe("https://www.linkedin.com/in/jo-example");
  });

  it("is exported whole, profile included", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(ctx, pasted({ linkedin: "linkedin.com/in/jo-example" }), { db, nowIso: NOW });
    const out = await exportWholePerson(ctx, personIdOf(TENANT_ID, "li:jo-example"), { db, nowMs: T0 + 1000 });
    expect(out.found).toBe(true);
    expect(JSON.stringify(out)).toContain("https://www.linkedin.com/in/jo-example");
  });
});

/**
 * Nothing ever emails someone YouGrow has no email for. Every sender today reads sign-ups or
 * product users, never People records. A file that reads People records (`contacts`) and also
 * sends or queues email must be listed here with why it is safe; a new one fails this test until
 * it checks for an email address and is added with its reason.
 */
const READS_PEOPLE_AND_QUEUES: Readonly<Record<string, string>> = {
  "src/app/api/admin/crm/contacts/[contactId]/erase/route.ts": "queues the contact_erase job, which sends nothing to the person",
  "src/lib/consent/mailchimpRetag.ts": "reads People's consent stops and only names launch tags; it sends no email and adds nobody to Mailchimp who isn't there",
};

describe("no sender reads People without an email check", () => {
  it("lists every file that reads People records and sends or queues email", () => {
    const root = process.cwd();
    const SENDS = /\bsendEmail\(|\benqueueEmailJob\(|from\s+["']@\/lib\/mailchimp\/sync["']/;
    const READS_PEOPLE = /\.contacts\.(find|getById|count|page|query|update|create)\b|repo\.contacts\b|["']contacts["']/;
    const found = [...sourceFiles("src/lib", root), ...sourceFiles("src/app", root)]
      .filter((f) => !/\.test\.tsx?$/.test(f) && !f.includes("/testing/"))
      .filter((f) => {
        const text = stripComments(readFileSync(join(root, f), "utf8"));
        return SENDS.test(text) && READS_PEOPLE.test(text);
      })
      .sort();
    expect(found).toEqual(Object.keys(READS_PEOPLE_AND_QUEUES).sort());
  });
});
