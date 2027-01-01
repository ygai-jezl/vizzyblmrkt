import { describe, expect, it, vi } from "vitest";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { firstDraft } from "../blocks/firstDraft";
import { blockOf, findBlock, PageDraftSchema, type PageDraft } from "../blocks/schema";
import { addBlock, moveBlock, removeBlock, setHidden } from "../blocks/order";
import { fullPage } from "../blocks/testing/fullPage";
import { applyFloor, eachAddress, fillDraft, foundWordForWord, holdsContact, knownNumbers, numbersIn, phoneIn, quotesSomeone, stripLinks, undash, unsourcedNumbers, type ModelPage, type Rewrite } from "./floor";
import { findQuotes } from "./plan";
import type { PageOffer, PageSources } from "./sources";

// The floor on Vizzy's words: quotes only word for word, numbers only from the sources, no dashes
// as punctuation, AI tells written again once, and links only from settings.

const campaign = { id: "box", waitlistName: "Rare plant box", productName: "", hideCounts: false, configurationStyleJson: { joinButtonLabel: "Join the list" } } as unknown as Campaign;
const tenant = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" } } as unknown as Tenant;

const sources: PageSources = {
  campaign,
  tenant,
  locale: "en",
  idea: { name: "Rare plant box", product: "", hypothesis: "One rare plant a month, delivered with care notes.", joinWords: "Join the list", hideCounts: false },
  offer: null,
  brand: { name: "Fernhill Plants", category: "Plant shop", statement: "", isNot: [], avoid: [], questions: ["How do you deliver plants safely?", "What if a plant arrives damaged?"] },
  voice: null,
  knowledge: [
    { id: "K1", text: 'A tester said: "The care notes meant my calathea finally stopped dying." Sam, Leeds', title: "Tester calls, March" },
    { id: "K2", text: "Damaged plants are replaced free within 14 days. Over 1,200 plants sent last year.", title: "Delivery" },
  ],
  contact: "hello@fernhill.example.com",
};
const quotes = findQuotes(sources.knowledge);
const fallback = firstDraft(campaign, tenant, "en");

const model = (over: Partial<ModelPage> = {}): ModelPage => ({
  hero: { eyebrow: "Fernhill Plants", heading: "One rare plant a month", lede: "Each plant comes with care notes, so it lives.", button: "Join the list" },
  waitlist: { heading: "Get the first box", line: "Join and we'll write when boxes open." },
  count: { line: "{count} plant lovers have joined" },
  proof: ["Q1"],
  faq: [{ q: 2, answer: "We replace it free within 14 days." }],
  ...over,
});

const input = (page: ModelPage) => ({ page, sources, quotes, questions: sources.brand.questions, look: "paper" as const, fallback });

