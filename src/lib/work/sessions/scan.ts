/**
 * The scan a coding session's words go through before Work keeps them (K's Work slice, decision
 * S11): transcript lines, compaction summaries and session notes. It runs twice: on the person's
 * computer in the hook, before anything leaves it, and again here on the server, before anything
 * is kept. Both sides hold this same table: sdk/node/src/workHook/scan.ts keeps a copy, and the
 * made up vectors in sdk/node/test/scan-vectors.ts hold both to the same answers.
 *
 * What it finds is replaced with a label and the rest of the line is kept:
 * - private key blocks: [removed: private key];
 * - Work keys and tokens of known shapes (GitHub, Google API keys and access tokens, AWS key ids,
 *   Slack, Stripe, npm, OpenAI and Anthropic keys, JSON web tokens): [removed: API key] or
 *   [removed: token];
 * - Authorization and X-Api-Key header values, and passwords in URLs: [removed: password];
 * - values given to names that end in KEY, SECRET, TOKEN or PASSWORD, when the value looks
 *   random: [removed: secret];
 * - email addresses, except at example.com, example.org, example.net, .example, .test and
 *   .invalid: [removed: email address];
 * - phone numbers written with + or tel:, card numbers that pass the Luhn check, and IBANs that pass
 *   theirs: [removed: phone number], [removed: card number], [removed: bank account];
 * - images written into text as data addresses: [removed: image].
 * A tool result that read a secret file is replaced whole, by the line reader
 * (src/lib/work/sessions/lines.ts), with [removed: contents of .env.local].
 *
 * Honest limit: it finds the shapes it knows. A secret of a new shape, a person's name or a postal
 * address can still get through, which is why transcripts are off until an owner turns them on.
 *
 * No imports, so the hook's copy is the same file. Every pattern is anchored to the start of a word
 * so a long run of letters never makes it look back over itself.
 */

/** The version of this table. A part says which one scanned it; the server refuses older ones. */
export const SCAN_VERSION = 1;
/** The oldest scan version the server takes a part from. */
export const SCAN_VERSION_MIN = 1;

export const REMOVED_KINDS = ["private_key", "api_key", "token", "password", "secret", "secret_file", "email", "phone", "card", "bank_account", "image"] as const;
export type RemovedKind = (typeof REMOVED_KINDS)[number];
export type RemovedCounts = Partial<Record<RemovedKind, number>>;

/** What each label says. A secret file's label names the file instead. */
export const REMOVED_WORDS: Record<Exclude<RemovedKind, "secret_file">, string> = {
  private_key: "private key",
  api_key: "API key",
  token: "token",
  password: "password",
  secret: "secret",
  email: "email address",
  phone: "phone number",
  card: "card number",
  bank_account: "bank account",
  image: "image",
};

/** The label a removal leaves: "[removed: API key]", or "[removed: contents of .env.local]" for a secret file. */
export function removedLabel(kind: RemovedKind, file?: string): string {
  if (kind === "secret_file") return `[removed: contents of ${file ?? "a secret file"}]`;
  return `[removed: ${REMOVED_WORDS[kind]}]`;
}

/** Counts added together. */
export function addRemoved(a: RemovedCounts, b: RemovedCounts): RemovedCounts {
  const out: RemovedCounts = { ...a };
  for (const k of REMOVED_KINDS) if (b[k]) out[k] = (out[k] ?? 0) + b[k]!;
  return out;
}

/** How many things the counts name. */
export function removedTotal(c: RemovedCounts): number {
  return REMOVED_KINDS.reduce((n, k) => n + (c[k] ?? 0), 0);
}

// --- Checks a pattern's match must also pass ---------------------------------------------------

/** The Luhn check card numbers carry. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (d < 0 || d > 9) return false;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** A card number's first digits, for the networks that issue cards. */
const CARD_PREFIX = /^(?:4|5[1-5]|2[2-7]|3[47]|3[068]|35|6011|65|64[4-9]|62)/;

