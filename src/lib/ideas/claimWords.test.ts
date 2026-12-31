import { describe, expect, it } from "vitest";
import { claimsSaid, withoutClaims } from "./claimWords";

// A word nothing proves yet, found where our AI wrote it.

describe("finding a word that needs proof", () => {
  it.each([
    ["organic", "Milkshakes from Organic milk"],
    ["organic", "Organically grown oats"],
    ["Organic", "ORGANIC!"],
    ["sustainable", "Sewn sustainably, from old sails"],
    ["sustainable", "Our sustainability promise"],
    ["compostable", "It composts: a compostability test says so"],
    ["carbon neutral", "Carbon-neutral delivery"],
    ["gluten-free", "Every biscuit is gluten free"],
    ["100% natural", "It is 100% natural."],
    ["free range", "From free‑range hens"],
    ["CE", "It has the CE mark"],
    ["Bio", "Frische Biomilch aus der Region"],
    ["有機", "この牛乳は有機です"],
    ["café-grade", "Cafe\u0301 grade beans"],
    // The longer form is what they typed, and the plain word is what our AI writes.
    ["Organically", "Organic milk"],
    ["Naturally", "It's all natural"],
    ["sustainably", "Sustainable shirts"],
    ["sustainability", "sewn sustainably"],
    // One word or two.
    ["Fairtrade", "Fair trade coffee"],
    ["Fairtrade", "fair-trade coffee"],
    ["fair trade", "Fairtrade coffee"],
    ["handmade", "Hand-made bowls"],
    ["eco-friendly", "Ecofriendly paint"],
    ["recycled", "re-cycled sails"],
    // Accents, marks and capitals.
    ["orgánico", "ORGANICO"],
    ["orgánico", "Leche orgánica"],
    ["organic", "İt is ORGANİC"],
    ["world's best", "The world’s best oats"],
    ["organic", "or\u00adganic oats"],
    ["natürlich", "Natürliche Seife"],
    ["nachhaltig", "Nachhaltige Mode"],
    ["durable", "Une mode durablement belle"],
    ["sostenible", "Moda con sostenibilidad"],
    // Scripts with no spaces, or with endings and beginnings joined on.
    ["유기농", "유기농으로 만든 우유"],
    ["천연", "천연의 맛"],
    ["عضوي", "الحليب العضوي"],
    ["オーガニック", "オーガニックコットン"],
    ["organic", "organicクッキー"],
    ["CE", "CE認証"],
    ["100% natural", "It's 100 % natural"],
    ["vegan", "Vegane Kekse"],
    ["eco", "Eco-packaging"],
    ["fair", "Fairer pay"],
    // Every ending the word has in its own language, on each word of a phrase.
    ["healthy", "A healthier snack"],
    ["healthy", "The healthiest snack"],
    ["pure", "Purity in a bottle"],
    ["fair trade", "Fairly traded beans"],
    ["fair trade", "Fair-traded beans"],
    ["FDA approved", "It has FDA approval"],
    ["No.1", "Leeds' No. 1 bakery"],
    ["No. 1", "Leeds' No.1 bakery"],
    ["100% natural", "It's 100 percent natural"],
    ["fait main", "Des bols faits main"],
    ["fait main", "Une tasse faite main"],
    ["fabriqué en France", "Fabriquée en France"],
    ["artisanal", "Des pains artisanaux"],
    ["local", "Des produits locaux"],
    ["hecho a mano", "Cuencos hechos a mano"],
    ["hecho a mano", "Tazas hechas a mano"],
    ["fatto a mano", "Biscotti fatti a mano"],
    ["feito à mão", "Copos feitos à mão"],
    ["vegano", "Biscotti vegani"],
    ["naturale", "Ingredienti naturali"],
    ["artigianale", "Biscotti artigianali"],
    ["natural", "Ingredientes naturais"],
    ["sustentável", "Copos sustentáveis"],
    ["duurzaam", "Duurzame mode"],
    ["naturalny", "Naturalne mydło"],
    ["ekologiczny", "Ekologiczne mleko"],
    ["wegański", "Wegańska czekolada"],
    ["βιολογικό", "Βιολογικά προϊόντα"],
    ["βιολογικός", "ΒΙΟΛΟΓΙΚΟΣ ΚΑΦΕΣ"],
    // The short word makes the same claim.
    ["biologique", "Lait bio"],
    ["biologisch", "Bio-Milch"],
    ["ecológico", "Leche eco"],
    ["eco-friendly", "Eco packaging"],
    ["first", "The first dog café in Leeds"],
    // The ending is what they typed, and our AI writes the word with another, or with none.
    ["Vegane", "Unsere Kekse sind vegan"],
    ["natürlichen", "Natürliche Seife"],
    ["veganen", "Vegane Kekse"],
    ["nachhaltiger", "Nachhaltige Mode"],
    ["Verse", "Elke dag vers bereid"],
    ["duurzame", "Duurzaam gemaakt"],
    ["orgánicos", "Leche orgánica"],
    ["veganos", "Un pastel vegano"],
    ["naturales", "Jabón natural"],
    ["naturels", "Savon naturel"],
    ["naturelles", "Un savon naturel"],
    ["locaux", "Un produit local"],
    ["fabriquées en France", "Fabriqué en France"],
    ["naturali", "Sapone naturale"],
    ["sani", "Uno spuntino sano"],
    ["fatti a mano", "Fatto a mano"],
    ["naturais", "Sabonete natural"],
    ["sustentáveis", "Moda sustentável"],
    ["zdrowe", "Zdrowy chleb"],
    ["wegańskie", "Wegańska czekolada"],
    ["Натуральный", "Натуральное мыло"],
    ["органический", "Органическое молоко"],
    ["органічний", "Органічне молоко"],
    ["экологичный", "Экологично упаковано"],
    // An accent left out, in a word long enough to be known without it.
    ["sạch", "Rau sạch"],
    ["sûr", "Une veste sûre"],
    ["有机", "有机牛奶"],
    ["certyfikowany", "Certyfikowana bawełna"],
    ["tradycyjny", "Tradycyjne pierogi"],
    ["świeży", "Świeże pieczywo"],
    ["czysty", "Czysta woda"],
    ["zdrowy", "W zdrowym stylu"],
    ["эко", "Экологичная упаковка"],
    ["био", "Биопродукты с фермы"],
    // What was done to it.
    ["certified", "With organic certification"],
    ["recycled", "Recyclable cups"],
    ["certified", "Ask to see our certificate"],
    ["guaranteed", "Every box comes with our guarantee"],
  ])("finds %s in: %s", (word, text) => {
    expect(claimsSaid(text, [word])).toEqual([word]);
  });

  it.each([
    ["organic", "An inorganic compound"],
    ["organic", "Milkshakes in glass bottles"],
    ["CE", "Nice cheese, once a week"],
    ["vegan", "Las Vegas"],
    ["free range", "A free tasting on the range"],
    ["?", "Is it for you?"],
    ["", "Anything at all"],
    ["eco", "The local economy"],
    ["eco", "An ecosystem of apps"],
    ["bio", "A short biography"],
    ["free", "Straight from the freezer, for freelancers"],
    ["fair", "At the fairground"],
    ["stable", "A stabbing pain"],
    ["proven", "The provenance of the milk"],
    ["pure", "Tomato purée"],
    ["vegan", "Fruit, veg and herbs"],
    ["artisan", "Art is an adventure"],
    ["100% natural", "1100% natural"],
    ["eco", "Mailers for ecommerce brands"],
    ["éco", "Des trousses pour l'école, et pour les écoliers"],
    ["éco", "Écoutez, fabriqué en Écosse"],
    ["bio", "Biotin, and a biopic"],
    ["fastest", "Fast estimates"],
    ["regional", "The region also has cows"],
    ["seasonal", "The season also ends"],
    ["Fairtrade", "Fair traditions"],
    ["CE", "Ce soir, je veux ce modèle"],
    ["US", "Join us"],
    ["first", "Be first in line. Be the first to know when we open."],
    ["best", "The best before date"],
    ["constructor", "A box of biscuits"],
    ["biodegradable", "Bio milk"],
    ["biotech", "Bio milk"],
    ["paleo", "A pale ale"],
    ["registered", "Register your interest"],
    ["imported", "The most important meal"],
    ["trained", "Training starts in May"],
    ["insured", "Insurance for your dog"],
    ["supported", "Support your local farm"],
    ["эко", "Экономия времени"],
    ["tasty", "A taste of home"],
    ["bio", "Ci, którzy biorą udział. Biorę to"],
    ["bio", "De bioscoop om de hoek"],
    // Words that differ by an accent alone.
    ["sạch", "Một cuốn sách hay"],
    ["tươi", "Trẻ em 3 tuổi"],
    ["sûr", "Inscrivez-vous sur la liste"],
    // "Have the chance to", in Chinese.
    ["有机", "加入名单，有机会率先体验"],
    ["有機", "有機會率先體驗"],
  ])("doesn't find %s in: %s", (word, text) => {
    expect(claimsSaid(text, [word]).filter((w) => w !== "?")).toEqual([]);
  });

  it("names each word said, in the order they are kept", () => {
    expect(claimsSaid("Organic, vegan and hand made", ["vegan", "recycled", "organic"])).toEqual(["vegan", "organic"]);
  });

  it("lets a name stand as it is written, and nothing beyond it", () => {
    const names = { names: ["Organic Fields"] };
    expect(claimsSaid("Join Organic Fields today", ["organic"], names)).toEqual([]);
    expect(claimsSaid("Organic Fields sells organic milk", ["organic"], names)).toEqual(["organic"]);
    // Not the same words in a sentence, nor a longer word that starts the same.
    expect(claimsSaid("Milk from organic fields", ["organic"], names)).toEqual(["organic"]);
    expect(claimsSaid("Organic Fieldstone", ["organic"], names)).toEqual(["organic"]);
    // A name that is only the word would let every claim through.
    expect(claimsSaid("Organic milk", ["organic"], { names: ["Organic", " "] })).toEqual(["organic"]);
    // The brand's own name inside its idea's: the longer one is taken as a whole.
    expect(claimsSaid("Try Organic Fields Vegan Box", ["organic", "vegan"], { names: ["Organic Fields", "Organic Fields Vegan Box"] })).toEqual([]);
    expect(claimsSaid("ORGANIC FIELDS", ["organic"], names)).toEqual([]);
    expect(claimsSaid("Nina’s Organic Dairy, est. 2026", ["organic"], { names: ["Nina's Organic Dairy"] })).toEqual([]);
    expect(claimsSaid("Organic Fieldsの牛乳", ["organic"], names)).toEqual([]);
    expect(claimsSaid("유기농마을은 열려 있어요", ["유기농"], { names: ["유기농마을"] })).toEqual([]);
    expect(claimsSaid("유기농마을의 유기농 우유", ["유기농"], { names: ["유기농마을"] })).toEqual(["유기농"]);
  });

  it("lets a longer phrase with proof stand, and the word on its own never", () => {
    const proven = { proven: ["organic cotton"] };
    expect(claimsSaid("Shirts in organic cotton", ["organic"], proven)).toEqual([]);
    expect(claimsSaid("Organic-cotton shirts, organic dyes", ["organic"], proven)).toEqual(["organic"]);
    // A word that EU law reads in any word it starts: the proof is for the one phrase all the same.
    expect(claimsSaid("Hemden aus Bio-Baumwolle, mit Bio-Farben", ["bio"], { proven: ["Bio-Baumwolle"] })).toEqual(["bio"]);
    expect(claimsSaid("Hemden aus Bio-Baumwolle", ["bio"], { proven: ["Bio-Baumwolle"] })).toEqual([]);
    expect(claimsSaid("Eco paint in eco packaging", ["eco"], { proven: ["eco packaging"] })).toEqual(["eco"]);
    expect(claimsSaid("Eco-friendly paint", ["eco-friendly"], { proven: ["eco"] })).toEqual(["eco-friendly"]);
    // The same word, written another way, has the same proof.
    expect(claimsSaid("Handmade bowls", ["hand-made"], { proven: ["Handmade"] })).toEqual([]);
    expect(claimsSaid("Fairtrade coffee", ["Fairtrade"], { proven: ["fair trade"] })).toEqual([]);
    // The other way round: proof for the word says nothing of the longer claim.
    expect(claimsSaid("Certified organic oats", ["certified organic"], { proven: ["organic"] })).toEqual(["certified organic"]);
    expect(withoutClaims("Organic cotton shirts, organic dyes", ["organic"], proven)).toBe("Organic cotton shirts, dyes");
  });

  it("reads a word full of marks as a word, never as a pattern", () => {
    expect(claimsSaid("It is A+ (rated)", ["A+ (rated)"])).toEqual(["A+ (rated)"]);
    expect(claimsSaid("anything", [".*"])).toEqual([]);
  });
});

