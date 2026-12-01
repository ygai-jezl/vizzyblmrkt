/**
 * Made up vectors for the scan coding sessions go through (K's Work slice, decision S11), shared by
 * the app's scan (src/lib/work/sessions/scan.ts) and the hook's copy in this SDK, so both remove
 * the same things in the same way.
 *
 * Every secret here is made up and built from parts in code, so the repo's own secret scanning
 * never sees a whole token in a file. Addresses are at example domains or made up businesses
 * (Hearth Bakery, Lumen); numbers are the standard test card and bank numbers. No imports.
 */

/** A string of `n` characters from a made up alphabet, the same every time. */
export function madeUp(n: number, alphabet = "aB3dE5gH7jK9mN2pQ4sT6vW8yZ0"): string {
  let out = "";
  for (let i = 0; i < n; i++) out += alphabet[(i * 7 + 3) % alphabet.length];
  return out;
}

export const MADE_UP = {
  workKey: ["ygw", "_", "a".repeat(20), "_", madeUp(43), "c1d2e3"].join(""),
  github: ["gh", "p_", madeUp(36, "A1b2C3d4E5f6G7h8")].join(""),
  googleKey: ["AI", "za", "Sy", madeUp(33, "0a1b2c3d4e5f6g7h8i9")].join(""),
  googleToken: ["ya", "29.", madeUp(24, "a0B1c2D3e4F5")].join(""),
  aws: ["AK", "IA", madeUp(16, "ABCDEFGHIJKLMNOP234567")].join(""),
  slack: ["xo", "xb-", "1234567890", "-", madeUp(12, "abcdefghij")].join(""),
  stripe: ["sk", "_live_", madeUp(24, "abcDEF123456")].join(""),
  npm: ["np", "m_", madeUp(36, "abcDEF123456ghij")].join(""),
  openai: ["sk-", "proj-", madeUp(24, "abc123DEF456")].join(""),
  anthropic: ["sk-", "ant-", "api03-", madeUp(24, "abcDEF123456ghij")].join(""),
  jwt: ["ey", "JhbGciOiJIUzI1NiJ9", ".", "ey", "JzdWIiOiIxMjM0In0", ".", madeUp(16, "abcDEF123456")].join(""),
  bearer: ["q8Zt", "Lm3Kx9Pw2Rv7"].join(""),
  apiHeader: ["k3y", "Val9uE2x"].join(""),
  dbPassword: ["s3cr", "etPass"].join(""),
  envSecret: ["Zx9", "Kq2Lm8Np4Rt6"].join(""),
  jsonKey: ["Tq7", "Wm2Xc9Vb4Nz1"].join(""),
  privateKey: ["-----BEGIN ", "PRIVATE KEY-----\n", "MIIEv", madeUp(40, "QRSTUVWXYZabcdef0123"), "\n-----END ", "PRIVATE KEY-----"].join(""),
  image: ["data:image/png;base64,", "iVBORw0KGgo", "AAAANSUhEUgAA", madeUp(20, "ABCDEFabcdef0123")].join(""),
} as const;

export interface ScanVector {
  name: string;
  input: string;
  output: string;
  /** What was removed, by kind, as the scan counts it. */
  removed: Record<string, number>;
}

const M = MADE_UP;