/** The IBAN check: the country and check digits moved to the end, as a number, leave 1 after dividing by 97. */
export function passesIban(iban: string): boolean {
  const s = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const part = code >= 65 ? String(code - 55) : ch;
    for (const d of part) rest = (rest * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rest === 1;
}

/** Bits a character, over the value's own characters. */
function entropy(v: string): number {
  const seen = new Map<string, number>();
  for (const ch of v) seen.set(ch, (seen.get(ch) ?? 0) + 1);
  let e = 0;
  for (const n of seen.values()) {
    const p = n / v.length;
    e -= p * Math.log2(p);
  }
  return e;
}

/** A value that names something else (an environment variable, a function, a placeholder), never a secret itself. */
const REFERENCE = /^(?:\$|%|\{|\[|<|process\.env|import\.meta|os\.environ|env\.|getenv|this\.|self\.|secrets\.|vars\.|true$|false$|null$|undefined$|none$|string$|number$|boolean$)/i;
const PLACEHOLDER = /(?:x{4,}|\*{3,}|\.{3}|your[_-]|changeme|example|placeholder|redacted|removed|dummy|sample|fake[_-]?|test[_-]?(?:key|token|secret))/i;

/**
 * Whether a value given to a key, secret, token or password name looks random: long enough, more
 * than one kind of character, and not a word, a reference or a placeholder. A password may be
 * shorter than a key.
 */
export function looksRandom(v: string, o: { password: boolean }): boolean {
  if (REFERENCE.test(v) || PLACEHOLDER.test(v)) return false;
  const min = o.password ? 8 : 12;
  if (v.length < min) return false;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
  if (kinds < 2) return false;
  // An identifier such as someFunctionName or SOME_CONSTANT reads as words, not as a secret.
  if (!/\d/.test(v) && /^[A-Za-z]+(?:[_-][A-Za-z]+)*$/.test(v)) return false;
  return entropy(v) >= (o.password ? 2.5 : 3);
}

// --- Email addresses ----------------------------------------------------------------------------

/** Domains made for examples and tests: addresses there are kept. */
function exampleDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return /(?:^|\.)example\.(?:com|org|net)$/.test(d) || /\.(?:example|test|invalid)$/.test(d) || d === "example" || d === "test" || d === "invalid";
}

// --- The table ------------------------------------------------------------------------------------

interface Rule {
  kind: RemovedKind;
  re: RegExp;
  /** The replacement for one match, or null to keep it. Default: the whole match becomes the label. */
  replace?: (m: RegExpExecArray) => string | null;
}

const W = "(?<![A-Za-z0-9_])";
const E = "(?![A-Za-z0-9_])";

/** In this order: what has a sure shape first, then names and values, then personal details. */
const RULES: readonly Rule[] = [
  // Private key blocks, whole, to their END line (or to the end of the text when it is cut).
  { kind: "private_key", re: /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END \1PRIVATE KEY(?: BLOCK)?-----|$)/g },
  // A Work key's shape: ygw_, its id, its secret and its checksum.
  { kind: "api_key", re: new RegExp(`${W}ygw_[a-z2-7]{20}_[A-Za-z0-9_-]{49}(?![A-Za-z0-9_-])`, "g") },
  // A Sign in with YouGrow token (website builder 9): yga_ to call with, ygr_ to refresh, as
  // SIGN_IN_TOKEN_SCAN_PATTERN in src/lib/oauth/types.ts says.
  { kind: "token", re: new RegExp(`${W}yg[ar]_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}(?![A-Za-z0-9_-])`, "g") },
  // GitHub tokens.
  { kind: "token", re: new RegExp(`${W}(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})${E}`, "g") },
  // Google API keys and access tokens.
  { kind: "api_key", re: new RegExp(`${W}AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])`, "g") },
  { kind: "token", re: new RegExp(`${W}ya29\\.[0-9A-Za-z_-]{20,}`, "g") },
  // AWS access key ids.
  { kind: "api_key", re: /(?<![A-Z0-9])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Z0-9])/g },
  // Slack tokens.
  { kind: "token", re: new RegExp(`${W}(?:xox[abposr]-[0-9A-Za-z-]{10,}|xapp-\\d-[0-9A-Za-z-]{10,})`, "g") },
  // Stripe secret and restricted keys, and webhook signing secrets.
  { kind: "api_key", re: new RegExp(`${W}(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{10,}${E}`, "g") },
  { kind: "secret", re: new RegExp(`${W}whsec_[0-9A-Za-z]{16,}${E}`, "g") },
  // npm tokens.
  { kind: "token", re: new RegExp(`${W}npm_[A-Za-z0-9]{36}${E}`, "g") },
  // Anthropic keys, then OpenAI keys (which must hold a digit, so a long name with dashes stays).
  { kind: "api_key", re: new RegExp(`${W}sk-ant-[A-Za-z0-9_-]{20,}`, "g") },
  { kind: "api_key", re: new RegExp(`${W}sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}`, "g"), replace: (m) => (/\d/.test(m[0]) ? removedLabel("api_key") : null) },
  // JSON web tokens.
  { kind: "token", re: new RegExp(`${W}eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}`, "g") },
  // Authorization and API key header values: the header and its scheme stay.
  {
    kind: "password",
    re: /(?<![A-Za-z0-9_-])((?:proxy-)?authorization|x-api-key|api-key|x-auth-token)(["']?\s*[:=]\s*["']?)((?:bearer|basic|token|bot)\s+)?([^\s"',;]+)/gi,
    replace: (m) => (m[4]!.startsWith("[removed") || REFERENCE.test(m[4]!) ? null : `${m[1]}${m[2]}${m[3] ?? ""}${removedLabel("password")}`),
  },
  // A password in an address: scheme://user:password@host.
  {
    kind: "password",
    re: /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>]{1,200}:)([^\s@/"'<>]{1,200})(@)/gi,
    replace: (m) => (REFERENCE.test(m[2]!) || m[2]!.startsWith("[removed") ? null : `${m[1]}${removedLabel("password")}${m[3]}`),
  },
  // A value given to a name that ends in key, secret, token or password, when it looks random.
  {
    kind: "secret",
    re: /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,60}?(key|secret|token|password|passwd|pwd)s?["']?\s*(?:=>|:|=)\s*["']?)([^\s"'`,;()[\]{}<>]{1,400})/gi,
    replace: (m) => (m[3]!.startsWith("[removed") || !looksRandom(m[3]!, { password: /^p/i.test(m[2]!) }) ? null : `${m[1]}${removedLabel("secret")}`),
  },
  // Images written into text.
  { kind: "image", re: /data:image\/[a-z0-9.+-]{1,30};base64,[A-Za-z0-9+/=]{16,}/gi },
  // Email addresses, but example and test domains, and git's own ssh user (git@host:owner/repo).
  {
    kind: "email",
    re: /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]{1,64})@((?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24})(?![A-Za-z0-9-])/g,
    replace: (m) => (exampleDomain(m[2]!) || m[1]!.toLowerCase() === "git" ? null : removedLabel("email")),
  },
  // Phone numbers written with + or tel:, 8 to 15 digits.
  {
    kind: "phone",
    re: /(?:tel:|(?<![\w+])\+)(\d[\d ().-]{5,22}\d)(?!\d)/gi,
    replace: (m) => {
      const digits = m[1]!.replace(/\D/g, "");
      return digits.length >= 8 && digits.length <= 15 ? removedLabel("phone") : null;
    },
  },
  // Card numbers: 13 to 19 digits, in groups or not, from a card network, that pass the Luhn check.
  {
    kind: "card",
    re: /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g,
    replace: (m) => {
      const digits = m[0].replace(/\D/g, "");
      return digits.length >= 13 && digits.length <= 19 && CARD_PREFIX.test(digits) && passesLuhn(digits) ? removedLabel("card") : null;
    },
  },
  // IBANs, in groups of four or not, that pass their check.
  {
    kind: "bank_account",
    re: /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g,
    replace: (m) => (passesIban(m[0]) ? removedLabel("bank_account") : null),
  },
];

export interface ScanResult {
  text: string;
  removed: RemovedCounts;
}

/** One text through the table: every match replaced with its label, and how many of each. */
export function scanText(text: string): ScanResult {
  const removed: RemovedCounts = {};
  if (!text) return { text, removed };
  let out = text;
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    // A quick look first: most text holds nothing, and most rules find nothing.
    if (!rule.re.test(out)) continue;
    rule.re.lastIndex = 0;
    out = out.replace(rule.re, (...args) => {
      const groups = args.slice(0, -2) as string[];
      const match = Object.assign([...groups], { index: args[args.length - 2] as number, input: out }) as unknown as RegExpExecArray;
      const next = rule.replace ? rule.replace(match) : removedLabel(rule.kind);
      if (next === null) return groups[0]!;
      removed[rule.kind] = (removed[rule.kind] ?? 0) + 1;
      return next;
    });
  }
  return { text: out, removed };
}

/** The labels a text already holds, by kind: what the hook removed before it sent the text. */
export function labelsIn(text: string): RemovedCounts {
  const out: RemovedCounts = {};
  if (!text.includes("[removed: ")) return out;
  const byWords = new Map<string, RemovedKind>(Object.entries(REMOVED_WORDS).map(([k, v]) => [v, k as RemovedKind]));
  for (const m of text.matchAll(/\[removed: (contents of [^\]\n]{1,200}|[a-zA-Z ]{1,40})\]/g)) {
    const words = m[1]!;
    const kind = words.startsWith("contents of ") ? "secret_file" : byWords.get(words);
    if (kind) out[kind] = (out[kind] ?? 0) + 1;
  }
  return out;
}

// --- Secret files --------------------------------------------------------------------------------

/**
 * Whether a file is one whose contents are secret: `.env` files other than `.env.example`, `.pem`,
 * `.key`, `.p12` and `.pfx` files, `id_rsa` and the other ssh keys, `credentials*.json`, service
 * account files, `.npmrc`, `.netrc` and `.pypirc`: the same kind of list a repo's own Claude Code
 * settings deny reading. Answers the file's own name, or null.
 */
export function secretFileName(path: string): string | null {
  const name = path.split(/[\\/]/).pop() ?? "";
  if (!name) return null;
  const n = name.toLowerCase();
  if (n === ".env" || (n.startsWith(".env.") && n !== ".env.example")) return name;
  if (/\.(?:pem|key|p12|pfx)$/.test(n)) return name;
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)/.test(n) && !n.endsWith(".pub")) return name;
  if (/^credentials.*\.json$/.test(n) || /service[-_]?account.*\.json$/.test(n)) return name;
  if (n === ".npmrc" || n === ".netrc" || n === ".pypirc") return name;
  return null;
}

/** The secret file a tool call reads, by its name and input: Read and Grep by their path, Bash by any path its command names. */
export function secretFileOfCall(tool: string, input: unknown): string | null {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const paths: string[] = [];
  for (const k of ["file_path", "path", "notebook_path"]) if (typeof o[k] === "string") paths.push(o[k] as string);
  if (tool === "Bash" && typeof o.command === "string") paths.push(...o.command.split(/[\s'"`;|&<>()=]+/).filter(Boolean));
  for (const p of paths) {
    const hit = secretFileName(p);
    if (hit) return hit;
  }
  return null;
}