describe("the small rules", () => {
  it("turns dashes used as punctuation into commas, and keeps ranges", () => {
    expect(undash("One plant — every month")).toBe("One plant, every month");
    expect(undash("Care notes – written by us")).toBe("Care notes, written by us");
    expect(undash("Rare - and fussy")).toBe("Rare, and fussy");
    expect(undash("Open 9–5 daily")).toBe("Open 9–5 daily");
    expect(undash("plant-based")).toBe("plant-based");
  });

  it("takes out any address the model wrote", () => {
    expect(stripLinks("Read more at https://evil.example.com/x today")).toBe("Read more at today");
    expect(stripLinks("Write to sam@example.com or www.example.com.")).toBe("Write to or");
    expect(stripLinks("Claim yours at claim-now.example/join today")).toBe("Claim yours at today");
    // The brand's own name stays, even when it is a web address.
    expect(stripLinks("Plantbox.co sends one plant a month", new Set(["plantbox.co"]))).toBe("Plantbox.co sends one plant a month");
    expect(stripLinks("Node.js and 2.5 kg pots stay")).toBe("Node.js and 2.5 kg pots stay");
    expect(stripLinks("NOW AT GROWKIT.COM")).toBe("NOW AT");
    // A product name the brand map writes stays.
    expect(stripLinks("Built on ASP.NET for teams", new Set(["asp.net"]))).toBe("Built on ASP.NET for teams");
  });

  it("finds each address where it stands, and no more than the address", () => {
    const marked = (text: string) => eachAddress(text, (address) => `<${address}>`);
    expect(marked("Book at https://plants.example/box, or www.plants.example. Ask sam@plants.example!")).toBe("Book at <https://plants.example/box>, or <www.plants.example>. Ask <sam@plants.example>!");
    expect(marked("(see plants.example/care) and “plants.example”")).toBe("(see <plants.example/care>) and “<plants.example>”");
    // The next word follows straight on where no spaces stand between them.
    expect(marked("https://plants.example/boxで予約。plants.example。")).toBe("<https://plants.example/box>で予約。<plants.example>。");
    expect(marked("No address, at 9.30 for £3.50.")).toBe("No address, at 9.30 for £3.50.");
  });

  it("knows a contact detail and a quotation when it sees one", () => {
    expect(holdsContact("Jane, jane@example.com")).toBe(true);
    expect(holdsContact("call 07700 900123")).toBe(true);
    expect(holdsContact("see claim.example")).toBe(true);
    expect(holdsContact("from 2024-2026, 14 days")).toBe(false);
    expect(phoneIn("Text me on 9123 4567")).toBe(true);
    expect(phoneIn("Ring 030/1234567")).toBe(true);
    expect(phoneIn("お電話は０３－１２３４－５６７８まで")).toBe(true);
    expect(phoneIn("Boxes ship from 12/03/2026, 2026-04-01, in 2024-2026 and 2024 / 2026")).toBe(false);
    // Words in quotation marks the sources don't have, in any page language's marks.
    expect(quotesSomeone('"Best plants I have bought," says Sam')).toBe(true);
    expect(quotesSomeone("„Das ist super“, sagt Sam")).toBe(true);
    expect(quotesSomeone("»Das ist super«, sagt Sam")).toBe(true);
    expect(quotesSomeone("山田さんは“毎月届く植物が元気です”と話す")).toBe(true);
    expect(quotesSomeone("山田さんは「毎月届く植物が元気です」と話す")).toBe(true);
    // A button's words the sources have, one or two words in quotes and inch marks are not someone speaking.
    const sources = "Join the list\nウェイトリストに参加する";
    expect(quotesSomeone('Tap "Join the list" to get first access', sources)).toBe(false);
    expect(quotesSomeone("「ウェイトリストに参加する」を押してください", sources)).toBe(false);
    expect(quotesSomeone("The “no dig” way, for small flats")).toBe(false);
    expect(quotesSomeone('Choose "Yes" when asked, then "Confirm"')).toBe(false);
    expect(quotesSomeone('Our 12" pots and 14" planters')).toBe(false);
    expect(quotesSomeone("「参加」を押してください")).toBe(false);
    // The same words with another apostrophe or the punctuation around them are still the sources' words.
    const fr = "Je m'inscris maintenant\nÚnete a la lista\n今すぐ参加しよう";
    expect(quotesSomeone("Cliquez sur « Je m’inscris maintenant »", fr)).toBe(false);
    expect(quotesSomeone("Pulsa «¡Únete a la lista!»", fr)).toBe(false);
    expect(quotesSomeone("「今すぐ参加しよう！」を押す", fr)).toBe(false);
    // A mark opened and never closed is someone speaking too; an inch mark isn't.
    expect(quotesSomeone("One plant a month. “Honestly the best thing I have bought")).toBe(true);
    expect(quotesSomeone('Pots from 12" across, all hand thrown')).toBe(false);
    // One character in quotes is a label, and an apostrophe inside a word is not a quotation mark.
    for (const ok of ['Rated "A" by every customer we have', "Tap “+” to add a plant to your box", 'Press "1" to hear about the box first', "Our rock ‘n’ roll cactus range is here now", "Our students' rooms get the brightest plants"]) {
      expect(quotesSomeone(ok), ok).toBe(false);
    }
    // Straight single marks and German low marks are quotation marks too.
    expect(quotesSomeone("One rare plant a month. 'Honestly the best thing I have bought all year,' says Jane.")).toBe(true);
    expect(quotesSomeone("Die Box. ‚Ich liebe diese Box, jeden Monat neu‘")).toBe(true);
    // A huge run of punctuation inside a quote, or of marks that never close, is read quickly.
    const started = Date.now();
    quotesSomeone(`Plants monthly “a${"!".repeat(40_000)}a”`);
    quotesSomeone(` 'a`.repeat(13_000));
    quotesSomeone(` ‘a`.repeat(13_000));
    quotesSomeone("‘".repeat(40_000));
    quotesSomeone("‚".repeat(40_000));
    quotesSomeone("(‘".repeat(20_000));
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("reads an apostrophe inside quoted words as an apostrophe, not a closing mark", () => {
    for (const quote of [
      "‘I’m so happy with this soil, it changed my garden,’ says Jane.",
      "‘I’d buy this soil again tomorrow,’ says Jane.",
      "'We've never had tomatoes like it,' says Jane.",
      "'It's the best soil I've ever used,' says Jane.",
      "‘It’s the best soil I’ve ever used,’ says Jane.",
      "‚Das gibt’s nur hier‘, sagt Anna.",
      "Jane says 'this soil is the best I have ever used",
      "‘Our growers’ tips saved every tomato plant I had,’ says Jane.",
      "'My kids' favourite part is the care card every month,' says Jane.",
      "‘My kids’ Saturday job is watering the herbs every week,’ says Jane.",
      "'My kids' 10 seed packets all came up within a week,' says Jane.",
      "‘I love these plants’ Jane said.",
      "‘My kids’ favourite job is watering the plants’ Jane said.",
      "‘My kids’ favourite job is watering the plants’ says Jane.",
      "‘My kids’ favourite part is the seeds’ laughs Jane.",
      "‘10 out of 10 for these seeds’ says one happy customer.",
      "‘My kids’ favourite part is the seeds’ says one happy customer.",
    ]) {
      expect(quotesSomeone(quote, "soil"), quote).toBe(true);
    }
  });

  it("checks a quote in single marks that starts with a number or a shortening, or follows Japanese", () => {
    for (const quote of [
      "'10/10, the best seed box I have ever bought,' says Jane.",
      "‘10/10, the best seed box I have ever bought,’ says Jane.",
      "‘24 hours after sowing, every seed had come up,’ says Jane.",
      "‘Round here we only use this soil now,’ says Jane.",
      "‘Round here we only use this soil now’, says Jane.",
      "'Til I found this soil, nothing grew on my balcony,' says Jane.",
      "‘10 out of 10 for this seed box’ says Jane.",
      "'Round here this soil is all we use now' says Jane.",
      "‘Til I found this box nothing grew on my balcony’ says Jane.",
      "‘10 out of 10 for these seeds’ says Jane.",
      "'Round here we only grow Plantbox seeds' says Jane.",
      "お客様は‘毎月届くのが本当に楽しみです’と話します。",
    ]) {
      expect(quotesSomeone(quote, "Get 10% off your first box. Each box holds 10 seed packets."), quote).toBe(true);
    }
  });

  it("never takes a shortening and a plural possessive for a quote", () => {
    for (const ok of [
      "Stock up 'til Friday on our growers' favourite seed mixes.",
      "Grab 'em while they last: our customers' top three picks.",
      "Back for Spring '26: our members' favourite seed box.",
      "Back for Spring ‘26: our members’ favourite seed box.",
      "Back to the '90s with our members' favourite seed box.",
      "Take your balcony to a whole 'nother level with fresh herbs every month.",
      "Hol dir 'ne Box voller Kräuter für deinen Balkon.",
      "Gardening in the 'burbs is easier than you think with our monthly box.",
      "Good 'ol tomatoes, grown the way your grandparents did it.",
      "Our rock 'n' roll cactus range ships in March.",
      "Order now 'cuz the spring boxes sell out every single year.",
      "Spring '26 is here. Try 'Basics' this week.",
      "Spring '26 seed box, with our growers' notes in every packet.",
      "Grab 'em while they last, with our growers' notes inside.",
    ]) {
      expect(quotesSomeone(ok), ok).toBe(false);
    }
  });

  it("keeps a quoted name ending in s before the next word", () => {
    for (const ok of [
      "Our 'Basics' box is back this spring.",
      "Our ‘Basics’ box is back this spring.",
      "Ask for the ‘Greens’ bundle at checkout.",
      "La caja 'Clásicos' vuelve en primavera.",
      "Notre box ‘Essentiels’ revient au printemps.",
      "Unsere 'Basics' sind im Frühling zurück.",
      "Try 'Basics' box or 'Greens' bundle this spring.",
      "Our 'Basics' box is back by our members' request.",
      "Our 'Basics' box comes with our growers' notes.",
      "The ‘Herbs’ bundle is perfect for our members’ shared plots.",
      "Our 'Basics' box comes with the kids' jokes.",
      "The ‘Herbs’ bundle is our customers’ favourite.",
      "毎月届く‘季節の苗’をお楽しみください。",
      "毎月届く'季節の苗'をお楽しみください。",
    ]) {
      expect(quotesSomeone(ok), ok).toBe(false);
    }
  });

  it("closes a Japanese quote in single marks before its particle", () => {
    const sources = "お客様から「毎月届くのが楽しみ」という声をいただいています。";
    expect(quotesSomeone("‘毎月届くのが楽しみ’という声をいただいています。", sources)).toBe(false);
    expect(quotesSomeone("‘毎月届くのが本当に嬉しい’という声をいただいています。", sources)).toBe(true);
  });

  it("reads a long quote to its end", () => {
    const passage = "Every box we send is packed by hand. ".repeat(17).trim();
    expect(passage.length).toBeGreaterThan(560);
    expect(quotesSomeone(`“${passage} My kids love it and I tell every friend to buy one.”`, passage)).toBe(true);
    expect(quotesSomeone(`“${passage}”`, passage)).toBe(false);
  });

  it("reads numbers as written, without thousands commas", () => {
    expect(numbersIn("Over 1,200 plants, 14 days, 20% off")).toEqual(["1200", "14", "20%"]);
    // Digits in any script count as numbers too, read as their value, with their own marks.
    expect(numbersIn("٥٠٠٠ and ５０００ and ٣٠")).toEqual(["5000", "5000", "30"]);
    expect(numbersIn("خصم ٢٠٪ و ١٢٬٣٤٥ و ٣٫٥ and 20％")).toEqual(["20%", "12345", "3.5", "20%"]);
    // French, German and full width styles read as the same value.
    expect(numbersIn("20 % und 20\u202F% und 1.000 und 1 000 und 3,5 und １，０００人 und ３．５kg")).toEqual(["20%", "20%", "1000", "1000", "3.5", "1000", "3.5"]);
    // Arabic ٫ and full width ． are always the decimal point.
    expect(numbersIn("٣٫٥٠٠ und ３．５００")).toEqual(["3.500", "3.500"]);
  });

  it("reads a space between numbers both ways, so two numbers stay two", () => {
    const known = knownNumbers("Packs of 6 330ml cans. 4 500g bags. In 2024 120 people joined.");
    expect(unsourcedNumbers("6 cans of 330ml, 4 bags of 500g, 120 people in 2024", known)).toEqual([]);
    expect(unsourcedNumbers("packs of 6 330ml", known)).toEqual([]);
    // On the page a space before three digits groups thousands unless it can't (2024 120).
    expect(unsourcedNumbers("Top 10 100% natural", knownNumbers("Top 10, and 100% natural"))).toEqual(["10100%"]);
    expect(unsourcedNumbers("7 330ml cans", known)).toEqual(["7330"]);
  });

  it("reads a space grouping thousands as one number only", () => {
    const known = knownNumbers("Plus de 5 000 clients nous font confiance. Livraison en 3 jours. Sachet de 250 g pour 12 mois.");
    expect(known.has("000")).toBe(false);
    expect(unsourcedNumbers("Plus de 5 000 clients", known)).toEqual([]);
    expect(unsourcedNumbers("Plus de 3 000 clients nous font confiance.", known)).toEqual(["3000"]);
    expect(unsourcedNumbers("Plus de 5 000 000 clients nous font confiance.", known)).toEqual(["5000000"]);
    expect(unsourcedNumbers("Déjà 12 250 jardiniers inscrits.", known)).toEqual(["12250"]);
    expect(unsourcedNumbers("Déjà 250 jardiniers inscrits.", knownNumbers("Déjà 12 250 jardiniers inscrits."))).toEqual(["250"]);
    expect(unsourcedNumbers("3 000g de terreau", knownNumbers("Sac de 5 000g, en 3 jours."))).toEqual(["3000"]);
  });

  it("reads a number the page writes with a space as one, unless it can't be", () => {
    expect(unsourcedNumbers("Déjà 12 250g de graines vendues", knownNumbers("Sachet de 250 g pour 12 mois."))).toEqual(["12250"]);
    expect(unsourcedNumbers("12 500k abonnés", knownNumbers("500 graines, 12 mois"))).toEqual(["12500"]);
    expect(unsourcedNumbers("6 cans of 330 ml, and 4 bags of 500 g.", knownNumbers("Packs of 6 330 ml cans. 4 500 g bags."))).toEqual([]);
    expect(unsourcedNumbers("In 2024 120 people joined", knownNumbers("120 people joined in 2024"))).toEqual([]);
    expect(unsourcedNumbers("A pack of 6 330ml cans, chilled.", knownNumbers("Six-pack: 6 x 330ml cans."))).toEqual([]);
    expect(unsourcedNumbers("Bags of 4 500g each.", knownNumbers("4 bags, 500g each."))).toEqual([]);
  });

  it("finds a quote word for word, spacing aside, and not with one word changed", () => {
    expect(foundWordForWord("The care notes meant my calathea   finally stopped dying.", sources)).toBe(true);
    expect(foundWordForWord("The care notes meant my calathea never stopped dying.", sources)).toBe(false);
  });
});

describe("applyFloor", () => {
  it("keeps clean words, puts the quote in from knowledge and the contact from settings", async () => {
    const rewrite = vi.fn<Rewrite>();
    const r = await applyFloor(input(model()), rewrite);
    expect(rewrite).not.toHaveBeenCalled();
    expect(blockOf(r.draft, "hero")).toMatchObject({ heading: "One rare plant a month", button: "Join the list" });
    // The words and who said them, never the file they came from.
    expect(findBlock(r.draft, "proof")!.quotes).toEqual([{ quote: "The care notes meant my calathea finally stopped dying.", name: "Sam, Leeds", from: "" }]);
    expect(findBlock(r.draft, "faq")!.items).toEqual([{ question: "What if a plant arrives damaged?", answer: "We replace it free within 14 days." }]);
    expect(blockOf(r.draft, "footer")).toMatchObject({ line: "Fernhill Plants", contact: "hello@fernhill.example.com" });
    expect(r.draft.look).toBe("paper");
    expect(r.draft.blocks.map((b) => b.id)).toEqual(["hero", "waitlist", "count", "proof", "faq", "footer"]);
  });

  it("drops a quote id it didn't offer and one whose words aren't in the passages", async () => {
    const forged = [...quotes, { id: "Q9", quote: "Best plant shop in the world, truly.", name: "Anon", source: "Reviews", passageId: "K1" }];
    const r = await applyFloor({ ...input(model({ proof: ["Q9", "Q7", "Q1"] })), quotes: forged }, null);
    expect(findBlock(r.draft, "proof")!.quotes.map((q) => q.quote)).toEqual(["The care notes meant my calathea finally stopped dying."]);
    expect(r.droppedQuotes).toEqual(["Q9", "Q7"]);
  });

  it("leaves the kinds a person took off to Make a page's words, spending and saying nothing on them", async () => {
    const forged = [...quotes, { id: "Q9", quote: "Best plant shop in the world, truly.", name: "Anon", source: "Reviews", passageId: "K1" }];
    const rewrite = vi.fn<Rewrite>(async () => null);
    const page = model({ proof: ["Q9", "Q7"], count: { line: "{count} of 5000 plant lovers have joined" } });
    const kinds = new Set(["hero", "waitlist", "faq", "footer", "problem"] as const);
    const r = await applyFloor({ ...input(page), quotes: forged, kinds }, rewrite);
    expect(r.droppedQuotes).toEqual([]);
    expect(r.fellBack).not.toContain("count.line");
    expect(rewrite).not.toHaveBeenCalled();
    expect(findBlock(r.draft, "count")!.line).toBe(findBlock(fallback, "count")!.line);
    expect(findBlock(r.draft, "proof")!.quotes).toEqual([]);
    // With every kind on, the same page reports both, as before.
    const all = await applyFloor({ ...input(page), quotes: forged }, vi.fn<Rewrite>(async () => null));
    expect(all.droppedQuotes).toEqual(["Q9", "Q7"]);
    expect(all.fellBack).toContain("count.line");
  });

  it("sees a made up quote cut off at the field's limit", async () => {
    const lede = "One rare plant a month, with care notes. “Honestly the best thing I have bought all year, my flat finally feels alive and every plant has thrived”";
    const r = await applyFloor(input(model({ hero: { ...model().hero, lede } })), vi.fn<Rewrite>());
    expect(blockOf(r.draft, "hero").lede).toBe(blockOf(fallback, "hero").lede);
    expect(r.fellBack).toContain("hero.lede");
  });

  it("keeps the join words in quotation marks, as the sources have them", async () => {
    const r = await applyFloor(input(model({ hero: { ...model().hero, lede: 'Press "Join the list" to hear first.' } })), vi.fn<Rewrite>());
    expect(blockOf(r.draft, "hero").lede).toBe('Press "Join the list" to hear first.');
  });

  it("falls back for a field that quotes someone, and for a number in another script the sources don't have", async () => {
    const rewrite = vi.fn<Rewrite>(async () => null);
    const r = await applyFloor(input(model({ hero: { ...model().hero, lede: 'Priya says "it changed how I grow plants at home".' }, waitlist: { ...model().waitlist, line: "Join ٥٠٠٠ plant parents." } })), rewrite);
    expect(blockOf(r.draft, "hero").lede).toBe(blockOf(fallback, "hero").lede);
    expect(blockOf(r.draft, "waitlist").line).toBe(blockOf(fallback, "waitlist").line);
    expect(r.fellBack.sort()).toEqual(["hero.lede", "waitlist.line"]);
    // Only the number is asked again: a quote is never written again.
    expect(rewrite.mock.calls[0]![0].map((a) => a.key)).toEqual(["waitlist.line"]);
  });

  it("keeps a number the sources have, written in another script", async () => {
    const r = await applyFloor(input(model({ faq: [{ q: 2, answer: "نستبدلها مجانا خلال ١٤ يوما." }] })), vi.fn<Rewrite>());
    expect(findBlock(r.draft, "faq")!.items[0]!.answer).toBe("نستبدلها مجانا خلال ١٤ يوما.");
  });

  it("writes a field with an unsourced number again once, and keeps the new words", async () => {
    const rewrite = vi.fn<Rewrite>(async () => ({ "hero.lede": "Each plant comes with care notes from our team." }));
    const r = await applyFloor(input(model({ hero: { ...model().hero, lede: "Join 5,000 happy plant parents." } })), rewrite);
    expect(rewrite).toHaveBeenCalledWith([{ key: "hero.lede", text: "Join 5,000 happy plant parents.", max: 240, problem: "number" }]);
    expect(blockOf(r.draft, "hero").lede).toBe("Each plant comes with care notes from our team.");
    expect(r.rewritten).toEqual(["hero.lede"]);
  });

  it("keeps a number the sources have", async () => {
    const r = await applyFloor(input(model({ waitlist: { heading: "Over 1,200 plants sent", line: "Join for the next box." } })), null);
    expect(blockOf(r.draft, "waitlist").heading).toBe("Over 1,200 plants sent");
  });

  it("falls back to Make a page's words when the rewrite fails too, and drops an FAQ answer", async () => {
    const rewrite = vi.fn<Rewrite>(async () => ({ "hero.heading": "Our 99% loved plant box", "faq.1": "Seamless delivery every time." }));
    const page = model({ hero: { ...model().hero, heading: "The 3 rarest plants" }, faq: [{ q: 1, answer: "We deliver in 2 days." }, { q: 2, answer: "Replaced free within 14 days." }] });
    const r = await applyFloor(input(page), rewrite);
    expect(blockOf(r.draft, "hero").heading).toBe("Rare plant box");
    expect(findBlock(r.draft, "faq")!.items).toEqual([{ question: "What if a plant arrives damaged?", answer: "Replaced free within 14 days." }]);
    expect(r.fellBack.sort()).toEqual(["faq.1", "hero.heading"]);
  });

  it("writes an AI tell again once, in the same call as the numbers", async () => {
    const rewrite = vi.fn<Rewrite>(async () => null);
    const page = model({ waitlist: { heading: "Elevate your windowsill", line: "Join for 12 boxes." } });
    const r = await applyFloor(input(page), rewrite);
    expect(rewrite).toHaveBeenCalledTimes(1);
    expect(rewrite.mock.calls[0]![0].map((a) => [a.key, a.problem])).toEqual([["waitlist.heading", "ai_tell"], ["waitlist.line", "number"]]);
    expect(blockOf(r.draft, "waitlist")).toMatchObject({ heading: blockOf(fallback, "waitlist").heading, line: blockOf(fallback, "waitlist").line });
  });

  it("takes dashes and links out of every field, and keeps {count} in the count line", async () => {
    const page = model({ hero: { ...model().hero, lede: "Rare plants — sent with care. See https://evil.example.com" }, count: { line: "Lots of people joined" } });
    const r = await applyFloor(input(page), null);
    expect(blockOf(r.draft, "hero").lede).toBe("Rare plants, sent with care. See");
    expect(findBlock(r.draft, "count")!.line).toBe(findBlock(fallback, "count")!.line);
  });

  it("never leaves the heading or the button empty, and keeps the page's own block ids", async () => {
    const ids = ["h1", "w1", "c1", "p1", "f1", "ft1"];
    const r = await applyFloor({ ...input(model({ hero: { eyebrow: "", heading: "", lede: "", button: "" } })), ids }, null);
    expect(blockOf(r.draft, "hero")).toMatchObject({ heading: "Rare plant box", button: "Join the list" });
    expect(r.draft.blocks.map((b) => b.id)).toEqual(ids);
  });

  it("ignores questions it wasn't offered and repeats", async () => {
    const r = await applyFloor(input(model({ faq: [{ q: 0, answer: "x" }, { q: 3, answer: "y" }, { q: 1, answer: "In a box." }, { q: 1, answer: "Again." }] })), null);
    expect(findBlock(r.draft, "faq")!.items).toEqual([{ question: "How do you deliver plants safely?", answer: "In a box." }]);
  });
});

describe("fillDraft", () => {
  // Vizzy's six, as written for a new page (a Hero with no picture: Vizzy never chooses one), and a page the person arranged.
  const written = () => {
    const d = fullPage("bold");
    const six = d.blocks.filter((b) => ["hero", "waitlist", "count", "proof", "faq", "footer"].includes(b.kind));
    return PageDraftSchema.parse({ look: "showcase", blocks: six.map((b) => ({ ...b, id: `w-${b.kind}`, ...(b.kind === "hero" ? { picture: undefined } : {}) })) });
  };
  const kinds = (d: { blocks: Array<{ kind: string }> }) => d.blocks.map((b) => b.kind);

  it("gives a new page the six as written", () => {
    const w = written();
    expect(fillDraft(w, null)).toBe(w);
    expect(fillDraft(w, undefined)).toBe(w);
  });

  it("writes the six into the person's page, keeping its order, its ids and every block Vizzy doesn't write", () => {
    const person = moveBlock(fullPage("paper"), "faq", 2);
    const out = fillDraft(written(), person);
    expect(kinds(out)).toEqual(kinds(person));
    expect(out.blocks.map((b) => b.id)).toEqual(person.blocks.map((b) => b.id));
    expect(out.look).toBe("showcase");
    for (const b of out.blocks) {
      const mine = written().blocks.find((w) => w.kind === b.kind);
      const theirs = person.blocks.find((p) => p.kind === b.kind)!;
      if (!mine) expect(b).toEqual(theirs);
      else if (theirs.kind === "hero") expect(b).toEqual({ ...mine, id: b.id, picture: theirs.picture });
      else expect(b).toEqual({ ...mine, id: b.id });
    }
  });

  it("keeps the person's Hero picture, which Vizzy never writes, and adds none they didn't choose", () => {
    const person = fullPage("paper");
    const heroOf = (d: PageDraft) => d.blocks.find((b) => b.kind === "hero") as Extract<PageDraft["blocks"][number], { kind: "hero" }>;
    const w = written();
    const bare = { ...w, blocks: w.blocks.map((b) => (b.kind === "hero" ? { ...b, picture: undefined, heading: "Vizzy's heading" } : b)) };
    const out = heroOf(fillDraft(PageDraftSchema.parse(bare), person));
    expect(out.heading).toBe("Vizzy's heading");
    expect(out.picture).toEqual(heroOf(person).picture);
    // A person's Hero with no picture gets none, even if a written one had one.
    const { picture: _gone, ...plain } = heroOf(person);
    const noPicture = { ...person, blocks: person.blocks.map((b) => (b.kind === "hero" ? plain : b)) };
    expect("picture" in heroOf(fillDraft(w, PageDraftSchema.parse(noPicture)))).toBe(false);
  });

  it("keeps any of the six the person hid hidden, with Vizzy's words in it", () => {
    const paper = fullPage("paper");
    const idOf = (kind: string) => paper.blocks.find((b) => b.kind === kind)!.id;
    const person = setHidden(setHidden(paper, idOf("faq"), true), idOf("proof"), true);
    const w = written();
    expect(w.blocks.filter((b) => "hidden" in b && b.hidden)).toEqual([]);
    const out = fillDraft(w, person);
    const hidden = (d: PageDraft) => d.blocks.filter((b) => "hidden" in b && b.hidden).map((b) => b.kind);
    expect(hidden(out)).toEqual(["proof", "faq"]);
    const faq = out.blocks.find((b) => b.kind === "faq")!;
    expect(faq).toEqual({ ...w.blocks.find((b) => b.kind === "faq")!, id: idOf("faq"), hidden: true });
    // Shown again by the person, Vizzy's next write leaves it shown.
    expect(hidden(fillDraft(w, setHidden(person, idOf("faq"), false)))).toEqual(["proof"]);
  });

  it("still hides Count when the idea hides counts, though the person left it shown", () => {
    const w = written();
    const hiddenCount = PageDraftSchema.parse({ ...w, blocks: w.blocks.map((b) => (b.kind === "count" ? { ...b, hidden: true } : b)) });
    const out = fillDraft(hiddenCount, fullPage("paper"));
    expect(out.blocks.find((b) => b.kind === "count")).toMatchObject({ hidden: true });
  });

  it("leaves off any of the six the person took off", () => {
    const person = removeBlock(removeBlock(fullPage("paper"), "faq"), "proof");
    const out = fillDraft(written(), person);
    expect(kinds(out)).toEqual(kinds(person));
    expect(kinds(out)).not.toContain("faq");
    expect(kinds(out)).not.toContain("proof");
  });

  it("on today's page of the six in order, is the written draft with the page's ids, as before", () => {
    const first = firstDraft({ waitlistName: "Rare plant box", hideCounts: false, configurationStyleJson: {} }, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
    const w = written();
    expect(fillDraft(w, first)).toEqual({ look: w.look, blocks: w.blocks.map((b, i) => ({ ...b, id: first.blocks[i]!.id })) });
    // A block the person added stays where they put it.
    const added = addBlock(first, { id: "problem", kind: "problem", hidden: false, heading: "Plants die of guesswork", body: "" }, first.blocks[0]!.id);
    expect(kinds(fillDraft(w, added))).toEqual(["hero", "problem", "waitlist", "count", "proof", "faq", "footer"]);
  });
});

describe("an idea's own lines (IDEA_OFFER_ENABLED)", () => {
  const offer: PageOffer = {
    what: "Organic milkshakes in glass bottles",
    price: "£42 a crate",
    proven: [{ word: "Red Tractor", proof: "Farm number 4471, checked in 2026" }],
    unproven: ["organic"],
    audience: { from: "idea_line", words: ["Cafés with 20 seats or more"] },
    tone: "",
    toneNotes: "",
  };
  const milk: PageSources = { ...sources, idea: { ...sources.idea, name: "Organic milkshakes", hypothesis: "" }, offer };
  const milkFallback = firstDraft({ ...campaign, waitlistName: "Organic milkshakes" }, tenant, "en");
  const run = (over: Partial<ModelPage>, rewrite: Rewrite | null = null) =>
    applyFloor({ ...input(model({ faq: [], proof: [], ...over })), sources: milk, fallback: milkFallback }, rewrite);
  const hero = (over: Partial<ModelPage["hero"]>) => ({ hero: { eyebrow: "", heading: "Milkshakes for cafés", lede: "Milkshakes in glass bottles.", button: "Join the list", ...over } });

  it("keeps the price on the page, and takes off any other", async () => {
    const r = await run(hero({ lede: "Milkshakes in glass bottles, £42 a crate, for cafés with 20 seats." }));
    expect(blockOf(r.draft, "hero").lede).toBe("Milkshakes in glass bottles, £42 a crate, for cafés with 20 seats.");
    expect(r.fellBack).toEqual([]);
    expect(blockOf((await run(hero({ lede: "Now £38 a crate." }))).draft, "hero").lede).toBe("");
    // The same line with the switch off: nothing says £42, so the number can't be known.
    const off = await applyFloor({ ...input(model(hero({ lede: "£42 a crate." }))), sources: { ...milk, offer: null } }, null);
    expect(off.fellBack).toContain("hero.lede");
  });

  it("takes a claim nothing proves off the page: written again once, then the starting words", async () => {
    const rewrite = vi.fn<Rewrite>(async () => ({ "hero.lede": "Milkshakes in glass bottles.", "waitlist.line": "Our organically farmed milk, first." }));
    const r = await run({ ...hero({ lede: "Organic milkshakes in glass bottles." }), waitlist: { heading: "Be first", line: "Taste organic milk first." } }, rewrite);
    expect(rewrite).toHaveBeenCalledTimes(1);
    expect(rewrite.mock.calls[0]![0].map((a) => [a.key, a.problem])).toEqual([["hero.lede", "claim"], ["waitlist.line", "claim"]]);
    expect(r.rewritten).toEqual(["hero.lede"]);
    expect(r.fellBack).toEqual(["waitlist.line"]);
    expect(blockOf(r.draft, "hero").lede).toBe("Milkshakes in glass bottles.");
    expect(blockOf(r.draft, "waitlist").line).toBe(blockOf(milkFallback, "waitlist").line);
    expect(JSON.stringify(r.draft.blocks)).not.toMatch(/organic/i);
  });

  it("keeps two numbers apart where a claim stood between them", async () => {
    const oats = { ...milk, offer: { ...offer, what: "Oats in 12 organic 250 gram tins" } };
    const lede = async (text: string) => blockOf((await applyFloor({ ...input(model({ faq: [], proof: [], ...hero({ lede: text }) })), sources: oats, fallback: milkFallback }, null)).draft, "hero").lede;
    expect(await lede("12 tins of oats, 250 gram each.")).toBe("12 tins of oats, 250 gram each.");
    expect(await lede("Oats, in 12,250 gram tins.")).toBe("");
  });

  it("doesn't know a number from a claim nothing proves", async () => {
    const soap = { ...milk, offer: { ...offer, what: "100% natural soap in boxes of 6", unproven: ["100% natural"] } };
    const lede = async (text: string, from: PageSources) => blockOf((await applyFloor({ ...input(model({ faq: [], proof: [], ...hero({ lede: text }) })), sources: from, fallback: milkFallback }, null)).draft, "hero").lede;
    expect(await lede("Soap from 100% plants.", soap)).toBe("");
    expect(await lede("Soap in boxes of 6.", soap)).toBe("Soap in boxes of 6.");
    expect(await lede("Soap from 100% plants.", { ...soap, offer: { ...soap.offer, unproven: [] } })).toBe("Soap from 100% plants.");
  });

  it("lets the idea's name stand as a title, and only there", async () => {
    const r = await run({ ...hero({ heading: "Organic milkshakes, by the crate" }), waitlist: { heading: "Join Organic milkshakes", line: "We'll write first." } });
    expect(blockOf(r.draft, "hero").heading).toBe("Organic milkshakes, by the crate");
    expect(r.fellBack).toEqual(["waitlist.heading"]);
    expect((await run(hero({ heading: "Really organic milkshakes" }))).fellBack).toEqual(["hero.heading"]);
  });

  it("lets a claim with proof stand, with the numbers in its proof", async () => {
    const r = await run(hero({ lede: "Red Tractor milk, farm number 4471." }));
    expect(blockOf(r.draft, "hero").lede).toBe("Red Tractor milk, farm number 4471.");
  });
});
