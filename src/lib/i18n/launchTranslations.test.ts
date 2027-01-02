import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { launchTranslationIdOf, type LaunchWords } from "@/lib/types/translation";
import {
  approvedLaunchLanguages,
  approvedLaunchWords,
  launchLanguages,
  launchTranslationsAction,
  launchTranslationsView,
  launchWordsOf,
  queueLaunchTranslations,
  type LaunchTranslationsView,
} from "./launchTranslations";
import { translateLaunch, type LaunchTranslateInput, type LaunchTranslateResult } from "./translateLaunch";
import { runTranslations } from "./translationsTick";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";

/** A launch page's own words in other languages (PAGE_LANGUAGES_ENABLED). Made-up launch. */

const A = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as TenantContext;
const NOW = Date.parse("2026-11-28T09:00:00.000Z");
const fdb = (db: FakeFirestore) => db as unknown as FirestoreLike;

function on() {
  for (const n of ["PAGE_LANGUAGES_ENABLED", "ASSET_TRANSLATIONS_ENABLED", "LANGUAGE_READERS_ENABLED", "CONTENT_LANGUAGE_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED"]) vi.stubEnv(n, "true");
}
beforeEach(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

const CAMPAIGN = {
  id: "camp1",
  tenantId: "ten_A",
  waitlistName: "Fernlight",
  productName: "Fernlight",
  configurationStyleJson: { statusDescription: "You're on the list, {{first_name}}.", joinButtonLabel: "Join the waitlist" },
  aiConversation: { enabled: true, introLine: "Tell us what you need." },
  questions: [{ question_value: "What is your role?", optional: false, answer_value: ["Founder", "Marketer"] }],
} as unknown as Campaign;

function world() {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", {
    tenantName: "Acme",
    rootDomain: "acme.example",
    status: "active",
    region: "us",
    allowedOrigins: [],
    billingTier: "pro",
    ownerId: "usr_1",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    defaultLocale: "en",
    supportedLocales: ["en", "fr", "it"],
  });
  const { id: _id, ...doc } = CAMPAIGN as Campaign & Record<string, unknown>;
  db.seed("campaigns", "camp1", doc);
  return db;
}

const french = async (input: LaunchTranslateInput): Promise<LaunchTranslateResult> => ({
  ok: true,
  tries: 1,
  fields: { ...input.words, waitlistName: "Fernlight FR", joinButtonLabel: "Rejoindre la liste", questions: [{ question: "Quel est votre rôle ?", answers: ["Fondateur", "Marketeur"] }] },
});

describe("which languages a launch page gets", () => {
  it("offers each of its languages with widget words, other than its own", async () => {
    on();
    const db = world();
    const tenant = (db.raw("tenants", "ten_A") ?? null) as never;
    expect(launchLanguages(CAMPAIGN, tenant)).toEqual(["fr"]);
    expect(launchWordsOf(CAMPAIGN)).toMatchObject({ waitlistName: "Fernlight", joinButtonLabel: "Join the waitlist", questions: [{ question: "What is your role?", answers: ["Founder", "Marketer"] }] });
  });
});

describe("a question about price", () => {
  const priced = { ...CAMPAIGN, questions: [{ question_value: "What is your role?", optional: false, answer_value: ["£8", "£12"], ask: "price", currency: "GBP", amounts: [800, 1200] }] } as Campaign;

  it("has its words translated and its prices left alone", () => {
    expect(launchWordsOf(priced).questions).toEqual([{ question: "What is your role?", answers: null }]);
  });

  it("drops the old choices' words when approved words are still shown for it", async () => {
    on();
    const db = world();
    await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db));
    await runTranslations({ deadlineMs: NOW + 95_000 }, { db: fdb(db), now: () => NOW, translateLaunch: french, log: () => {} });
    const fr = ((await launchTranslationsView(A, "camp1", fdb(db))).body as LaunchTranslationsView).versions[0]!;
    await launchTranslationsAction(A, "camp1", { action: "approve", id: fr.id, rev: fr.rev }, fdb(db));
    expect((await approvedLaunchWords(A, CAMPAIGN, null, "fr", fdb(db)))?.questions).toEqual([{ question: "Quel est votre rôle ?", answers: ["Fondateur", "Marketeur"] }]);
    const shown = await approvedLaunchWords(A, priced, null, "fr", fdb(db));
    for (const q of shown?.questions ?? []) expect(q.answers).toBeNull();
  });
});