describe("taking the words out of a line our AI reads", () => {
  it.each([
    ["Organic milkshakes in glass bottles", ["organic"], "milkshakes in glass bottles"],
    ["Organically grown oats, sustainably packed", ["organic", "sustainable"], "grown oats, packed"],
    ["Biscuits that are vegan, organic, and baked daily", ["organic"], "Biscuits that are vegan, and baked daily"],
    ["£12 a box, carbon-neutral", ["carbon neutral"], "£12 a box"],
    ["有機の牛乳", ["有機"], "の牛乳"],
    ["Organic", ["organic"], ""],
    ["Café beans, FAIR TRADE, freshly ground", ["Fairtrade"], "Café beans, freshly ground"],
    ["Milk, orgánica y fresca", ["orgánico"], "Milk, y fresca"],
    ["Eco-friendly paint", ["eco-friendly"], "paint"],
    ["Made in the US for us", ["US"], "Made in the for us"],
    ["Oats in 12 organic 250 gram tins", ["organic"], "Oats in 12, 250 gram tins"],
    ["Σαπούνι βιολογικός καφές", ["βιολογικό"], "Σαπούνι καφές"],
  ])("%s, without %s", (line, words, left) => {
    expect(withoutClaims(line, words)).toBe(left);
    expect(claimsSaid(left, words)).toEqual([]);
  });

  it("never cuts a name", () => {
    expect(withoutClaims("Organic milk from Organic Fields", ["organic"], { names: ["Organic Fields"] })).toBe("milk from Organic Fields");
  });

  it("leaves a line that says none of them exactly as it was", () => {
    expect(withoutClaims("Biscuits , for dogs ", ["organic", "", "?!"])).toBe("Biscuits , for dogs ");
  });
});
