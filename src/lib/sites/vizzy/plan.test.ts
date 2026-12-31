import { describe, expect, it } from "vitest";
import type { PageLookKey } from "@/lib/looks/keys";
import type { ThemeInput } from "@/lib/raise/docs/theme";
import type { Campaign } from "@/lib/types/campaign";
import type { SitePage } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { answerableQuestions, businessKind, dealLooks, findQuotes, lookReadable, planPage, quotesToOffer } from "./plan";
import type { PageSources, Passage } from "./sources";
import { PLAN_WORDS } from "./words";

// Vizzy's page plan: worked out from the sources alone, with no model call. Quotes only word for
// word from knowledge, questions only ones the sources answer, looks only ones that read.

const passage = (id: string, text: string, title = "Tester calls, March"): Passage => ({ id, text, title });

function sources(over: Partial<PageSources> = {}): PageSources {
  return {
    campaign: { id: "box", waitlistName: "Rare plant box" } as Campaign,
    tenant: { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" } } as unknown as Tenant,
    locale: "en",
    idea: { name: "Rare plant box", product: "", hypothesis: "Plant lovers in flats will pay monthly for one rare plant, delivered with care notes.", joinWords: "Join the list", hideCounts: false },
    offer: null,
    brand: {
      name: "Fernhill Plants",
      category: "Plant shop",
      statement: "A plant shop in Leeds.",
      isNot: [],
      avoid: [],
      questions: ["How do you deliver plants safely?", "Which plants suit a dark flat?", "What is your returns policy for damaged plants?", "Do you sell gift cards?"],
    },
    voice: null,
    knowledge: [
      passage("K1", 'People said: "The care notes meant my calathea finally stopped dying." Sam, Leeds. Another said "Arrived in perfect shape, wrapped like treasure." Priya'),
      passage("K2", "We deliver plants in recycled boxes with paper wrap. Damaged plants are replaced for free within 14 days.", "Delivery"),
    ],
    contact: "hello@fernhill.example.com",
    ...over,
  };
}

const theme = { tenantId: "ten_fern", brandName: "Fernhill Plants" } as ThemeInput;
const allRead = () => true;

describe("findQuotes", () => {
  it("finds quotes word for word with the name after them and the page they came from", () => {
    const q = findQuotes(sources().knowledge);
    expect(q).toEqual([
      { id: "Q1", quote: "The care notes meant my calathea finally stopped dying.", name: "Sam, Leeds", source: "Tester calls, March", passageId: "K1" },
      { id: "Q2", quote: "Arrived in perfect shape, wrapped like treasure.", name: "Priya", source: "Tester calls, March", passageId: "K1" },
    ]);
  });

  it("offers no quote without a name, or with an address, an email or a phone number in it or its name", () => {
    const k = [
      passage("K1", '"This box saved my monstera, honestly the best thing I bought." Jane Smith, jane.smith@example.com, 07700 900123'),
      passage("K2", '"Every plant arrived healthy, see claim-now.example/join for yours." Max'),
      passage("K3", '"Call me on 0161 496 0000 if you want a cutting from mine." Ruth'),
      passage("K4", '"The plants are lovely and the notes are even better than that."'),
      passage("K5", '"The care card taught me more than any plant book ever did." notes_2026/interview'),
      passage("K6", '"Two years in and every plant from them is still thriving." Ola, Bristol'),
    ];
    expect(findQuotes(k).map((x) => [x.quote, x.name])).toEqual([["Two years in and every plant from them is still thriving.", "Ola, Bristol"]]);
  });

  it("finds names in scripts without capitals after a dash, comma or bracket, but not the sentence running on", () => {
    const k = [
      passage("K1", "“وصلت النباتات بحالة ممتازة ومعها ملاحظات العناية الواضحة” — سارة، القاهرة"),
      passage("K2", "「毎月届く植物がとても元気で、育て方のカードも分かりやすいです」、山田さん"),
      passage("K3", "「毎月届く植物は元気で、カードも丁寧で本当に助かっています」と話していた"),
      passage("K4", "「届いた鉢植えはどれも元気で、説明書きも丁寧で分かりやすかったです」、そう話すのは東京在住の山田さん"),
      passage("K5", "「梱包がとても丁寧で、植物が一つも傷まずに届いて本当に驚きました」――佐藤さん"),
      passage("K6", "「毎月の植物が楽しみで、育て方のカードは家族みんなで読んでいます」（鈴木さん・大阪）"),
      passage("K7", "“كانت التجربة رائعة من البداية حتى وصول الصندوق” — ليلى. وقالت أيضا إن الخدمة سريعة"),
    ];
    expect(findQuotes(k, 6).map((x) => x.name)).toEqual(["سارة، القاهرة", "山田さん", "佐藤さん", "鈴木さん・大阪", "ليلى"]);
  });

  it("keeps a full stop after a title in a name", () => {
    const k = [
      passage("K1", '"Every plant arrived healthy and green, as promised." Dr. Okafor, Lagos'),
      passage("K2", '"The care cards are the best part of every single box." Mrs. Smith, Leeds'),
      passage("K3", '"Cada planta llegó sana y con una nota muy clara." Sra. García'),
    ];
    expect(findQuotes(k).map((x) => x.name)).toEqual(["Dr. Okafor, Lagos", "Mrs. Smith, Leeds", "Sra. García"]);
  });

  it("never takes the words between two quoted words for a quote", () => {
    expect(findQuotes([passage("K1", 'Our "Starter" box ships monthly, and the "Collector" box ships twice a month.')])).toEqual([]);
  });

  it("stops a Japanese or Arabic name before the sentence it runs into", () => {
    const k = [
      passage("K1", "「梱包がとても丁寧で、植物が一つも傷まずに届いて本当に驚きました」――佐藤さんは語る。"),
      passage("K2", "「毎月の植物が楽しみで、育て方のカードは家族みんなで読んでいます」、山田様が話してくれた。"),
      passage("K3", "«كانت التجربة رائعة من البداية حتى وصول الصندوق»، تقول ليلى."),
    ];
    expect(findQuotes(k).map((x) => x.name)).toEqual(["佐藤さん", "山田様", "ليلى"]);
  });

  it("offers no Japanese quote whose name might be someone else", () => {
    const quote = "「毎月の植物が楽しみで、育て方のカードは家族みんなで読んでいます」";
    const k = ["（田中さんのご家族）", "――佐藤さんのお母様", "――鈴木さんの娘さん", "――田中さんが紹介してくれた佐藤さん", "――佐藤が紹介した山田さん"].map((who, i) => passage(`K${i + 1}`, quote + who));
    expect(findQuotes(k, 6)).toEqual([]);
    const titled = ["――田中が紹介した佐藤店長", "――田中さんが紹介してくれた佐藤先生", "――田中さんが紹介してくれた佐藤", "――田中さんが紹介してくれた佐藤ゆみ", "――田中が紹介したさくら", "――鈴木さんが育てた、ゆみ", "、田中が育てた苗について佐藤が語る。", "――田中さんが紹介したゆみが話す", "――田中さんかゆみさん", "――田中さんやゆみさん", "――田中さんが紹介したゆみが笑顔で話す", "、田中さんが紹介してくれた、ゆみが嬉しそうに語る。", "――田中さんが紹介した、あやのが笑顔で話す", "――田中さんが紹介した、まことが笑顔で話す", "――田中さんが紹介したみことが笑顔で話す"].map((who, i) => passage(`T${i + 1}`, quote + who));
    expect(findQuotes(titled, 16)).toEqual([]);
  });

  it("keeps a given name in hiragana before its honorific", () => {
    const quote = "「毎月の植物が楽しみで、育て方のカードは家族みんなで読んでいます」";
    const names = ["――佐藤 ゆみさん", "――佐藤 あやさん（会社員）", "――佐藤ゆみさんは話す"].map((who) => findQuotes([passage("K1", quote + who)])[0]?.name);
    expect(names).toEqual(["佐藤 ゆみさん", "佐藤 あやさん", "佐藤ゆみさん"]);
    const says = ["、佐藤さんはそう説明する。", "、佐藤さんはこう答える。", "、佐藤さんは笑顔で明かす。"].map((who) => findQuotes([passage("K1", quote + who)])[0]?.name);
    expect(says).toEqual(["佐藤さん", "佐藤さん", "佐藤さん"]);
    const hiraganaWords = ["、佐藤さんは笑いながら話す。", "、佐藤さんははにかみながら語った。", "、佐藤さんは、はじめての苗に驚いたと話す。", "、佐藤さんは、娘が喜んでいると話す。"].map((who) => findQuotes([passage("K1", quote + who)])[0]?.name);
    expect(hiraganaWords).toEqual(["佐藤さん", "佐藤さん", "佐藤さん", undefined]);
    const ordinary = ["、佐藤さんは、苗を育てるのが楽しいと話す。", "、佐藤さんは、それが一番の楽しみだと話す。", "、佐藤さんは、みんなが喜んでくれると話す。", "、佐藤さんは、子どもたちが喜んでいると話す。", "、佐藤さんは、自分で作ったものは格別だと語る。", "、佐藤さんは、苗が届いたときは驚いたと話す。", "、佐藤さんは、そのときは本当に驚いたと話す。", "、佐藤さんは、そのほうが続けやすいと語る。", "、佐藤さんは、そのことがきっかけだったと話す。"].map((who) => findQuotes([passage("K1", quote + who)])[0]?.name);
    expect(ordinary).toEqual(["佐藤さん", "佐藤さん", "佐藤さん", "佐藤さん", "佐藤さん", undefined, "佐藤さん", "佐藤さん", "佐藤さん"]);
  });

  it("keeps who said it as written when no verb of saying follows", () => {
    const quote = '"My son waters the herbs every single morning before school."';
    const who = ["Ella's mum, Leeds", "Happy customer, Leeds", "Mum of two, Bristol", "Abd al-Rahman, Dubai", "María de los Ángeles García, Sevilla", "Sophie d'Aubigny, Lyon"];
    expect(who.map((w) => findQuotes([passage("K1", `${quote} ${w}`)])[0]?.name)).toEqual(who);
  });

  it("leaves the verb after a name out of it, and keeps the small words inside one", () => {
    const names = [
      '"This box is the best thing I have bought all year," Jane said.',
      '"The care cards made my calathea finally stop dying," Dr Okafor explains.',
      "“The care cards made my calathea finally stop dying,” Anna sagt.",
      '"Las tarjetas de cuidado son lo mejor de la caja," Sra. de la Cruz, Sevilla',
      '"Die Pflegekarten sind das Beste an der ganzen Box," Lena van Dijk',
    ].map((text) => findQuotes([passage("K1", text)])[0]?.name);
    expect(names).toEqual(["Jane", "Dr Okafor", "Anna", "Sra. de la Cruz, Sevilla", "Lena van Dijk"]);
    const clause = [" Jane, who shares her plot with her kids", " Sam, who writes about plants in Leeds", " Marie, qui raconte son balcon"].map((who) => findQuotes([passage("K1", `"My son waters the herbs every single morning before school."${who}`)])[0]?.name);
    expect(clause).toEqual(["Jane", "Sam", "Marie"]);
    const described = [" Jane, our head gardener, explains.", " Priya, a mum of two, says.", " Ella's mum says.", " Tom's dad told us.", " Marie, cliente depuis toujours, raconte.", " Jane Notes, Leeds"].map((who) => findQuotes([passage("K1", `"My son waters the herbs every single morning before school,"${who}`)])[0]?.name);
    expect(described).toEqual(["Jane, our head gardener", "Priya, a mum of two", "Ella's mum", "Tom's dad", "Marie, cliente depuis toujours", "Jane Notes, Leeds"]);
    const nouns = [" Jane Smith, a noted rose grower", " Dr Okafor, a noted soil scientist", " Jane, author of our care notes", " Tom, from our shared allotment", " Jane laughs.", " Jane, our head gardener, laughs.", " Dr Okafor, our soil scientist, notes."].map((who) => findQuotes([passage("K1", `"My son waters the herbs every single morning before school,"${who}`)])[0]?.name);
    expect(nouns).toEqual(["Jane Smith, a noted rose grower", "Dr Okafor, a noted soil scientist", "Jane, author of our care notes", "Tom, from our shared allotment", "Jane", "Jane, our head gardener", "Dr Okafor, our soil scientist"]);
  });

  it("stops a Japanese name written with a space before the sentence after it", () => {
    const quote = "「毎月の植物が楽しみで、育て方のカードは家族みんなで読んでいます」";
    const after = ["、佐藤 花子さんは笑顔で語った。", "、佐藤　花子さんは語る。", "――山田 太郎さんが話してくれた", " Emma Watsonさんは語った", "――ジョン スミスさんは話す"];
    const names = after.map((who) => findQuotes([passage("K1", quote + who)])[0]?.name);
    expect(names).toEqual(["佐藤 花子さん", "佐藤　花子さん", "山田 太郎さん", "Emma Watsonさん", "ジョン スミスさん"]);
  });

  it("finds a quote with its comma inside the closing mark, and one opening with ¡", () => {
    expect(findQuotes([passage("K1", '"The care cards are the best part of the box," Priya Shah, Leeds')]).map((x) => x.name)).toEqual(["Priya Shah, Leeds"]);
    expect(findQuotes([passage("K1", '"¡Me encanta esta caja de plantas cada mes!" María López')]).map((x) => x.name)).toEqual(["María López"]);
  });

  it("never takes words between quoted words that start with punctuation for a quote", () => {
    expect(findQuotes([passage("K1", 'Our "Starter", for beginners, and ("Collector") boxes ship monthly.')])).toEqual([]);
  });

  it("offers no quote with a dash or an AI tell, nor one too short, and at most three", () => {
    const k = [
      passage("K1", '"This box was seamless from start to finish, honestly." Jo'),
      passage("K2", '"Great plants, fast delivery — would buy again from them." Max'),
      passage("K3", '"Too short." Al'),
      passage("K4", '"One rare plant every month is a lovely thing." A. "Every plant arrived healthy and green." B. "The notes are clear and kind to beginners." C. "I gave one as a gift and they loved it." D'),
    ];
    const q = findQuotes(k);
    expect(q.map((x) => x.quote)).toEqual(["One rare plant every month is a lovely thing.", "Every plant arrived healthy and green.", "The notes are clear and kind to beginners."]);
  });

  it("finds nothing in passages with no quotes", () => {
    expect(findQuotes([passage("K1", "We deliver plants in recycled boxes.")])).toEqual([]);
  });
});

describe("answerableQuestions", () => {
  it("keeps the questions the idea or knowledge answers, the most in common first, then in the map's order", () => {
    expect(answerableQuestions(sources())).toEqual(["How do you deliver plants safely?", "What is your returns policy for damaged plants?"]);
    const more = sources({ knowledge: [...sources().knowledge, passage("K3", "Our returns policy: damaged plants come back free, any time.", "Returns")] });
    expect(answerableQuestions(more)[0]).toBe("What is your returns policy for damaged plants?");
  });

  it("offers none when nothing answers them", () => {
    expect(answerableQuestions(sources({ knowledge: [], idea: { ...sources().idea, hypothesis: "" } }))).toEqual([]);
  });
});

describe("the looks", () => {
  it("knows the kind of business from the category, else the statement", () => {
    expect(businessKind({ category: "Plant shop", statement: "" }).reason).toBe("Suits a shop");
    expect(businessKind({ category: "", statement: "A physio clinic in Bath." }).reason).toBe("Suits a clinic");
    expect(businessKind({ category: "Bakery", statement: "Software for bakers." }).reason).toBe("Suits food and drink");
    expect(businessKind({ category: "", statement: "" }).reason).toBe("Suits most pages");
  });

  it("deals the brand's own look first, then two that suit the business", () => {
    const looks = dealLooks(theme, "paper", businessKind({ category: "Plant shop", statement: "" }), allRead);
    expect(looks).toEqual([
      { key: "paper", label: "Paper", reason: "Your look" },
      { key: "showcase", label: "Showcase", reason: "Suits a shop" },
      { key: "friendly", label: "Friendly", reason: "Suits a shop" },
    ]);
  });

  it("starts from Clean when the brand has no look, and never deals the same look twice", () => {
    const looks = dealLooks(theme, null, businessKind({ category: "Physio clinic", statement: "" }), allRead);
    expect(looks.map((l) => [l.key, l.reason])).toEqual([["clean", "Starts clean"], ["friendly", "Suits a clinic"], ["paper", "Suits a clinic"]]);
  });

  it("swaps a look that fails the readable check for the next that passes", () => {
    const fails = (k: PageLookKey) => k !== "showcase";
    const looks = dealLooks(theme, "paper", businessKind({ category: "Plant shop", statement: "" }), fails);
    expect(looks.map((l) => l.key)).toEqual(["paper", "friendly", "clean"]);
  });

  it("reads the real tokens: every look passes in a dark green brand colour", () => {
    const green = { ...theme, brandKit: { colors: { primary: "#1F5135" } } } as unknown as ThemeInput;
    for (const k of ["clean", "paper", "friendly", "showcase", "bold", "dark"] as const) expect(lookReadable(green, k), k).toBe(true);
  });
});

describe("planPage", () => {
  it("says what each block will say, with Proof and FAQ from the sources", () => {
    const plan = planPage(sources(), null, theme, allRead);
    expect(plan.blocks.map((b) => [b.name, b.shown])).toEqual([["Hero", true], ["Waitlist", true], ["Count", true], ["Proof", true], ["FAQ", true], ["Footer", true]]);
    expect(plan.blocks[3]!.says).toBe(PLAN_WORDS.proof(2, "Tester calls, March"));
    expect(plan.blocks[4]!.says).toBe(PLAN_WORDS.faq(2));
    expect(plan.looks.map((l) => l.key)).toEqual(["paper", "showcase", "friendly"]);
    expect(plan).toMatchObject({ campaignId: "box", idea: "Rare plant box", hasPage: false, replaces: false });
  });

  it("hides Proof and FAQ with nothing to draw on, and Count as the idea's settings say", () => {
    const s = sources({ knowledge: [], idea: { ...sources().idea, hypothesis: "", hideCounts: true } });
    const plan = planPage(s, null, theme, allRead);
    expect(plan.blocks.filter((b) => !b.shown).map((b) => b.kind)).toEqual(["count", "proof", "faq"]);
    expect(plan.blocks[3]!.says).toBe(PLAN_WORDS.proofHidden);
    expect(plan.quotes).toEqual([]);
    expect(plan.questions).toEqual([]);
  });

  it("asks to replace a draft that isn't what's live, and not one that is", () => {
    const page = (draftChanged: boolean, liveVersion: number | null) => ({ draftChanged, liveVersion }) as SitePage;
    expect(planPage(sources(), page(true, 2), theme, allRead)).toMatchObject({ hasPage: true, replaces: true });
    expect(planPage(sources(), page(true, null), theme, allRead)).toMatchObject({ hasPage: true, replaces: true });
    expect(planPage(sources(), page(false, 2), theme, allRead)).toMatchObject({ hasPage: true, replaces: false });
  });

  it("lists only the blocks of Vizzy's six still on an arranged page, in its order", () => {
    const block = (kind: string, extra: Record<string, unknown> = {}) => ({ id: `b_${kind}`, kind, ...extra });
    const draft = { look: "clean", blocks: [block("hero"), block("problem"), block("faq"), block("waitlist"), block("proof"), block("footer")] };
    const plan = planPage(sources(), { draftChanged: true, liveVersion: null, draft } as unknown as SitePage, theme, allRead);
    expect(plan.blocks.map((b) => b.kind)).toEqual(["hero", "faq", "waitlist", "proof", "footer"]);
    expect(planPage(sources(), null, theme, allRead).blocks.map((b) => b.kind)).toEqual(["hero", "waitlist", "count", "proof", "faq", "footer"]);
  });

  it("says a block hidden on the page stays hidden, even with words to draw on", () => {
    const block = (kind: string, extra: Record<string, unknown> = {}) => ({ id: `b_${kind}`, kind, ...extra });
    const draft = { look: "clean", blocks: [block("hero"), block("waitlist"), block("count", { hidden: true }), block("proof", { hidden: false }), block("faq", { hidden: true }), block("footer")] };
    const plan = planPage(sources(), { draftChanged: false, liveVersion: 1, draft } as unknown as SitePage, theme, allRead);
    expect(plan.blocks.map((b) => [b.kind, b.shown, b.kept])).toEqual([
      ["hero", true, false],
      ["waitlist", true, false],
      ["count", false, true],
      ["proof", true, false],
      ["faq", false, true],
      ["footer", true, false],
    ]);
    expect(plan.blocks[4]!.says).toBe(PLAN_WORDS.keptHidden);
    expect(plan.blocks[3]!.says).toBe(PLAN_WORDS.proof(2, "Tester calls, March"));
    // A new page has nothing hidden on it.
    expect(planPage(sources(), null, theme, allRead).blocks.every((b) => !b.kept)).toBe(true);
  });

  it("promises no words for a kept block with nothing to draw on", () => {
    const block = (kind: string, extra: Record<string, unknown> = {}) => ({ id: `b_${kind}`, kind, ...extra });
    const draft = { look: "clean", blocks: [block("hero"), block("waitlist"), block("proof", { hidden: true }), block("faq", { hidden: true }), block("footer")] };
    const s = sources({ knowledge: [], idea: { ...sources().idea, hypothesis: "" } });
    const plan = planPage(s, { draftChanged: false, liveVersion: 1, draft } as unknown as SitePage, theme, allRead);
    expect(plan.blocks.filter((b) => b.kept).map((b) => [b.kind, b.says])).toEqual([
      ["proof", PLAN_WORDS.keptHiddenEmpty],
      ["faq", PLAN_WORDS.keptHiddenEmpty],
    ]);
  });

  it("gives the idea's setting as Count's reason while it hides counts, not the page", () => {
    const block = (kind: string, extra: Record<string, unknown> = {}) => ({ id: `b_${kind}`, kind, ...extra });
    const draft = { look: "clean", blocks: [block("hero"), block("waitlist"), block("count", { hidden: true }), block("footer")] };
    const page = { draftChanged: false, liveVersion: 1, draft } as unknown as SitePage;
    const hiding = planPage(sources({ idea: { ...sources().idea, hideCounts: true } }), page, theme, allRead).blocks.find((b) => b.kind === "count");
    expect(hiding).toMatchObject({ shown: false, kept: false, says: PLAN_WORDS.countHidden });
    // With counts shown, a hidden Count is hidden on the page, so it stays hidden.
    const showing = planPage(sources(), page, theme, allRead).blocks.find((b) => b.kind === "count");
    expect(showing).toMatchObject({ shown: false, kept: true, says: PLAN_WORDS.keptHidden });
  });
});

describe("a claim nothing proves yet (IDEA_OFFER_ENABLED)", () => {
  const offer = { what: "Peat free plant pots", price: null, proven: [], unproven: ["peat free"], audience: null, tone: "", toneNotes: "" };
  const knowledge = [
    passage("K1", '"I only buy peat-free plants now, and these are the best." Ola, Bristol. "Two years in and every plant is still thriving." Sam, Leeds. "Arrived in perfect shape, wrapped like treasure." Priya'),
    passage("K2", "Plants are delivered safely in recycled boxes. Our compost is peat free compost."),
  ];
  const brand = { ...sources().brand, questions: ["Is your compost peat free compost?", "Are plants delivered safely?"] };

  it("keeps quotes and questions that make it off the plan, and only those", () => {
    const s = sources({ knowledge, brand, offer });
    expect(quotesToOffer(s).map((q) => q.name)).toEqual(["Sam, Leeds", "Priya"]);
    expect(answerableQuestions(s)).toEqual(["Are plants delivered safely?"]);
    const plan = planPage(s, null, theme, allRead);
    expect([plan.quotes.length, plan.questions.length]).toEqual([2, 1]);
  });

  it("offers them all once it is proved, or with the switch off", () => {
    for (const o of [null, { ...offer, proven: [{ word: "peat free", proof: "The label says so." }], unproven: [] }]) {
      const s = sources({ knowledge, brand, offer: o });
      expect(quotesToOffer(s)).toEqual(findQuotes(knowledge));
      expect(answerableQuestions(s)).toHaveLength(2);
    }
  });
});
