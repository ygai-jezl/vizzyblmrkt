import { expect, it } from "vitest";
import { generateReferralToken } from "./identifiers";
import { referralCodeOf } from "./referralCode";

it("knows every code we make, with or without spaces around it", () => {
  for (let i = 0; i < 500; i += 1) {
    const code = generateReferralToken();
    expect(referralCodeOf(code)).toBe(code);
    expect(referralCodeOf(` ${code}\n`)).toBe(code);
  }
});

it("takes nothing else for one", () => {
  for (const other of ["producthunt", "newsletter", "nav", "k7m2p9qxa", "K7M2P9QX", "K7M2P9QXAB", "INSTAGRAM", "K7M2P9QX0", "K7M2 P9QX", "{{ page.ref }}", " ", "", null, undefined]) {
    expect(referralCodeOf(other), String(other)).toBeNull();
  }
});
