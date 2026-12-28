import { describe, expect, it } from "vitest";
import { base44AppId, BuiltWithSchema, builtWithFromAddress, isBase44AppAddress } from "./builtWith";

const AT = "2026-12-15T12:00:00.000Z";

describe("isBase44AppAddress", () => {
  it.each(["fernhill.base44.app", "https://fernhill.base44.app", "https://fernhill.base44.app/pricing?x=1", "HTTPS://Fern-Hill.Base44.App/", "fernhill.base44.app."])(
    "recognises %s",
    (a) => expect(isBase44AppAddress(a)).toBe(true),
  );

  it.each([
    "base44.app",
    "https://base44.app",
    "a.b.base44.app",
    "notbase44.app",
    "fernhill.notbase44.app",
    "base44.app.example.test",
    "fernhill.base44.app.example.test",
    "app.base44.com",
    "fernhill.example.com",
    "-x.base44.app",
    "ftp://fernhill.base44.app",
    "",
    "   ",
    "not a url at all",
  ])("refuses %s", (a) => expect(isBase44AppAddress(a)).toBe(false));

  it("refuses null and undefined", () => {
    expect(isBase44AppAddress(null)).toBe(false);
    expect(isBase44AppAddress(undefined)).toBe(false);
  });
});

describe("builtWithFromAddress", () => {
  it("names Base44 by address, with no app id yet", () => {
    expect(builtWithFromAddress("https://fernhill.base44.app", AT)).toEqual({ platform: "base44", appId: null, by: "address", at: AT });
  });

  it("says nothing for any other address", () => {
    expect(builtWithFromAddress("https://fernhill.example.com", AT)).toBeNull();
    expect(builtWithFromAddress(null, AT)).toBeNull();
  });

  it("never takes an address on n8n's cloud for a brand's site: it's where someone edits workflows", () => {
    for (const address of ["https://acme.app.n8n.cloud", "https://acme.n8n.cloud", "https://acme.app.n8n.cloud/webhook/sign-up", "n8n.io"]) expect(builtWithFromAddress(address, AT), address).toBeNull();
  });

  it("gives a value the schema keeps", () => {
    expect(BuiltWithSchema.parse(builtWithFromAddress("fernhill.base44.app", AT))).toEqual({ platform: "base44", appId: null, by: "address", at: AT });
  });
});

describe("base44AppId", () => {
  it("takes 24 hex characters, lower-cased and trimmed", () => {
    expect(base44AppId("6a0dbc029e40a42add13e1c8")).toBe("6a0dbc029e40a42add13e1c8");
    expect(base44AppId(" 6A0DBC029E40A42ADD13E1C8 ")).toBe("6a0dbc029e40a42add13e1c8");
  });

  it.each([null, undefined, 42, "", "6a0dbc029e40a42add13e1c", "6a0dbc029e40a42add13e1c8a", "zz0dbc029e40a42add13e1c8", "6a0dbc02-9e40-a42a-dd13e1c8"])("refuses %s", (v) => {
    expect(base44AppId(v)).toBeNull();
  });

  it("is what the schema keeps", () => {
    expect(BuiltWithSchema.safeParse({ platform: "base44", appId: "not-an-id", by: "base44", at: AT }).success).toBe(false);
  });
});