describe("choices changed after their words were approved", () => {
  const asks = (answer_value: string[] | null, question_value = "Which treats?") => ({ question_value, optional: false, answer_value });
  const launch = (...questions: object[]) => ({ ...CAMPAIGN, questions }) as unknown as Campaign;
  const FR = { "Which treats?": "Quels goûts ?", "Peanut butter": "Cacahuète", Carrot: "Carotte", Beetroot: "Betterave" } as Record<string, string>;
  const toFrench = async (input: LaunchTranslateInput) => ({ ok: true as const, fields: { ...input.words, questions: input.words.questions.map((q) => ({ question: FR[q.question] ?? `${q.question} FR`, answers: q.answers?.map((a) => FR[a] ?? `${a} FR`) ?? null })) } });
  const shown = async (db: FakeFirestore, c: Campaign) => (await approvedLaunchWords(A, c, null, "fr", fdb(db)))?.questions;

  it("keep each choice as itself, and read a new one as the founder wrote it", async () => {
    on();
    const before = launch(asks(["Peanut butter", "Carrot", "Beetroot"]), asks(null, "Your dog's name?"));
    const db = world();
    db.seed("campaigns", "camp1", { ...(before as object), id: undefined });
    await queueLaunchTranslations(A, { campaign: before, nowMs: NOW }, fdb(db));
    await runTranslations({ deadlineMs: NOW + 95_000 }, { db: fdb(db), now: () => NOW, translateLaunch: toFrench as never, log: () => {} });
    const fr = ((await launchTranslationsView(A, "camp1", fdb(db))).body as LaunchTranslationsView).versions[0]!;
    await launchTranslationsAction(A, "camp1", { action: "approve", id: fr.id, rev: fr.rev }, fdb(db));
    expect(await shown(db, before)).toEqual([{ question: "Quels goûts ?", answers: ["Cacahuète", "Carotte", "Betterave"] }, { question: "Your dog's name? FR", answers: null }]);
    // Carrot is off and Liver is on. By its place, "Carotte" would have kept Beetroot.
    const after = launch(asks(["Peanut butter", "Beetroot", "Liver"]));
    await queueLaunchTranslations(A, { campaign: after, nowMs: NOW }, fdb(db));
    expect(await shown(db, after)).toEqual([{ question: "Quels goûts ?", answers: ["Cacahuète", "Betterave", "Liver"] }]);
    // The first question is off, so the second is no longer asked in its words.
    expect(await shown(db, launch(asks(null, "Your dog's name?")))).toEqual([{ question: "Your dog's name? FR", answers: null }]);
  });

  it("are still kept as themselves when they were approved before we wrote down what they were made from", async () => {
    on();
    const before = launch(asks(["Peanut butter", "Carrot", "Beetroot"]), asks(null, "Your dog's name?"));
    const words = { ...launchWordsOf(before), questions: [{ question: "Quels goûts ?", answers: ["Cacahuète", "Carotte", "Betterave"] }, { question: "Son nom ?", answers: null }] };
    const approvedLongAgo = async () => {
      const db = world();
      await queueLaunchTranslations(A, { campaign: before, nowMs: NOW }, fdb(db));
      const id = launchTranslationIdOf("camp1", "fr");
      const doc = db.raw("translations", id)!;
      db.seed("translations", id, { ...doc, state: "approved", approved: { fields: words, sourceHash: doc.sourceHash, by: "ai", at: "2026-11-01T09:00:00.000Z", from: doc.from, approvedBy: "usr_admin", approvedAt: "2026-11-01T09:00:00.000Z" } });
      return { db, id };
    };
    const after = launch(asks(["Peanut butter", "Beetroot"]), asks(null, "Your dog's name?"));
    const { db, id } = await approvedLongAgo();
    expect(await shown(db, before)).toEqual(words.questions);
    // The next change is the last time anything can say what they were made from.
    await queueLaunchTranslations(A, { campaign: after, nowMs: NOW }, fdb(db));
    expect(await shown(db, after)).toEqual([{ question: "Quels goûts ?", answers: ["Cacahuète", "Betterave"] }, { question: "Son nom ?", answers: null }]);

    // Changed before we began to: by their place, and never where there are more or fewer now.
    db.seed("translations", id, { ...db.raw("translations", id), approved: { ...(db.raw("translations", id)!.approved as object), asked: undefined } });
    expect(await shown(db, after)).toEqual([{ question: "Quels goûts ?", answers: null }, { question: "Son nom ?", answers: null }]);
    expect(await shown(db, launch(asks(["Peanut", "Carrot", "Beetroot"]), asks(null, "Your dog's name?")))).toEqual(words.questions);
    expect(await shown(db, launch(asks(null, "Your dog's name?")))).toEqual([{ question: "Your dog's name?", answers: null }]);
  });
});