export const SCAN_VECTORS: readonly ScanVector[] = [
  { name: "a clean line is untouched", input: "Read the checkout route and the shop's settings first.", output: "Read the checkout route and the shop's settings first.", removed: {} },
  { name: "a private key block", input: `key:\n${M.privateKey}\nend`, output: "key:\n[removed: private key]\nend", removed: { private_key: 1 } },
  { name: "a Work key", input: `export YOUGROW_WORK_KEY=${M.workKey}`, output: "export YOUGROW_WORK_KEY=[removed: API key]", removed: { api_key: 1 } },
  { name: "a GitHub token", input: `token ${M.github} here`, output: "token [removed: token] here", removed: { token: 1 } },
  { name: "a Google API key", input: `maps ${M.googleKey}`, output: "maps [removed: API key]", removed: { api_key: 1 } },
  { name: "a Google access token", input: `got ${M.googleToken}`, output: "got [removed: token]", removed: { token: 1 } },
  { name: "an AWS key id", input: `id ${M.aws} ok`, output: "id [removed: API key] ok", removed: { api_key: 1 } },
  { name: "a Slack token", input: `slack ${M.slack}`, output: "slack [removed: token]", removed: { token: 1 } },
  { name: "a Stripe key", input: `stripe ${M.stripe}`, output: "stripe [removed: API key]", removed: { api_key: 1 } },
  { name: "an npm token", input: `npm ${M.npm}`, output: "npm [removed: token]", removed: { token: 1 } },
  { name: "an OpenAI key", input: `openai ${M.openai}`, output: "openai [removed: API key]", removed: { api_key: 1 } },
  { name: "an Anthropic key", input: `anthropic ${M.anthropic}`, output: "anthropic [removed: API key]", removed: { api_key: 1 } },
  { name: "a JSON web token", input: `jwt ${M.jwt}`, output: "jwt [removed: token]", removed: { token: 1 } },
  {
    name: "an Authorization header keeps its scheme",
    input: `curl -s https://api.payments.example/v1/shop -H "Authorization: Bearer ${M.bearer}"`,
    output: 'curl -s https://api.payments.example/v1/shop -H "Authorization: Bearer [removed: password]"',
    removed: { password: 1 },
  },
  { name: "an X-Api-Key header", input: `X-Api-Key: ${M.apiHeader}`, output: "X-Api-Key: [removed: password]", removed: { password: 1 } },
  { name: "a header naming a variable is kept", input: 'curl -H "Authorization: Bearer $YOUGROW_WORK_KEY"', output: 'curl -H "Authorization: Bearer $YOUGROW_WORK_KEY"', removed: {} },
  { name: "a password in an address", input: `postgres://admin:${M.dbPassword}@db.example.com/app`, output: "postgres://admin:[removed: password]@db.example.com/app", removed: { password: 1 } },
  { name: "a key set on an .env line", input: `STRIPE_SECRET=${M.envSecret}`, output: "STRIPE_SECRET=[removed: secret]", removed: { secret: 1 } },
  { name: "a key in JSON", input: `{"apiKey": "${M.jsonKey}"}`, output: '{"apiKey": "[removed: secret]"}', removed: { secret: 1 } },
  { name: "a key read from the environment is kept", input: "const apiKey = process.env.PAYMENTS_API_KEY;", output: "const apiKey = process.env.PAYMENTS_API_KEY;", removed: {} },
  { name: "a word given to a token name is kept", input: "const token = await getToken();", output: "const token = await getToken();", removed: {} },
  {
    name: "addresses at example domains are kept, others removed",
    input: "Write to jo@hearth.local, priya@example.com or tom@shop.test; the remote is git@github.com:hearth-example/orders-site.git",
    output: "Write to [removed: email address], priya@example.com or tom@shop.test; the remote is git@github.com:hearth-example/orders-site.git",
    removed: { email: 1 },
  },
  { name: "phone numbers with + or tel:", input: "Call +44 20 7946 0958 or tel:+1-555-010-9999.", output: "Call [removed: phone number] or tel:[removed: phone number].", removed: { phone: 2 } },
  { name: "a time zone offset is kept", input: "placed at 2026-11-28T16:05:00+01:00", output: "placed at 2026-11-28T16:05:00+01:00", removed: {} },
  { name: "a card number that passes the Luhn check", input: "Card 4111 1111 1111 1111 on file.", output: "Card [removed: card number] on file.", removed: { card: 1 } },
  { name: "a 16 digit id that fails the Luhn check is kept", input: "Order 4929 1234 5678 1234 was late.", output: "Order 4929 1234 5678 1234 was late.", removed: {} },
  { name: "an IBAN that passes its check", input: "Pay GB82 WEST 1234 5698 7654 32 today.", output: "Pay [removed: bank account] today.", removed: { bank_account: 1 } },
  { name: "an IBAN that fails its check is kept", input: "Pay GB82 WEST 1234 5698 7654 33 today.", output: "Pay GB82 WEST 1234 5698 7654 33 today.", removed: {} },
  { name: "an image written into text", input: `<img src="${M.image}">`, output: '<img src="[removed: image]">', removed: { image: 1 } },
  { name: "a label already there is left alone", input: "STRIPE_SECRET=[removed: secret]", output: "STRIPE_SECRET=[removed: secret]", removed: {} },
];

/**
 * Transcript lines, as Claude Code writes them, for the line reader on both sides: a Read of
 * .env.local whose result goes whole, and an image in a message. Made up ids.
 */
export const SESSION_ID = "7f3c2a10-5b9d-4e1f-8c6a-000000000001";

export const LINE_VECTORS = {
  readEnvCall: {
    type: "assistant",
    sessionId: SESSION_ID,
    uuid: "u-0001",
    timestamp: "2026-11-28T10:03:00.000Z",
    message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_env", name: "Read", input: { file_path: "/home/tom/orders-site/.env.local" } }] },
  },
  readEnvResult: {
    type: "user",
    sessionId: SESSION_ID,
    uuid: "u-0002",
    timestamp: "2026-11-28T10:03:01.000Z",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_env", content: `PAYMENTS_KEY=${M.envSecret}\nSHOP=hearth` }] },
  },
  image: {
    type: "user",
    sessionId: SESSION_ID,
    uuid: "u-0003",
    timestamp: "2026-11-28T10:04:00.000Z",
    message: { role: "user", content: [{ type: "text", text: "This screen:" }, { type: "image", source: { type: "base64", media_type: "image/png", data: madeUp(64, "ABCDEFabcdef0123") } }] },
  },
} as const;
