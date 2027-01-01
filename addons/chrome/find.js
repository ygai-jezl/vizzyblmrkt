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
        // maya@ on one line, and example.com on the next
        const next = after + /^\s*/.exec(text.slice(after, after + 20))[0].length;
        if (text.slice(after, next).includes("\n")) end = wordEnd(text, next);
      } else if (start === index && end > after) {
        // maya beside or above @example.com
        const last = wordStart(text, index, (char) => /\s/.test(char));
        if (text.slice(last, index).includes("\n") && /\.\p{L}{2,}/u.test(text.slice(after, end))) start = wordStart(text, last);
      }
      if (end === after) continue;
      // "@yougrow" on its own is a public name, and "@example.com" is the end of an email.
      if (start < index ? /[\p{L}\p{N}*•]/u.test(text.slice(start, index)) : /\.\p{L}{2,}/u.test(text.slice(after, end))) found.push([start, end]);
    }
    // maya @ example.com, maya (at) example.com, maya[at]example[dot]com
    for (const { 0: sign, index } of text.matchAll(/\s@\s|\s?(?:\(at\)|\[at\])\s?/gi)) {
      const start = wordStart(text, index, (char) => /[\p{L}\p{N}._+-]/u.test(char));
      SPACED_SITE.lastIndex = index + sign.length;
      const site = start < index && SPACED_SITE.exec(text);
      if (site) found.push([start, SPACED_SITE.lastIndex]);
    }
    return found;
  }

  // ---- Phone numbers ----

  const N = "\\p{Nd}";
  /** Characters nobody sees, GLUE among them. */
  const UNSEEN = "\\p{Cf}";
  /**
   * What is made of digits and isn't a phone number. Each stands apart from any other digits, so none can
   * take part of a phone number away: "£45 07700 900123" is looked at as one, and covered.
   */
  const DAY = `${N}{1,2}`;
  const YEAR = `(?:19|20)${N}{2}`;
  const SIGN = `${UNSEEN}*[-/.]${UNSEEN}*`;
  const ALONE = `(?<!${N}[-/.\\s${UNSEEN}]{0,3})`;
  const STARTS_DATE = `(?<!${N}[-/.${UNSEEN}]{0,3})`;
  const ENDS_DATE = `(?!${UNSEEN}*(?:${N}|[-/.]${UNSEEN}*${N}))`;
  const ENDS = `(?![-/.\\s${UNSEEN}]{0,3}${N})`;
  const AMOUNT = `(?:${N}{1,3}(?:[\\s.,'’]${N}{3})+|${N}+)(?:[.,]${N}{1,2})?(?![\\s.,'’${UNSEEN}]{0,3}${N})`;
  const MONEY = "(?:\\p{Sc}|\\b(?:USD|EUR|GBP|AUD|CAD|NZD|JPY|INR|CHF|SEK|NOK|DKK|PLN|BRL|ZAR|AED|SGD|HKD|CNY|kr|zł|Rs)\\b)";
  const GAP = `[\\s${UNSEEN}]{0,3}`;
  const NOT_A_PHONE = new RegExp(
    [
      `${STARTS_DATE}${YEAR}${SIGN}${DAY}${SIGN}${DAY}${ENDS_DATE}`, // 2026-12-15
      `${STARTS_DATE}${DAY}${SIGN}${DAY}${SIGN}(?:${YEAR}|${N}{2})${ENDS_DATE}`, // 15/12/2026
      `${ALONE}${YEAR}\\s?[-–—/]\\s?(?:${YEAR}|${N}{2})${ENDS}`, // 2025 to 2026
      `(?<!${N}${UNSEEN}*)${DAY}:${N}{2}(?::${N}{2})?(?:\\.${N}+)?(?!${UNSEEN}*${N})`, // 14:30:12
      `${ALONE}(?!0${N}|${N}{3}\\.${N}{4}(?!${N}))${N}+\\.${N}+${ENDS}`, // 51.507351, and not 555.0134
      `${MONEY}${GAP}${AMOUNT}`, // £1 234 567
      `${ALONE}${AMOUNT}${GAP}${MONEY}(?!${GAP}${N})`, // 1 234 567 kr
      `(?<!${N}[,'’\\s${UNSEEN}]{0,3})${N}{1,3}(?:[,'’\\u202f\\u2009]${N}{3})+(?:[.,]${N}+)?(?!${UNSEEN}*${N})`, // 1,234,567
      `#${GAP}${N}+${ENDS}`, // #1234567890
    ].join("|"),
    "giu",
  );
  const BETWEEN = `[\\s().\\-‐‑‒–—−ー/·•${UNSEEN}]`;
  // Not a number of something, such as INV20261215001, unless what it follows says phone. Languages that
  // put no spaces between words have a letter right before a phone number: 手机13812345678.
  const WORDS = "\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}";
  const STARTS = `(?:(?<![${WORDS}${N}_])|(?<=\\b(?:t|m|p|f|tel|ph|phone|mob|mobile|cell|fax|wa|whatsapp)))`;
  const DIGITS = new RegExp(`(?:[+](?:${BETWEEN}{0,6}${N})|\\((?:${BETWEEN}|[+]){0,6}${N}|${STARTS}${N})(?:${BETWEEN}{0,6}${N})*`, "giu");

  const PHONE = "(?:(?<!\\p{L})(?:tel|t[eé]l|phone|telephone|mobile|mob|cell|whatsapp|sms|telefon|telefoon|telefone|tel[eé]fono|t[eé]l[eé]phone|tlf|mobil|m[oó]vil|celular|cellulare|handy|gsm|puhelin|тел|телефон)(?!\\p{L})|電話|携帯|手机|手機|电话|전화|휴대|โทร|هاتف|جوال|טלפון|נייד|[☎✆📞📱])";
  const SAYS_PHONE = new RegExp(PHONE, "iu");
  const AFTER_PHONE = new RegExp(`${PHONE}[^${N}\\n]{0,12}$`, "iu");

  /** Pages (1 2 3 4), days in a row (10 11 12), sizes, and the marks along a chart (0 25 50 75) go up in even steps. */
  function evenSteps(groups) {
    if (groups.length < 3) return false;
    const numbers = groups.map(Number);
    const step = numbers[1] - numbers[0];
    return step !== 0 && numbers.every((n, i) => !i || n - numbers[i - 1] === step) && (Math.abs(step) === 1 || groups.length >= 5 || numbers[0] === 0 || numbers.at(-1) === 0);
  }

  /** `expected` is whether this is where somebody would look for a phone number. */
  function isPhone(match, expected) {
    const plain = match.replaceAll(GLUE, " ").replace(/\p{Cf}/gu, "");
    const groups = plain.match(/\p{Nd}+/gu);
    const digits = groups.join("").length;
    if (digits < 7) return false;
    if (/^[+(]/.test(plain)) return true;
    // On its own, seven or eight digits is more often a count, and twenty or more is no phone or card number.
    if (groups.length === 1) return digits <= 19 && (digits >= 9 || expected || /^[0٠۰०]/.test(plain));
    return !evenSteps(groups);
  }

  function findPhones(text, expected) {
    const found = [];
    for (const { 0: line, index: from } of text.matchAll(/[^\n]+/g)) {
      if (!/\p{Nd}/u.test(line)) continue;
      const rest = line.replace(NOT_A_PHONE, (match) => "\n".repeat(match.length));
      for (const { 0: match, index } of rest.matchAll(DIGITS)) if (isPhone(match, expected || AFTER_PHONE.test(line.slice(Math.max(0, index - 40), index)))) found.push([from + index, from + index + match.length]);
    }
    return found;
  }

  // ---- Both ----

  /**
   * Where each email and phone number starts and ends in the text, in order and apart. `phones` is for a
   * page that says it shows phone numbers, where eight digits on their own are one.
   */
  function findPrivate(said, { phones = false } = {}) {
    // Japanese and Chinese keyboards have their own @, digits, brackets and hyphen: ０９０－１２３４－５６７８
    const text = said.replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
    const found = findPhones(text, phones);
    if (/@|%40|[([]at[)\]]/i.test(text)) {
      // An email can have characters in it that nobody sees, such as a soft hyphen.
      const seen = [...text.matchAll(/\P{Cf}/gsu)].flatMap(({ 0: char, index }) => (char.length > 1 ? [index, index + 1] : [index]));
      for (const [start, end] of findEmails(seen.map((i) => text[i]).join(""))) found.push([seen[start], seen[end - 1] + 1]);
    }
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
