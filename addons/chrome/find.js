/**
 * Finds emails and phone numbers in what a page says. Read by cover.js, which covers them before a
 * picture is taken. It covers when unsure: a covered order number costs little, and a customer's phone
 * number in a public post can't be taken back. Dates, times, prices and the like are left alone.
 *
 * Two characters in the text say how its parts sit on the page. GLUE is where one element ends and the
 * next begins on the same line, with no space: an email goes on across it, and a number can start there.
 * A new line is where the parts only sit side by side, or one under the other: a number ends there.
 *
 * A plain script and not a module, as Chrome puts it in the page as it is. It touches nothing there.
 */
(() => {
  const GLUE = "\u2060";
  /** No email or web address is longer than this, and some pages hold very long words. */
  const LONGEST = 320;

  // ---- Emails ----

  const AROUND = /[\s<>()[\]{},;:"“”«»|@]/;
  const DOT = "\\s?(?:\\.|\\(dot\\)|\\[dot\\])\\s?";
  const NAME = "[\\p{L}\\p{N}-]{1,63}";
  // What follows a spaced "@": example.com, example (dot) com
  const SPACED_SITE = new RegExp(`${NAME}(?:${DOT}${NAME}){0,6}${DOT}\\p{L}{2,}`, "iuy");
  const SITE = new RegExp(`${NAME}(?:\\.${NAME}){0,6}\\.\\p{L}{2,}`, "iuy");
  const isSiteAt = (text, at) => {
    SITE.lastIndex = at;
    return SITE.test(text);
  };

  /** How far a word goes on from `at`, one way or the other. */
  const wordEnd = (text, at, goesOn = (char) => !AROUND.test(char)) => {
    let end = at;
    while (end < text.length && end - at < LONGEST && goesOn(text[end])) end++;
    return end;
  };
  const wordStart = (text, at, goesOn = (char) => !AROUND.test(char)) => {
    let start = at;
    while (start > 0 && at - start < LONGEST && goesOn(text[start - 1])) start--;
    return start;
  };

  function findEmails(text) {
    const found = [];
    // maya@example.com, and what is left of one that was cut short or masked: m***@exam…, @example.com
    for (const { 0: sign, index } of text.matchAll(/@|%40/gi)) {
      const after = index + sign.length;
      let [start, end] = [wordStart(text, index), wordEnd(text, after)];
      if (start < index && end === after) {
        // maya@ on one line, and example.com on the next, or a space away
        const next = after + /^\s*/.exec(text.slice(after, after + 20))[0].length;
        if (text.slice(after, next).includes("\n") || isSiteAt(text, next)) end = wordEnd(text, next);
      } else if (start === index && end > after) {
        // maya beside or above @example.com
        const last = wordStart(text, index, (char) => /\s/.test(char));
        if (text.slice(last, index).includes("\n") && /\.\p{L}{2,}/u.test(text.slice(after, end))) start = wordStart(text, last);
      }
      if (end === after) continue;
      // "@yougrow" on its own is a public name, and "@example.com" is the end of an email.
      if (start < index ? /[\p{L}\p{N}*•]/u.test(text.slice(start, index)) : /\.\p{L}{2,}/u.test(text.slice(after, end))) found.push([start, end]);
    }
    // maya @ example.com, maya (at) example.com, maya[at]example[dot]com, maya(a)example.com
    for (const { 0: sign, index } of text.matchAll(/\s{1,4}@\s{1,4}|\s?[([{<]\s?(?:at|@)\s?[)\]}>]\s?|(?<=\S)\(a\)(?=\S)/gi)) {
      const start = wordStart(text, index, (char) => /[\p{L}\p{N}._+-]/u.test(char));
      SPACED_SITE.lastIndex = index + sign.length;
      const site = start < index && SPACED_SITE.exec(text);
      if (site) found.push([start, SPACED_SITE.lastIndex]);
    }
    return found;
  }

  // ---- Phone numbers ----

  /** Characters nobody sees, GLUE among them. */
  const UNSEEN = "\\p{Cf}";
  /**
   * What is made of digits and isn't a phone number. Each stands apart from any other digits, so none can
   * take part of a phone number away: "£45 07700 900123" is looked at as one, and covered.
   */
  const YEAR = "(?:19|20)\\d{2}";
  const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
  const MONTH = "(?:0?[1-9]|1[0-2])";
  const SIGN = `${UNSEEN}*[-/.]${UNSEEN}*`;
  const dayMonth = (sign) => `(?:${DAY}${sign}${MONTH}|${MONTH}${sign}${DAY})`;
  const DAY_MONTH = dayMonth(SIGN);
  const IN_A_RANGE = dayMonth("[/.]");
  const LONG_DATE = `(?:${YEAR}${SIGN}${MONTH}${SIGN}${DAY}|${DAY_MONTH}${SIGN}${YEAR})`;
  const SHORT_DATE = `${DAY_MONTH}${SIGN}\\d{2}`;
  const SPACE = `[\\s${UNSEEN}]`;
  const STARTS_DATE = `(?<!\\d[-‑/.${UNSEEN}]{0,3})`;
  // The end of a phone number can be a possible date, so it isn't one after:
  const AREA = [
    `(?<![#\\d])\\d{3,}${SPACE}{1,3}`, // 0470 12.10.56
    `[+]\\d[\\d()\\s${UNSEEN}]{0,12}`, // +7 (4812) 12-10-56
    `[)]${SPACE}{0,3}`, // (22) 12-10-56
  ].join("|");
  // With a sign between them, only 12.10.56 and 12-10-56 are: INV-0045 · 15/12/26 is a number and a date.
  const AREA_AND_SIGN = [
    `[+]\\d[\\d()\\s${UNSEEN}]{0,12}[-–—/.·]${SPACE}{0,3}`, // +32 470 / 12.10.56
    `[(]0\\d{1,5}[)]${SPACE}{0,3}[-–—/.·]${SPACE}{0,3}`, // (0470) / 12.10.56
    `(?<![-#\\d])0\\d{2,4}${SPACE}{0,3}/${SPACE}{0,3}`, // 030 / 12.10.56
    `(?<![-#\\d])0\\d{3,4}${SPACE}{0,3}[-–—.·]${SPACE}{0,3}`, // 0470 – 12.10.56, and not Room 012 – 12.10.26
  ].join("|");
  const STARTS_SHORT = `${STARTS_DATE}(?<!${AREA})(?!(?<=${AREA_AND_SIGN})\\d{1,2}[-.])`;
  const ENDS_DATE = `(?!${UNSEEN}*(?:\\d|[-/.]${UNSEEN}*\\d))`;
  const TO = `${SPACE}?[-–—]${SPACE}?`;
  /** What can stand between two parts of one phone number. A dot in the middle or a long dash does only when it touches both, as in 4.8 · 10234 ratings it stands between two things. */
  const PARTS = `(?:[-‑/.\\s${UNSEEN}]{0,3}|[–—·•])`;
  const ALONE = `(?<!\\d${PARTS})`;
  const ALONE_TOO = `(?<!(?:\\d${PARTS}|[)+](?:[-‑.]|${SPACE}{0,3})))`;
  const ENDS = `(?!${PARTS}\\d)`;
  const AMOUNT = `(?:\\d{1,3}(?:[\\s.,'’]\\d{3})+|\\d+)(?:[.,]\\d{1,2})?(?![\\s.,'’${UNSEEN}]{0,3}\\d)`;
  const MONEY = "(?:\\p{Sc}|\\b(?:USD|EUR|GBP|AUD|CAD|NZD|JPY|INR|CHF|SEK|NOK|DKK|PLN|BRL|ZAR|AED|SGD|HKD|CNY|kr|zł|Rs)\\b)";
  const GAP = `${SPACE}{0,3}`;
  const HOUR = "(?:[01]?\\d|2[0-4])\\.[0-5]\\d";
  const NOT_A_PHONE = new RegExp(
    [
      `(?:${STARTS_DATE}${LONG_DATE}|${STARTS_SHORT}${SHORT_DATE})(?:${GAP}[-–—/,;|\\s]${GAP}(?:${LONG_DATE}|${SHORT_DATE}))*${ENDS_DATE}`, // 2026-12-15, 15/12/2026 - 19/12/2026
      `${ALONE}${IN_A_RANGE}\\.?${TO}${IN_A_RANGE}(?:\\.|${SIGN}(?:${YEAR}|\\d{2}))?${ENDS}`, // 12/15 – 12/21
      `${ALONE_TOO}${YEAR}\\s?[-–—/]\\s?(?:${YEAR}|\\d{2})${ENDS}`, // 2025 to 2026
      `(?<!\\d${UNSEEN}*)\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?(?!${UNSEEN}*\\d)`, // 14:30:12
      `${ALONE}${HOUR}${TO}${HOUR}${ENDS}`, // 09.00-17.00
      `(?:${ALONE_TOO}|${ALONE}(?<=[+]${UNSEEN}*)(?=0\\.))(?!0\\d|\\d{3,4}\\.\\d{4}(?!\\d)|[2-9]\\d{2}\\.\\d{7}(?!\\d))\\d+\\.\\d+${ENDS}`, // 51.507351, and not 555.0134, 347.1234567 or +44.7700900123
      `${ALONE_TOO}(?:0|[1-9]\\d{0,3})\\.\\d{1,3}[–—](?:0|[1-9]\\d{0,3})\\.\\d{1,3}${ENDS}`, // 10.25–12.75
      `${MONEY}${GAP}${AMOUNT}`, // £1 234 567
      `${ALONE}${AMOUNT}${GAP}${MONEY}(?!${GAP}\\d)`, // 1 234 567 kr
      `(?<!\\d[,'’\\s${UNSEEN}]{0,3})\\d{1,3}(?:[,'’\\u202f\\u2009]\\d{3})+(?:[.,]\\d+)?(?!${UNSEEN}*\\d)`, // 1,234,567
      `#${GAP}\\d+${ENDS}`, // #1234567890
    ].join("|"),
    "giu",
  );
  /** Figures on a screen that could be a phone number too, and are taken for one right after the word. */
  const FIGURE = new RegExp(
    [
      `${ALONE_TOO}[1-9]\\d{0,6}\\s?/\\s?(?:[1-9]\\d{0,3}00|[1-9]\\d{0,2}0{2,4})${ENDS}`, // 1500 / 10000
      `${ALONE_TOO}(?<!\\d ?[–—] ?)[1-9]\\d{0,5}00${TO}[1-9]\\d{0,5}00${ENDS}(?! ?[–—] ?\\d{3})`, // 1000–5000
      `${ALONE_TOO}[1-9]\\d{3}\\.\\d{4}${ENDS}`, // 1234.5678
      `${ALONE_TOO}(?:[1-9]([.\\s])\\d{3}\\1\\d{3}|[1-9]\\d\\.\\d{3}\\.\\d{3})${ENDS}`, // 1.234.567
    ].join("|"),
    "gu",
  );
  const BETWEEN = `[\\s().\\-‐‑‒–—−ー/·・•${UNSEEN}]`;
  // Not a number of something, such as INV20261215001, unless what it follows says phone. Languages that
  // put no spaces between words have a letter right before a phone number: 手机13812345678.
  const WORDS = "\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}";
  const STARTS = `(?:(?<![${WORDS}\\d_])|(?<=\\b(?:t|m|p|f|tel|ph|phone|mob|mobile?|cell|fax|wa|whatsapp|telefon|handy))|(?<=\\b(?:call|number|nummer|no|nr)|_)(?=0\\d{8}))`;
  const DIGITS = new RegExp(`(?:[+](?:${BETWEEN}{0,6}\\d)|\\((?:${BETWEEN}|[+]){0,6}\\d|${STARTS}\\d)(?:${BETWEEN}{0,6}\\d)*`, "giu");

  // Phone, and the same in the languages of a column heading or a form: Telefonnummer, Mobilnr., Nº de móvil
  const DIALS = "tel|t[eé]l|phone|telephone|mobile?|mob|cell|cellular|whatsapp|sms|telefon\\p{L}{0,3}|telefoon|tel[eé]fonos?|t[eé]l[eé]phone|tlf|m[oó]vil|celular|cellulare|handy|handphone|hotline|gsm|puhelin|τηλ|τηλέφωνο|t[aā]lrunis|sími|тел|телефон";
  const PHONE = `(?:(?<!\\p{L})(?:${DIALS})(?:[-.]?(?:phone|telefon))?(?:[-.]?(?:num(?:ber|mer|er|ero|éro)?|n[uú]mero|nr|no))?(?!\\p{L})|電話|携帯|手机|手機|电话|전화|휴대|โทร|هاتف|جوال|טלפון|נייד|[☎✆📞📱])`;
  const SAYS_PHONE = new RegExp(PHONE, "iu");
  const AFTER_PHONE = new RegExp(`${PHONE}[^\\d\\n]{0,12}$`, "iu");

  /** Pages (1 2 3 4), days in a row (30 31 1 2), sizes, and the marks along a chart (0 25 50 75) go up in even steps. */
  function evenSteps(groups) {
    if (groups.length < 3) return false;
    const numbers = groups.map(Number);
    // A month in a calendar starts again at 1: 29 30 31 1 2 3
    if (numbers.every((n, i) => !i || n - numbers[i - 1] === 1 || (n === 1 && numbers[i - 1] >= 28 && numbers[i - 1] <= 31))) return true;
    const step = numbers[1] - numbers[0];
    // 01 23 45 67 89 is how France writes a number
    return step !== 0 && !/^0\d/.test(groups[0]) && numbers.every((n, i) => !i || n - numbers[i - 1] === step) && (Math.abs(step) === 1 || groups.length >= 5 || numbers[0] === 0 || numbers.at(-1) === 0);
  }

  /** `expected` is whether this is where somebody would look for a phone number. */
  function isPhone(match, expected) {
    const plain = match.replaceAll(GLUE, " ").replace(/\p{Cf}/gu, "");
    const groups = plain.match(/\d+/g);
    const digits = groups.join("").length;
    if (digits < 7) return false;
    if (/^[+(]/.test(plain)) return true;
    // On its own, seven or eight digits is more often a count, and twenty or more is no phone or card number.
    if (groups.length === 1) return digits <= 19 && (digits >= 9 || expected || plain.startsWith("0"));
    return !evenSteps(groups);
  }

  function findPhones(text, expected) {
    const found = [];
    for (const { 0: line, index: from } of text.matchAll(/[^\n]+/g)) {
      if (!/\d/.test(line)) continue;
      const afterPhone = (at) => AFTER_PHONE.test(line.slice(Math.max(0, at - 40), at));
      const rest = line.replace(NOT_A_PHONE, (match) => "\n".repeat(match.length)).replace(FIGURE, (match, _, at) => (afterPhone(at) ? match : "\n".repeat(match.length)));
      for (const { 0: match, index } of rest.matchAll(DIGITS)) if (isPhone(match, expected || afterPhone(index))) found.push([from + index, from + index + match.length]);
    }
    return found;
  }

  // ---- Both ----

  /**
   * The same text with every digit and sign as an English keyboard has it, and as long as it was. Japanese
   * and Chinese keyboards have their own @, digits, brackets and hyphen: ０９０－１２３４－５６７８
   */
  const plainly = (said) =>
    said.replace(/﹫/g, "@").replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0)).replace(/(?!\d)\p{Nd}/gu, (char) => {
      // Every script's digits are ten in a row, from nought.
      let nought = char.codePointAt(0);
      while (/\p{Nd}/u.test(String.fromCodePoint(nought - 1))) nought--;
      return String((char.codePointAt(0) - nought) % 10) + "\u200b".repeat(char.length - 1);
    });

  /**
   * Where each email and phone number starts and ends in the text, in order and apart. `phones` is for a
   * page that says it shows phone numbers, where eight digits on their own are one.
   */
  function findPrivate(said, { phones = false } = {}) {
    const text = plainly(said);
    const found = findPhones(text, phones);
    if (/@|%40|[([{<]\s?at\s?[)\]}>]|\(a\)/i.test(text)) {
      // An email can have characters in it that nobody sees, such as a soft hyphen.
      const seen = [...text.matchAll(/\P{Cf}/gsu)].flatMap(({ 0: char, index }) => (char.length > 1 ? [index, index + 1] : [index]));
      for (const [start, end] of findEmails(seen.map((i) => text[i]).join(""))) found.push([seen[start], seen[end - 1] + 1]);
    }
    // Some digits take two characters each, and one of those is never covered without the other.
    for (const at of found) if (/[\udc00-\udfff]/.test(said[at[1]] ?? "")) at[1]++;
    found.sort(([a], [b]) => a - b);
    return found.reduce((apart, [start, end]) => {
      const last = apart.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else apart.push([start, end]);
      return apart;
    }, []);
  }

  /** The same words with each one taken out. For the page's title, which goes with its picture. */
  function withoutPrivate(text) {
    let out = "";
    let from = 0;
    for (const [start, end] of findPrivate(text, { phones: true })) {
      out += `${text.slice(from, start)}…`;
      from = end;
    }
    return (out + text.slice(from)).trim();
  }

  globalThis.yougrowFind = { findPrivate, withoutPrivate, saysPhone: (text) => SAYS_PHONE.test(text), GLUE };
})();
