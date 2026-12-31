import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { addressError, addressLine, PageAddresses } from "./PageAddresses";
import { BETA_LABEL } from "./connectors/words";
import { PAGE_ADDRESS_ERRORS, PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import type { PageAddressView } from "@/lib/sites/pageAddresses";

// Page addresses on Page & widget: the line under each address and what a refused change says.

const base: PageAddressView = {
  origin: "https://fernhill.base44.app",
  state: "pending",
  tag: '<meta name="yougrow-site-verification" content="0123456789abcdef0123456789abcdef">',
  lastResult: null,
  lastCheckAt: null,
  provenAt: null,
  droppedWhy: null,
};

describe("addressLine", () => {
  it("gives the step to take before the first check", () => {
    expect(addressLine(base)).toBe(
      "Put this tag in the head of the home page at https://fernhill.base44.app, publish, then check. If the home page sends visitors to another page, put the tag in the head of every page.",
    );
  });

  it("says what the last check found while it waits", () => {
    expect(addressLine({ ...base, lastResult: "not_in_head" })).toBe(PAGE_ADDRESS_WORDS.results.not_in_head);
    expect(addressLine({ ...base, lastResult: "unreachable" })).toBe(PAGE_ADDRESS_WORDS.results.unreachable);
  });

  it("says what to do when the address sends visitors on: another page of its own, or the brand's own domain", () => {
    for (const line of [PAGE_ADDRESS_WORDS.results.missing, PAGE_ADDRESS_WORDS.dropped.tag_gone]) {
      expect(line).toContain("If the home page sends visitors to another page, put the tag in the head of every page.");
    }
    for (const line of [PAGE_ADDRESS_WORDS.results.unreachable, PAGE_ADDRESS_WORDS.dropped.unreachable]) {
      expect(line).toContain("If it sends visitors to your own domain, verify that domain instead.");
    }
  });

  it("says a proven address takes sign-ups, and to leave the tag in place", () => {
    expect(addressLine({ ...base, state: "proven", lastResult: "missing" })).toBe(`${PAGE_ADDRESS_WORDS.results.found} ${PAGE_ADDRESS_WORDS.weekly}`);
  });

  it("says why a dropped address stopped", () => {
    expect(addressLine({ ...base, state: "dropped", droppedWhy: "tag_gone", lastResult: "missing" })).toBe(PAGE_ADDRESS_WORDS.dropped.tag_gone);
    expect(addressLine({ ...base, state: "dropped", droppedWhy: "taken", lastResult: "taken" })).toBe(PAGE_ADDRESS_WORDS.dropped.taken);
  });
});

describe("addressError", () => {
  it("says each reason the API gives, and a plain failure otherwise", () => {
    for (const code of ["invalid_address", "not_https", "has_port", "reserved", "already_verified", "taken", "too_many", "too_many_calls", "not_found"] as const) {
      expect(addressError(code)).toBe(PAGE_ADDRESS_ERRORS[code]);
    }
    expect(addressError("sites_tag_verify_disabled")).toBe(PAGE_ADDRESS_ERRORS.failed);
    expect(addressError(undefined)).toBe(PAGE_ADDRESS_ERRORS.failed);
    expect(addressError("toString")).toBe(PAGE_ADDRESS_ERRORS.failed);
  });

  it("gives its example on the host of a builder that is on (Work task 85)", () => {
    expect(addressError("invalid_address", ["base44.app", "lovable.app"])).toBe(PAGE_ADDRESS_ERRORS.invalid_address);
    expect(addressError("invalid_address", [])).toBe(PAGE_ADDRESS_ERRORS.invalid_address);
    expect(addressError("invalid_address", ["lovable.app"])).toBe("That isn't a web address. Type it like yourapp.lovable.app.");
    expect(addressError("taken", ["lovable.app"])).toBe(PAGE_ADDRESS_ERRORS.taken);
    expect(addressError(undefined, ["lovable.app"])).toBe(PAGE_ADDRESS_ERRORS.failed);
  });
});

describe("Page addresses in beta, open to every brand", () => {
  it("tags the section Beta and says what beta means under its help", () => {
    const html = renderToStaticMarkup(createElement(PageAddresses, { canEdit: true }));
    expect(html).toContain(`>${BETA_LABEL}<`);
    expect(html.replace(/<!-- -->/g, "")).toContain(`${PAGE_ADDRESS_WORDS.help} ${PAGE_ADDRESS_WORDS.beta}`.replace(/'/g, "&#x27;"));
  });
});
