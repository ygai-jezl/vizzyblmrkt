/**
 * Finds emails and phone numbers in what a page says. Read by cover.js, which covers them before a
 * picture is taken. It covers when unsure: a covered order number costs little, and a customer's phone
 * number in a public post can't be taken back. Dates, times, prices and the like are left alone.
 *
 * A plain script and not a module, as Chrome puts it in the page as it is. It touches nothing there.
 */
(() => {
  /** Characters nobody sees, such as a soft hyphen, that can sit inside either. */
  const UNSEEN = "\\p{Cf}";
  const AROUND = `\\s<>()[\\]{},;:"“”«»|`;

  // maya@example.com, and what is left of one that was cut short or masked: m***@exam…, @example.com
  const EMAIL = new RegExp(`[^@${AROUND}]*(?:@|%40)[^@${AROUND}]+`, "giu");
  // maya @ example.com, maya (at) example.com, maya[at]example[dot]com
  const DOT = "\\s?(?:\\.|\\(dot\\)|\\[dot\\])\\s?";
  const SPACED_EMAIL = new RegExp(`[\\p{L}\\p{N}._+-]+(?:\\s@\\s|\\s?(?:\\(at\\)|\\[at\\])\\s?)[\\p{L}\\p{N}-]+(?:${DOT}[\\p{L}\\p{N}-]+)*${DOT}\\p{L}{2,}`, "giu");

  /**
   * What is made of digits and isn't a phone number. Each stands apart from any other digits, so none can
   * take part of a phone number away: "£45 07700 900123" is looked at as one, and covered.
   */
  const N = "\\p{Nd}";
  const DAY = `${N}{1,2}`;
  const YEAR = `(?:19|20)${N}{2}`;
  const ALONE = `(?<!${N}[-/.\\s]?)`;
  const ENDS = `(?!${N}|[-/.]${N})`;
  const AMOUNT = `(?:${N}{1,3}(?:[\\s.,'’]${N}{3})+|${N}+)(?:[.,]${N}{1,2})?(?!${N}|[\\s.,'’]${N})`;
  const MONEY = "(?:\\p{Sc}|\\b(?:USD|EUR|GBP|AUD|CAD|NZD|JPY|INR|CHF|SEK|NOK|DKK|PLN|BRL|ZAR|AED|SGD|HKD|CNY|kr|zł|Rs)\\b)";
  const NOT_A_PHONE = new RegExp(
    [
      `(?<!${N}[-/.]?)${YEAR}[-/.]${DAY}[-/.]${DAY}${ENDS}`, // 2026-12-15
      `(?<!${N}[-/.]?)${DAY}[-/.]${DAY}[-/.](?:${YEAR}|${N}{2})${ENDS}`, // 15/12/2026
      `${ALONE}${YEAR}\\s?[-–—/]\\s?(?:${YEAR}|${N}{2})(?![-/.\\s]?${N})`, // 2025 to 2026
      `(?<!${N})${DAY}:${N}{2}(?::${N}{2})?(?:\\.${N}+)?`, // 14:30:12
      `(?<![${N}.])${N}{1,3}(?:\\.${N}{1,3}){3}(?![${N}.])`, // 192.0.2.10
      `${ALONE}(?!0${N}|${N}{3}\\.${N}{4}(?!${N}))${N}+\\.${N}+(?![-.\\s]?${N})`, // 51.507351, and not 555.0134
      `${MONEY}\\s?${AMOUNT}`, // £1 234 567
      `${ALONE}${AMOUNT}\\s?${MONEY}(?!\\s?${N})`, // 1 234 567 kr
      `(?<!${N}[,'’\\s]?)${N}{1,3}(?:[,'’\\u202f\\u2009]${N}{3})+(?:[.,]${N}+)?(?!${N})`, // 1,234,567
      `#\\s?${N}+(?![-/.\\s]?${N})`, // #1234567890
    ].join("|"),
    "giu",
  );
  const BETWEEN = `[\\s().\\-‐‑‒–—/·•${UNSEEN}]`;
  // Not a number of something, such as INV20261215001, unless what it follows says phone.
  const STARTS = `(?:(?<![\\p{L}${N}_])|(?<=\\b(?:t|m|p|f|tel|ph|phone|mob|mobile|cell|fax|wa|whatsapp)))`;
  const DIGITS = new RegExp(`(?:[+＋](?:${BETWEEN}*${N})|\\((?:${BETWEEN}|[+＋])*${N}|${STARTS}${N})(?:${BETWEEN}{0,4}${N})*`, "giu");

  /** Pages (1 2 3 4), days in a row (10 11 12), sizes, and the marks along a chart (0 25 50 75) go up in even steps. */
  function evenSteps(groups) {
    if (groups.length < 3) return false;
    const numbers = groups.map(Number);
    const step = numbers[1] - numbers[0];
    return step !== 0 && numbers.every((n, i) => !i || n - numbers[i - 1] === step) && (Math.abs(step) === 1 || groups.length >= 5 || numbers[0] === 0 || numbers.at(-1) === 0);
  }

  function isPhone(text) {
    const plain = text.replace(/\p{Cf}/gu, "");
    const groups = plain.match(/\p{Nd}+/gu);
    const digits = groups.join("").length;
    if (digits < 7) return false;
    if (/^[+＋(]/.test(plain)) return true;
    // On its own, seven or eight digits is more often a count, and twenty or more is no phone or card number.
    if (groups.length === 1) return digits <= 19 && (digits >= 9 || /^[0٠۰०]/.test(plain));
    return !evenSteps(groups);
  }

  /** Where each email and phone number starts and ends in the text, in order and apart. */
  function findPrivate(text) {
    const found = [];
    const add = (start, length) => found.push([start, start + length]);
    for (const { 0: match, index } of text.matchAll(EMAIL)) {
      const at = match.search(/@|%40/i);
      // "@yougrow" on its own is a public name, and "@example.com" is the end of an email.
      if (at > 0 ? /[\p{L}\p{N}*•]/u.test(match.slice(0, at)) : /\.\p{L}{2,}/u.test(match)) add(index, match.length);
    }
    for (const { 0: match, index } of text.matchAll(SPACED_EMAIL)) add(index, match.length);
    const rest = text.replace(NOT_A_PHONE, (match) => "\n".repeat(match.length));
    for (const line of rest.matchAll(/[^\n]+/g)) for (const { 0: match, index } of line[0].matchAll(DIGITS)) if (isPhone(match)) add(line.index + index, match.length);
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
    for (const [start, end] of findPrivate(text)) {
      out += `${text.slice(from, start)}…`;
      from = end;
    }
    return (out + text.slice(from)).trim();
  }

  globalThis.yougrowFind = { findPrivate, withoutPrivate };
})();
