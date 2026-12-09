import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Settings › Sending (the Domains tab): What people agree to joins it only while CONSENT_WORDING_ENABLED is on.
const { requireAdminContext } = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext }));

const { default: AccountDomainsPage } = await import("./page");
const { DomainsSettings } = await import("@/components/admin/DomainsSettings");
const { ConsentWordingCard } = await import("@/components/admin/ConsentWordingCard");

const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_WORDING_ENABLED"];

/** The component types a page renders, one level down. */
function typesOf(el: ReactElement): unknown[] {
  const kids = (el.props as { children?: unknown }).children;
  const list = Array.isArray(kids) ? kids : kids ? [kids] : [];
  return [el.type, ...list.filter(isValidElement).map((k) => k.type)];
}

describe("Settings › Sending", () => {
  beforeEach(() => requireAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "idtoken", role: "member" }));
  afterEach(() => vi.unstubAllEnvs());

  it("is the domains form alone, exactly as before, with the switch off", async () => {
    for (const s of SWITCHES.slice(0, 4)) vi.stubEnv(s, "true");
    const page = (await AccountDomainsPage()) as ReactElement;
    expect(page.type).toBe(DomainsSettings);
    expect(typesOf(page)).not.toContain(ConsentWordingCard);
  });

  it("adds What people agree to below it with the switch on, for the whole team", async () => {
    for (const s of SWITCHES) vi.stubEnv(s, "true");
    const page = (await AccountDomainsPage()) as ReactElement;
    expect(typesOf(page)).toEqual(["div", DomainsSettings, ConsentWordingCard]);
  });
});