describe("a launch page's words", () => {
  it("are queued on save, made by the lane, approved, and then shown", async () => {
    on();
    const db = world();
    expect(await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db))).toBe(1);
    expect(await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db))).toBe(0);
    await runTranslations({ deadlineMs: NOW + 95_000 }, { db: fdb(db), now: () => NOW, translateLaunch: french, log: () => {} });
    const view = (await launchTranslationsView(A, "camp1", fdb(db))).body as LaunchTranslationsView;
    const fr = view.versions[0]!;
    expect(fr).toMatchObject({ lang: "fr", state: "to_check", rev: 1 });
    expect(await approvedLaunchWords(A, CAMPAIGN, null, "fr", fdb(db))).toBeNull();
    expect((await launchTranslationsAction(A, "camp1", { action: "approve", id: fr.id, rev: fr.rev }, fdb(db))).body).toEqual({ approved: 1 });
    expect(await approvedLaunchWords(A, CAMPAIGN, null, "fr", fdb(db))).toMatchObject({ waitlistName: "Fernlight FR" });
    expect(await approvedLaunchLanguages(A, CAMPAIGN, (db.raw("tenants", "ten_A") ?? null) as never, fdb(db))).toEqual(["fr"]);
  });

  it("keeps the page's shape in a person's own words", async () => {
    on();
    const db = world();
    await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db));
    await runTranslations({ deadlineMs: NOW + 95_000 }, { db: fdb(db), now: () => NOW, translateLaunch: french, log: () => {} });
    const fr = ((await launchTranslationsView(A, "camp1", fdb(db))).body as LaunchTranslationsView).versions[0]!;
    const fields = fr.draft!.fields;
    const lostAnswer = { ...fields, questions: [{ question: "Rôle ?", answers: ["Fondateur"] }] };
    expect((await launchTranslationsAction(A, "camp1", { action: "save", id: fr.id, rev: fr.rev, fields: lostAnswer }, fdb(db))).body).toEqual({ error: "shape_changed" });
    expect((await launchTranslationsAction(A, "camp1", { action: "save", id: fr.id, rev: fr.rev, fields: { ...fields, waitlistName: "Fernlight" } }, fdb(db))).body).toEqual({ saved: true });
  });

  it("needs the brand's feature to make one, and does nothing while the switch is off", async () => {
    on();
    const db = world();
    vi.stubEnv("GRANTED_ONLY_FEATURES", "translations");
    expect((await launchTranslationsAction(A, "camp1", { action: "make", lang: "fr" }, fdb(db))).status).toBe(403);
    vi.unstubAllEnvs();
    expect(await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db))).toBe(0);
  });
});

