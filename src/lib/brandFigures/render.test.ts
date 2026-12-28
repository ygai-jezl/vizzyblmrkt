import { describe, expect, it } from "vitest";
import { figuresMaterial, ownFiguresBlock, renderFigures, roomForFigures, sentencesWithoutReferences, withoutReferences, type OwnFigures, type WriterFigure } from "./render";
import { BlogArticleMetaSchema } from "@/lib/types/contentPlan";
import { figureForWriter, withoutOwnDataNotes } from "./words";

const NOV = { from: "2026-11-01", to: "2026-11-30" };
const OCT_NOV = { from: "2026-10-01", to: "2026-11-30" };

const figure = (over: Partial<WriterFigure>): WriterFigure => {
  const f = {
    ref: "F1", id: "bfg_1", key: "k1", kind: "who", event: "booking_made", step: null, label: "Booking made", thing: "clinics", value: 140, unit: "count",
    part: null, base: null, people: 212, clockDays: null, period: NOV, productName: "Acme app", words: "clinics took a booking", text: "", ...over,
  } as WriterFigure;
  return { ...f, text: figureForWriter(f, f.words) };
};
const clinics = figure({});
const setup = figure({ ref: "F2", id: "bfg_2", key: "k2", kind: "first_week", thing: null, value: 38, unit: "percent", part: 24, base: 64, people: 24, period: OCT_NOV, words: "of new clinics finished setup in their first week" });
const bookings = figure({ ref: "F3", id: "bfg_3", key: "k3", kind: "often", thing: null, value: 4310, words: "bookings were made" });
const own = (over: Partial<OwnFigures> = {}): OwnFigures => ({ brand: "Acme", language: "en", figures: [clinics, setup, bookings], ...over });
const render = (md: string, o: Partial<OwnFigures> = {}) => renderFigures(md, own(o)).body;

