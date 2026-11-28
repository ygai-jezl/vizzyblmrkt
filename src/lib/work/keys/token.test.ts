import { describe, expect, it } from "vitest";
import {
  bearerOf,
  checkWorkKeySecret,
  isWorkKey,
  newWorkKey,
  parseWorkKey,
  revokedMarkOf,
  WORK_KEY_LENGTH,
  WORK_KEY_SCAN_PATTERN,
  workKeyChecksum,
  workKeyHash,
  workKeyHint,
} from "./token";

// Made up keys only, built from parts in code so the repo's own secret scanning never sees a whole
// key in a file.
const PREFIX = ["yg", "w_"].join("");
const ID = "abcdefghijklmnopqrst";
const SECRET = ["Q".repeat(20), "_", "z".repeat(10), "-", "7".repeat(11)].join("");
const body = (id = ID, secret = SECRET) => `${PREFIX}${id}_${secret}`;
const keyOf = (id = ID, secret = SECRET) => `${body(id, secret)}${workKeyChecksum(body(id, secret))}`;

describe("the Work key's format", () => {
  it("is ygw_, 20 base32, an underscore, 43 base64url and a 6 character base62 checksum: 74 in all", () => {
    const made = newWorkKey();
    expect(made.token).toHaveLength(WORK_KEY_LENGTH);
    expect(made.token).toMatch(new RegExp(`^${WORK_KEY_SCAN_PATTERN}$`));
    expect(made.keyId).toMatch(/^wk_[a-z2-7]{20}$/);
    expect(made.token.slice(4, 24)).toBe(made.keyId.slice(3));
    expect(made.secret).toHaveLength(43);
    expect(parseWorkKey(made.token)).toEqual({ keyId: made.keyId, secret: made.secret });
    expect(isWorkKey(made.token)).toBe(true);
  });

  it("makes a different key every time", () => {
    const keys = new Set(Array.from({ length: 50 }, () => newWorkKey().token));
    expect(keys.size).toBe(50);
  });

  it("parses by fixed lengths, the secret's own underscores and hyphens included", () => {
    expect(SECRET).toHaveLength(43);
    expect(keyOf()).toHaveLength(74);
    expect(parseWorkKey(keyOf())).toEqual({ keyId: `wk_${ID}`, secret: SECRET });
  });

  it("refuses a wrong length, wrong characters or a wrong checksum, with nothing to read", () => {
    const good = keyOf();
    expect(parseWorkKey(good.slice(0, -1))).toBeNull();
    expect(parseWorkKey(`${good}x`)).toBeNull();
    expect(parseWorkKey(good.replace(PREFIX, "ygx_"))).toBeNull();
    // An id with a character base32 doesn't have (upper case, 0, 1, 8 or 9).
    expect(parseWorkKey(keyOf("abcdefghijklmnopqrs1"))).toBeNull();
    expect(parseWorkKey(keyOf("ABCDEFGHIJKLMNOPQRST"))).toBeNull();
    // One character of the secret changed: the checksum no longer matches.
    const flipped = `${good.slice(0, 30)}${good[30] === "Q" ? "R" : "Q"}${good.slice(31)}`;
    expect(parseWorkKey(flipped)).toBeNull();
    // The checksum itself changed.
    expect(parseWorkKey(`${good.slice(0, -1)}${good.endsWith("0") ? "1" : "0"}`)).toBeNull();
    expect(parseWorkKey("")).toBeNull();
    expect(parseWorkKey(null)).toBeNull();
    expect(parseWorkKey(undefined)).toBeNull();
  });

  it("checks a CRC32 of everything before the checksum, in 6 base62 characters", () => {
    for (let i = 0; i < 20; i += 1) expect(workKeyChecksum(`${body()}${i}`)).toMatch(/^[0-9A-Za-z]{6}$/);
    expect(workKeyChecksum(body())).toBe(workKeyChecksum(body()));
    expect(workKeyChecksum(body())).not.toBe(workKeyChecksum(body(ID, SECRET.replace("Q", "R"))));
  });

  it("reads a Bearer header and nothing else", () => {
    const good = keyOf();
    expect(bearerOf(`Bearer ${good}`)).toBe(good);
    expect(bearerOf(`bearer ${good}  `)).toBe(good);
    expect(bearerOf(`Basic ${good}`)).toBeNull();
    expect(bearerOf(`Bearer ${good} extra`)).toBeNull();
    expect(bearerOf(null)).toBeNull();
    expect(bearerOf("")).toBeNull();
  });
});

describe("what Work keeps of a key", () => {
  it("is a hash that binds the key id, and the secret's last 4 characters", () => {
    const hash = workKeyHash(`wk_${ID}`, SECRET);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(workKeyHash(`wk_${"b".repeat(20)}`, SECRET)).not.toBe(hash);
    expect(workKeyHint(SECRET)).toBe("7777");
    // Neither holds the secret or the key.
    expect(hash).not.toContain(SECRET);
    expect(SECRET.endsWith(workKeyHint(SECRET))).toBe(true);
  });

  it("matches the secret in constant time, never under another id, and never once the hash is emptied", () => {
    const keyId = `wk_${ID}`;
    const hash = workKeyHash(keyId, SECRET);
    expect(checkWorkKeySecret({ hash }, keyId, SECRET)).toBe("live");
    expect(checkWorkKeySecret({ hash }, keyId, SECRET.replace("Q", "R"))).toBe("wrong");
    expect(checkWorkKeySecret({ hash }, `wk_${"b".repeat(20)}`, SECRET)).toBe("wrong");
    expect(checkWorkKeySecret({ hash: "" }, keyId, SECRET)).toBe("wrong");
  });

  it("tells a revoked key's real secret it was revoked, and a wrong one nothing", () => {
    const keyId = `wk_${ID}`;
    const mark = revokedMarkOf(workKeyHash(keyId, SECRET));
    expect(mark).not.toBe(workKeyHash(keyId, SECRET));
    expect(checkWorkKeySecret({ hash: "", revokedMark: mark }, keyId, SECRET)).toBe("revoked");
    expect(checkWorkKeySecret({ hash: "", revokedMark: mark }, keyId, SECRET.replace("Q", "R"))).toBe("wrong");
    expect(checkWorkKeySecret({ hash: "", revokedMark: null }, keyId, SECRET)).toBe("wrong");
  });
});