describe("a launch page's words under the learning loops (LOOPS_ENABLED, learning loops step 5)", () => {
  /** What this brand's week counts under the translation kind: made against its stamp, and why none. */
  const counted = (db: FakeFirestore) => {
    const week = sumWeek(db, "ten_A", loopWeekOf(new Date())) as { c?: Record<string, unknown>; u?: Record<string, unknown> };
    return { stamped: week.c?.translation, unstamped: week.u?.translation };
  };
  const run = (db: FakeFirestore, translate: (input: LaunchTranslateInput) => Promise<LaunchTranslateResult> = french) =>
    runTranslations({ deadlineMs: NOW + 95_000 }, { db: fdb(db), now: () => NOW, translateLaunch: translate, log: () => {} });

  it("counts each one made once its draft is kept, and a run with nothing queued counts no more", async () => {
    on();
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = world();
    await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(db));
    await run(db);
    expect(counted(db)).toEqual({ stamped: { translation: { v0: { none: { made: 1 } } } }, unstamped: undefined });
    await run(db);
    expect(counted(db)).toEqual({ stamped: { translation: { v0: { none: { made: 1 } } } }, unstamped: undefined });
  });

  it("counts a failed one as nothing made, and nothing at all with LOOPS_ENABLED off (decision 22)", async () => {
    on();
    vi.stubEnv("LOOPS_ENABLED", "true");
    const failed = world();
    await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(failed));
    await run(failed, async () => ({ ok: false, tries: 2, reason: "No answer came back in time." }));
    expect(counted(failed)).toEqual({ stamped: undefined, unstamped: undefined });
    vi.stubEnv("LOOPS_ENABLED", "false");
    const off = world();
    await queueLaunchTranslations(A, { campaign: CAMPAIGN, nowMs: NOW }, fdb(off));
    await run(off);
    expect(((await launchTranslationsView(A, "camp1", fdb(off))).body as LaunchTranslationsView).versions[0]).toMatchObject({ state: "to_check" });
    expect(off.dump("loop_days")).toEqual([]);
  });
});

describe("translateLaunch", () => {
  const words: LaunchWords = launchWordsOf(CAMPAIGN);
  const answer = (pairs: Record<string, string>) => JSON.stringify({ strings: Object.entries(pairs).map(([key, text]) => ({ key, text })) });
  const good = { waitlistName: "Fernlight", statusDescription: "Vous êtes inscrit, {{first_name}}.", joinButtonLabel: "Rejoindre", introLine: "Dites-nous.", q0: "Votre rôle ?", q0a0: "Fondateur", q0a1: "Marketeur" };
  const input = { words, from: "en", to: "fr", glossary: ["Fernlight"], usage: NO_USAGE };

  it("puts every string back in its place", async () => {
    const generate = vi.fn().mockResolvedValueOnce(answer(good));
    expect(await translateLaunch(input, { generate })).toEqual({
      ok: true,
      tries: 1,
      fields: { waitlistName: "Fernlight", statusDescription: "Vous êtes inscrit, {{first_name}}.", joinButtonLabel: "Rejoindre", introLine: "Dites-nous.", questions: [{ question: "Votre rôle ?", answers: ["Fondateur", "Marketeur"] }] },
    });
  });

  it("fails on a lost token or answers that became the same", async () => {
    const bad = answer({ ...good, statusDescription: "Vous êtes inscrit.", q0a1: "Fondateur" });
    const res = await translateLaunch(input, { generate: vi.fn().mockResolvedValue(bad) });
    expect(res).toMatchObject({ ok: false, tries: 2, reason: 'The string "statusDescription" changed or lost a merge token in double braces.' });
  });
});