describe("the number and its note", () => {
  it("puts the number and the dates in, and says once whose data it is", () => {
    expect(render("{{F1}} clinics took a booking in {{F1:period}}. Most used the web form. Of those {{F1}} clinics, few called.")).toBe(
      "140 clinics took a booking in November 2026 (Acme's own data). Most used the web form. Of those 140 clinics, few called.",
    );
  });

  it("takes a percent sign or its word after a share, in the article's language", () => {
    for (const [language, word] of [["it", "per cento"], ["nl", "procent"], ["de", "Prozent"], ["pt", "por cento"], ["ja", "パーセント"], ["fr", "%"]] as const) {
      expect(render(`{{F2}} ${word} x`, { language })).toMatch(/^38[\u00a0\u202f]?% x/);
    }
    expect(render("{{F2}} percentage points")).toMatch(/^38% percentage points/);
    // Before it, as some languages write one, and past the bold round it.
    expect(render("Yalnızca %{{F2}} bitirdi.", { language: "tr" })).not.toMatch(/%%|% ?%/);
    expect(render("**{{F2}}** percent of them did.")).toMatch(/^\*\*38%\*\* of them did/);
    expect(render("**{{F2}}**% of them did.")).toMatch(/^\*\*38%\*\* of them did/);
    expect(render("From 20% to {{F2}} of them.")).toMatch(/^From 20% to 38% of them/);
  });

  it("adds the dates to the note when the sentence doesn't say them, and never twice", () => {
    expect(render("{{F1}} clinics took a booking.")).toBe("140 clinics took a booking (Acme's own data, November 2026).");
    expect(render("In {{F1:period}}, {{F1}} clinics took a booking!")).toBe("In November 2026, 140 clinics took a booking (Acme's own data)!");
  });

  it("never takes dates the writer typed for the figure's own", () => {
    expect(render("In November 2026, {{F1}} clinics took a booking.")).toBe("In November 2026, 140 clinics took a booking (Acme's own data, November 2026).");
    expect(render("Under the rules of 3 November 2026, {{F1}} clinics had to change.")).toBe("Under the rules of 3 November 2026, 140 clinics had to change (Acme's own data, November 2026).");
  });

  it("always says what a share is out of", () => {
    expect(render("{{F2}} of new clinics finished setup in their first week.")).toBe("38% of new clinics finished setup in their first week (Acme's own data, 64 sign ups in October and November 2026).");
    expect(render("Only {{F2}}% of them did, and {{F2}} percent is low.")).toBe("Only 38% of them did, and 38% is low (Acme's own data, 64 sign ups in October and November 2026).");
  });

  it("names the brand once for two figures in a sentence", () => {
    expect(render("{{F3}} bookings came from {{F1}} clinics.")).toBe("4,310 bookings came from 140 clinics (Acme's own data, November 2026).");
    expect(render("{{F1}} clinics took a booking and {{F2}} finished setup.")).toBe(
      "140 clinics took a booking and 38% finished setup (Acme's own data, November 2026, 64 sign ups in October and November 2026).",
    );
    expect(render("In October and November 2026, {{F2}} finished setup and {{F1}} clinics took a booking.")).toContain("(Acme's own data, November 2026, 64 sign ups");
  });

  it("finds the sentence it goes in when one starts with a number, or a stop ends no sentence", () => {
    expect(render("Of {{F1}} clinics, few called. 12 of the rest wrote.")).toBe("Of 140 clinics, few called (Acme's own data, November 2026). 12 of the rest wrote.");
    expect(render("{{F1}} clinics, approx. 9 a day, took a booking.")).toBe("140 clinics, approx. 9 a day, took a booking (Acme's own data, November 2026).");
    expect(render("In the U.S. {{F1}} clinics booked online. Few called.")).toBe("In the U.S. 140 clinics booked online (Acme's own data, November 2026). Few called.");
    expect(render("Did it take off? No. {{F1}} clinics booked. The next one, stand No. 5, did not.")).toBe("Did it take off? No. 140 clinics booked (Acme's own data, November 2026). The next one, stand No. 5, did not.");
    expect(render("{{F1}} Praxen hatten am 3. November eine Buchung. Wenige riefen an.", { language: "de" })).toMatch(/^140 Praxen hatten am 3\. November eine Buchung \(.+\)\. Wenige riefen an\.$/);
    expect(render("{{F1}} Praxen, z. B. 9 in Bonn, hatten eine Buchung. Mehr nicht.", { language: "de" })).toMatch(/hatten eine Buchung \(.+\)\. Mehr nicht\.$/);
  });

  it("tells a short form in a sentence from one that ends it", () => {
    const note = "(Acme's own data, November 2026)";
    for (const [says, next] of [
      ["{{F1}} clinics, incl. NHS ones, took a booking", "Few called."],
      ["Across the U.S. Midwest, {{F1}} clinics took a booking", "Few called."],
    ] as const) expect(render(`Most do. ${says}. ${next}`)).toBe(`Most do. ${says.replace("{{F1}}", "140")} ${note}. ${next}`);
    // One that ends the sentence keeps its own stop, and the note its place.
    for (const says of ["{{F1}} clinics took a booking in the U.S.", "{{F1}} clinics booked with Bright Smiles Inc.", "{{F1}} clinics had one by 8 a.m.", "{{F1}} clinics, shops, etc."]) {
      for (const rest of [" Few called.", ""]) expect(render(`Most do. ${says}${rest}`)).toBe(`Most do. ${says.replace("{{F1}}", "140")} ${note}.${rest}`);
    }
    expect(render("{{F1}} clinics went with plan B. Few called.")).toBe(`140 clinics went with plan B ${note}. Few called.`);
    for (const [language, says, next] of [
      ["es", "{{F1}} clínicas de EE. UU. recibieron una reserva", "Pocas llamaron."],
      ["de", "{{F1}} Praxen buchten in der 1. Woche", "Wenige riefen an."],
      ["de", "{{F1}} Praxen buchten ab 8 Uhr", "Wenige riefen an."],
      ["de", "{{F1}} Praxen, u. a. Zahnärzte, buchten", "Wenige riefen an."],
      ["nl", "{{F1}} klinieken kregen een boeking, o.a. Tandartsen", "Weinig belden."],
      ["pl", "{{F1}} klinik w ul. Długiej przyjęło rezerwację", "Mało kto dzwonił."],
      // A letter after a mark is the end of a word, not a word of its own.
      ["ar", "تلقت {{F1}} عيادة حجزًا", "القليل اتصل."],
    ] as const) {
      const [before, after] = says.split("{{F1}}");
      const got = render(`${says}. ${next}`, { language });
      expect(got.startsWith(before!)).toBe(true);
      expect(got.slice(got.indexOf(after!))).toMatch(new RegExp(`^${after!.replace(/\./g, "\\.")} \\([^()]+\\)\\. ${next.replace(/\./g, "\\.")}$`));
    }
  });

  it("goes right after the number when a stop may have ended the sentence, so the next one is never said to be the brand's data", () => {
    const note = "(Acme's own data, November 2026)";
    for (const rest of [
      "clinics took a booking in the U.S. Patients called the rest",
      "clinics across the U.S. Midwest took a booking",
      "U.K. NHS clinics took a booking",
      "clinics had one by 8 a.m. Monday was busiest",
      "clinics booked, says J. Smith of Acme",
      "clinics booked with J. Van Dam of Acme",
      "clinics took one, as Li et al. Reported",
      "clinics booked with Bright Smiles Ltd. Leeds",
    ]) expect(render(`Most do. {{F1}} ${rest}. Few called.`)).toBe(`Most do. 140 ${note} ${rest}. Few called.`);
    expect(render("**{{F1}}** clinics in the U.S. Midwest did.")).toBe(`**140** ${note} clinics in the U.S. Midwest did.`);
    expect(render("**{{F2}}** percent of clinics in the U.S. Midwest did.")).toBe("**38%** (Acme's own data, 64 sign ups in October and November 2026) of clinics in the U.S. Midwest did.");
    expect(render("{{F2}} % of clinics in the U.S. Midwest did.")).toBe("38% (Acme's own data, 64 sign ups in October and November 2026) of clinics in the U.S. Midwest did.");
    expect(render("{{F1}} Praxen buchten bis 12. Wenige riefen an.", { language: "de" })).toMatch(/^140 Praxen buchten bis 12 \([^()]+\)\. Wenige riefen an\.$/);
    expect(render("{{F1}} klinik 2. Haftada randevu aldı.", { language: "tr" })).toMatch(/^140 \([^()]+\) klinik 2\. Haftada randevu aldı\.$/);
    // A word the number starts stays whole, and so does bold that opens after it.
    for (const [md, language, start] of [
      ["A {{F1}}-clinic study in the U.S. Midwest found it.", "en", `A 140-clinic ${note} study in the U.S. Midwest`],
      ["{{F2}}-Quote, meist binnen 24 Std. Vorher war es weniger.", "de", /^38\s%-Quote \([^()]+\), meist binnen 24 Std\. Vorher/],
      ["{{F1}}개 클리닉이 U.S. Midwest 예약을 받았습니다.", "ko", /^140개 \([^()]+\) 클리닉이 U\.S\. Midwest/],
      ["{{F1}}**家诊所**在 U.S. Midwest 接受了预约。", "zh", /^140 \([^()]+\)\*\*家诊所\*\*在 U\.S\. Midwest/],
    ] as const) expect(render(md, { language })).toMatch(typeof start === "string" ? new RegExp(`^${start.replace(/[().]/g, "\\$&")}`) : start);
    // Bold that closes on the short form is still its end.
    expect(render("**{{F1}} clinics booked in the U.S.** Few called.")).toBe(`**140 clinics booked in the U.S. ${note}.** Few called.`);
  });

  it("reads a reference however the writer spaced or marked it", () => {
    expect(render("{{ f1 }} clinics and `{{F1}}` again.")).toBe("140 clinics and 140 again (Acme's own data, November 2026).");
    for (const dates of ["{{F1:period}}", "{{F1.period}}", "{{F1 period}}", "{{F1:dates}}", "{F1:month}", "{{ F01 : Period }}"]) {
      expect(render(`In ${dates}, {F1} clinics took a booking.`)).toBe("In November 2026, 140 clinics took a booking (Acme's own data).");
    }
    expect(render("{{F1:number}} clinics and {{{F1}}} more.")).toBe("140 clinics and 140 more (Acme's own data, November 2026).");
    for (const typed of ["{{“F1”}}", "{{*F1*}}", "｛｛F1｝｝", "{{ F1 }%}", "\\{\\{F1\\}\\}", "{{F_1}}"]) expect(render(`${typed} clinics did.`)).toBe("140 clinics did (Acme's own data, November 2026).");
    // Braces of the article's own, in its text or in code.
    for (const kept of ["Write {name} and {F1 score}.", "Call `print({f1})` once.", "Write {{hub_url}} here.", "Set {{ name }} first."]) expect(render(kept)).toBe(kept);
  });

  it("never lets a reader see a reference it can't read: the sentence goes and is reported", () => {
    for (const odd of ["{{F1 | clinics}}", "{{the F1 figure}}", "{{F1: clinics (2026)}}", "{{F1 clinics", "{{ **F1** clinics took a booking", "{{F1 clinics that took a booking online, and the ones that took it by phone or by post}}"]) {
      const out = renderFigures(`Most do. ${odd} did. Few called.`, own());
      expect(out.body).toBe("Most do. Few called.");
      expect(out.madeUp).toHaveLength(1);
    }
  });

  it("reads a long run of braces at once", () => {
    const start = performance.now();
    for (const run of ["{".repeat(40_000), "{{F1 ".repeat(8_000), "{{F1:".repeat(8_000), "`{{".repeat(12_000), "{{ } ".repeat(9_000)]) renderFigures(run, own());
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("changes nothing in an article that names no figure", () => {
    const md = "# Title\n\nWrite {{hub_url}} and {{first_name}}. It cost 20.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    expect(renderFigures(md, own())).toEqual({ body: md, used: [], madeUp: [], stated: null, typed: md });
  });

  it("lists what the article states, in the order it does", () => {
    expect(renderFigures("{{F2}} did. {{F1}} clinics did. {{F2}} again.", own()).used.map((f) => f.id)).toEqual(["bfg_2", "bfg_1"]);
    expect(renderFigures("It was {{F1:period}}.", own()).used).toEqual([]);
  });
});

describe("where the note goes", () => {
  it("before the stop, inside bold and after a link, wherever the sentence ends", () => {
    expect(render("**{{F1}} clinics took a booking.** Next.")).toBe("**140 clinics took a booking (Acme's own data, November 2026).** Next.");
    expect(render("{{F1}} clinics book online ([A report. Part 2](https://a.example/x.y)). Next.")).toBe(
      "140 clinics book online ([A report. Part 2](https://a.example/x.y)) (Acme's own data, November 2026). Next.",
    );
    expect(render("{{F1}} clinics asked Dr. Lee about it. Next.")).toBe("140 clinics asked Dr. Lee about it (Acme's own data, November 2026). Next.");
  });

  it("at the end of a sentence that runs over a line", () => {
    expect(render("In all, {{F1}} clinics\ntook a booking online. Next.")).toBe("In all, 140 clinics\ntook a booking online (Acme's own data, November 2026). Next.");
  });

  it("in a list item, a boxed fact and a table's cell", () => {
    expect(render("- {{F1}} clinics took a booking\n- Another")).toBe("- 140 clinics took a booking (Acme's own data, November 2026)\n- Another");
    expect(render("> **Key facts**\n> - {{F1}} clinics took a booking.\n> - Two")).toBe("> **Key facts**\n> - 140 clinics took a booking (Acme's own data, November 2026).\n> - Two");
    expect(render("| Who | How many |\n| --- | --- |\n| Clinics | {{F1}} |")).toBe("| Who | How many |\n| --- | --- |\n| Clinics | 140 (Acme's own data, November 2026) |");
  });

  it("never in a heading: the sentence beneath says it", () => {
    expect(render("## How {{F1}} clinics book\n\nThey book online. {{F1}} clinics did.")).toBe("## How 140 clinics book\n\nThey book online. 140 clinics did (Acme's own data, November 2026).");
    expect(render("# How {{F1}} clinics book\n\n*Last updated: 2026-12-28*\n\nMost of them book online. Next.")).toBe(
      "# How 140 clinics book\n\n*Last updated: 2026-12-28*\n\nMost of them book online (140: Acme's own data, November 2026). Next.",
    );
  });

  it("in a table with no pipes at its edges, one cell at a time", () => {
    expect(render("Who | How many\n--- | ---\nClinics | {{F1}}\nOf new ones | {{F2}}")).toBe(
      "Who | How many\n--- | ---\nClinics | 140 (Acme's own data, November 2026)\nOf new ones | 38% (Acme's own data, 64 sign ups in October and November 2026)",
    );
  });

  it("beneath a heading in a language that puts no space between words", () => {
    expect(render("## {{F1}}件の診療所\n\n概要\n\n多くの診療所はオンラインで予約を受けています。次です。", { language: "ja" })).toBe(
      "## 140件の診療所\n\n概要\n\n多くの診療所はオンラインで予約を受けています (140: Acmeの自社データ、2026年11月)。次です。",
    );
  });

  it("before a stop with a footnote, or one of another script", () => {
    expect(render("{{F1}} clinics did it.[1] Next.")).toBe("140 clinics did it (Acme's own data, November 2026).[1] Next.");
    expect(render("{{F1}} clinics did it.[^2][3] Next.")).toBe("140 clinics did it (Acme's own data, November 2026).[^2][3] Next.");
    expect(render("{{F1}} clinics did it. [1] Next.")).toBe("140 clinics did it (Acme's own data, November 2026). [1] Next.");
    expect(render("{{F1}} क्लिनिक ने बुकिंग ली। कुछ ने फोन किया।", { language: "hi" })).toMatch(/^140 क्लिनिक ने बुकिंग ली \(.+\)। कुछ/);
    expect(render("هل فعلت {{F1}} عيادة ذلك؟ نعم.", { language: "ar" })).toMatch(/ذلك \(.+\)؟ نعم\.$/);
  });

  it("in a table inside a box, whose cells the brand's own name can't break", () => {
    const table = "> | Who | How many |\n> | --- | --- |\n> | Clinics | {{F1}} |";
    expect(render(table)).toBe("> | Who | How many |\n> | --- | --- |\n> | Clinics | 140 (Acme's own data, November 2026) |");
    expect(render(table, { brand: "Acme | Co" })).toContain("> | Clinics | 140 (Acme \\| Co's own data, November 2026) |");
    expect(render("{{F1}} clinics did.", { brand: "Acme | Co" })).toBe("140 clinics did (Acme | Co's own data, November 2026).");
  });

  it("in the article's language", () => {
    expect(render("{{F1}} cliniques ont pris un rendez-vous en {{F1:period}}.", { language: "fr" })).toBe("140 cliniques ont pris un rendez-vous en novembre 2026 (données propres à Acme).");
    expect(render("予約を受けた診療所は{{F1}}件でした。次です。", { language: "ja" })).toBe("予約を受けた診療所は140件でした (Acmeの自社データ、2026年11月)。次です。");
    expect(render("{{F2}} acabaram.", { language: "pt" })).toMatch(/^38% acabaram \(Acme, n = 64, .*2026\)\.$/);
  });
});

describe("something typed against a reference, which would say another number", () => {
  it("takes the sentence out and is asked about, whatever was typed", () => {
    for (const typed of ["{{F1}},000", "{{F1}}0", "1{{F1}}", "2,{{F1}}", "{{F1}}k", "{{F1}} thousand", "{{F1}} tausend", "{{F1}} mille", "{{F1}}万", "{{F1}}%", "{{F1}} percent of", "${{F1}}", "€ {{F1}}", "{{F1}} €", "**{{F1}}** million", "{{F1}}{{F2}}"]) {
      const out = renderFigures(`First. ${typed} clinics took a booking. Last.`, own());
      expect(out.body, typed).toBe("First. Last.");
      expect(out.madeUp, typed).toContain("F1:joined");
      expect(out.used, typed).toEqual([]);
    }
  });

  it("leaves what only stands near one", () => {
    for (const near of ["In 2026, {{F1}} clinics", "{{F1}} kitchens", "{{F1}} millers", "{{F1}} clinics, 3 a day,", "Over {{F1}} clinics", "({{F1}} clinics)"]) {
      expect(renderFigures(`${near} took a booking.`, own()).madeUp, near).toEqual([]);
    }
  });

  it("drops a word for percent before a share, in Turkish", () => {
    expect(render("Yüzde {{F2}} bitirdi.", { language: "tr" })).toMatch(/^%38 bitirdi/);
  });

  it("closes a block at a rule, so nothing past it goes too", () => {
    expect(render("Intro.\n\n{{F9}} clinics called.\n\n---\n\nNext.")).toContain("---\n\nNext.");
    expect(render("{{F1}} clinics took a booking.\n---\nNext. {{F9}} called.")).toMatch(/\n---\nNext\.$/);
  });
});

describe("a reference it was never given", () => {
  it("takes its sentence with it and is reported", () => {
    const out = renderFigures("First. {{F9}} clinics did more. {{F1}} clinics took a booking.", own());
    expect(out.body).toBe("First. 140 clinics took a booking (Acme's own data, November 2026).");
    expect(out.madeUp).toEqual(["F9"]);
    expect(out.used.map((f) => f.ref)).toEqual(["F1"]);
  });

  it("takes a whole list item, a whole row, and a table left with no rows", () => {
    expect(render("- One\n- {{F9}} did\n- Three")).toBe("- One\n- Three");
    expect(render("- {{F9}} did. Still here.\n- Three")).toBe("- Still here.\n- Three");
    expect(render("- {{F9}} did. {{F8}} did too.\n- Three")).toBe("- Three");
    expect(render("{{F9}} did. Two. {{F8}} did. Four. {{F9}} again.\n\nNext.")).toBe("Two. Four.\n\nNext.");
    expect(render("Intro text here.\n\n| Who | How many |\n| --- | --- |\n| Clinics | {{F1}} |\n| Vets | {{F9}} |").trimEnd()).toBe(
      "Intro text here.\n\n| Who | How many |\n| --- | --- |\n| Clinics | 140 (Acme's own data, November 2026) |",
    );
    expect(render("Intro.\n\n| Who | How many |\n| --- | --- |\n| Vets | {{F9}} |\n\nAfter.")).not.toContain("|");
  });

  it("is also a figure it was given asked for something it doesn't have", () => {
    const out = renderFigures("First. {{F1:growth}} more clinics did. {{F1}} clinics took a booking.", own());
    expect(out).toMatchObject({ body: "First. 140 clinics took a booking (Acme's own data, November 2026).", madeUp: ["F1:growth"] });
    expect(render("First. {{F1:note}} did. {{F1,F2:note}} did.")).toBe("First.");
  });

  it("leaves nothing half said: bold, what was beneath it, or a heading with no text", () => {
    expect(render("**{{F9}} clinics called. Most wrote.** Next.")).toBe("**Most wrote.** Next.");
    expect(render("**Most wrote. {{F9}} clinics called.** Next.")).toBe("**Most wrote.** Next.");
    expect(render("**{{F9}} clinics called.** Next.")).toBe("Next.");
    expect(render("Most wrote. **{{F9}} called. Few came.**")).toBe("Most wrote. **Few came.**");
    expect(render("予約は増えました。{{F9}}件でした。次です。", { language: "ja" })).toBe("予約は増えました。次です。");
    expect(render("- One\n- {{F9}} did:\n  - by phone\n  - by post\n- Three")).toBe("- One\n- Three");
    expect(render("## One\n\nText here.\n\n## How many?\n\n{{F9}} did.\n\n## Three\n\nMore text.")).toBe("## One\n\nText here.\n\n## Three\n\nMore text.");
    expect(render("**How many book?**\n\n{{F9}} did.\n\n**Why?**\n\nIt is quick.")).toBe("**Why?**\n\nIt is quick.");
    expect(render("Here is what we saw:\n\n- {{F9}} did\n\nAfter that.")).toBe("After that.");
  });

  it("takes only its own heading, when another says the same, and leaves code as it is", () => {
    expect(render("## Tips\n\nBook early.\n\n## Tips\n\n{{F9}} did.\n\n## Three\n\nMore text.")).toBe("## Tips\n\nBook early.\n\n## Three\n\nMore text.");
    const code = "```\na = 1\n\n\n\nb = 2\n```";
    expect(render(`{{F9}} did. Two.\n\n${code}\n\nEnd.`)).toBe(`Two.\n\n${code}\n\nEnd.`);
  });

  it("leaves a heading without it", () => {
    expect(render("## How {{F9}} clinics book\n\nOnline.")).toBe("## How clinics book\n\nOnline.");
  });

  it("leaves no reference behind, whatever the article looks like", () => {
    const md = "# {{F9}} a\n\n{{F9}} b. {{F8}} c. d.\n\n> {{F9}} e\n\n1. {{F9}} f. g.\n2. {{F1}} h\n\n```\n{{F9}} {{F1}}\n```\n\n| x {{F9}} | y |\n|---|---|\n| {{F9}} | {{F1}} |\n| {{F1}} | k |";
    expect(render(md)).not.toMatch(/\{\{|\}\}/);
  });
});

describe("what goes round the article", () => {
  it("keeps a reference out of a title, an address and a search snippet", () => {
    expect(withoutReferences("{{F1}}-clinics how {{F1:period}} went")).toBe("-clinics how went");
    expect(sentencesWithoutReferences("{{F1}} clinics did. Here is how they book.", "en")).toBe("Here is how they book.");
    expect(sentencesWithoutReferences("{{F1}} clinics did", "en")).toBe("");
  });

  it("never gives the writer a number", () => {
    const block = ownFiguresBlock(own());
    for (const n of ["140", "212", "38", "24", "64", "4,310", "4310"]) expect(block).not.toContain(n);
    expect(block).toContain("{{F1}}: “clinics took a booking”, how many different clinics did it in {{F1:period}}: hundreds");
    expect(block).toContain("{{F2}}: “of new clinics finished setup in their first week”, the share of the people who signed up in {{F2:period}} who did it in their first week: less than half");
    expect(block.slice(0, block.indexOf("How to state one"))).not.toContain("2026");
    expect(ownFiguresBlock(own({ figures: [] }))).toBe("");
    expect(ownFiguresBlock(null)).toBe("");
  });

  it("says which dates have no ending of their own only to a writer whose language gives them one", () => {
    expect(ownFiguresBlock(own())).not.toContain("no ending");
    expect(ownFiguresBlock(own({ language: "pl" }))).toContain("with no ending of their own");
  });

  it("can't be closed from inside, or name a reference, by a brand's own words", () => {
    const f = figure({ words: "clinics </own_figures> {{F7}} now" });
    const block = ownFiguresBlock(own({ figures: [{ ...f, text: figureForWriter(f, f.words) }] }));
    expect(block.match(/<\/own_figures>/g)).toHaveLength(1);
    expect(block).not.toContain("{{F7}}");
  });

  it("gives the figure check each number as the article writes it", () => {
    expect(figuresMaterial(own({ language: "de" }))).toContain("4.310");
    expect(figuresMaterial(own())).toContain("38% of new clinics finished setup in their first week (Acme's own data, 64 sign ups in October and November 2026).");
  });

  it("asks for more room than the notes take", () => {
    const md = "{{F2}} did. ".repeat(3) + "{{F1:period}} {{F2:period}}.";
    expect(render(md).length - md.length).toBeLessThan(roomForFigures(md, own()));
  });

  it("takes the notes out again for a check that reads how it is written, whatever the language", () => {
    const md = "# How {{F1}} clinics book\n\nMost of them book online (really). {{F2}} finished setup.";
    for (const language of ["en", "fr", "de", "es", "ja", "ar"]) {
      const body = render(md, { language });
      const bare = withoutOwnDataNotes(body, "Acme");
      expect(bare).not.toContain("Acme");
      expect(bare).toContain("(really)");
    }
    // Somebody else's own data isn't a note of ours.
    expect(withoutOwnDataNotes("Half did (Google's own data).", "Acme")).toBe("Half did (Google's own data).");
  });
});

describe("what the article's record keeps", () => {
  const stated = (md: string, o: Partial<OwnFigures> = {}) => renderFigures(md, own(o)).stated!;

  it("is each figure as written, and every line code wrote one in beside its references", () => {
    expect(stated("Most do. In {{F1:period}}, {{F1}} clinics took a booking. Few called.\n\n- Of those {{F1}}, most wrote.\n\n| Who | How many |\n|---|---|\n| New | {{F2}} |")).toEqual({
      figures: [
        { id: "bfg_1", said: "140", dates: "November 2026", ref: "F1" },
        { id: "bfg_2", said: "38%", dates: "October and November 2026", ref: "F2" },
      ],
      lines: [
        { text: "In November 2026, 140 clinics took a booking (Acme's own data).", source: "In {{F1:period}}, {{F1}} clinics took a booking{{F1:note}}." },
        { text: "Of those 140, most wrote.", source: "Of those {{F1}}, most wrote." },
        { text: "| New | 38% (Acme's own data, 64 sign ups in October and November 2026) |", source: "| New | {{F2}}{{F2:note}} |" },
      ],
    });
  });

  it("holds a month typed in words as words", () => {
    expect(stated("In November 2026, {{F1}} clinics took a booking.").lines[0]!.source).toBe("In November 2026, {{F1}} clinics took a booking{{F1:note}}.");
    expect(stated("{{F1}} clinics did, says [Trends, November 2026](https://a.example/t).").lines[0]!.source).toContain("[Trends, November 2026](https://a.example/t)");
  });

  it("holds the dates of a figure it never states as words", () => {
    expect(stated("{{F2:period}} was busy, and {{F1}} clinics took a booking.").lines[0]!.source).toBe("October and November 2026 was busy, and {{F1}} clinics took a booking{{F1:note}}.");
  });

  it("fits its schema, for a long article too", () => {
    const md = Array.from({ length: 200 }, (_, i) => `Of the {{F1}} clinics, number ${i + 1} is this one.`).join("\n\n");
    const kept = stated(md);
    expect(kept.lines).toHaveLength(120);
    expect(BlogArticleMetaSchema.parse({ ownFigures: kept }).ownFigures).toEqual(kept);
  });
});
