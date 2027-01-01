import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionsScreen } from "@/lib/connectors/screens";
import { connectionView, listingFor } from "@/components/admin/connectors/testing";
import { oneNumberOn } from "@/lib/results/testing/on";

const state = vi.hoisted(() => ({ screen: null as unknown, rootDomain: "acme.example" as string | undefined, number: null as Record<string, unknown> | null }));
vi.mock("@/lib/connectors/screenLoader", () => ({ loadConnectionsScreen: async () => state.screen }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_acme", region: "us", source: "idtoken", role: "admin" }) }));
vi.mock("@/lib/tenant", () => ({ getTenantById: async () => ({ rootDomain: state.rootDomain, ...(state.number ? { resultPick: { number: state.number } } : {}) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not_found");
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
const { default: PickPropertyPage } = await import("./page");

const SIGNED_IN = connectionView({ id: "dcn_sisisisisisisisisisi", connectorId: "search-console", needsAccount: true, details: { method: "oauth_pkce", account: "" } });
const base = (over: Partial<ConnectionsScreen> = {}): ConnectionsScreen => ({
  core: true,
  chat: false,
  collect: false,
  planning: false,
  isAdmin: true,
  owner: false,
  uid: "usr_alex",
  connectors: [listingFor("search-console", ["oauth_pkce", "share_access"])],
  connections: [SIGNED_IN],
  failed: false,
  ...over,
});
const open = (connectorId: string, connection?: string) =>
  PickPropertyPage({ params: Promise.resolve({ connectorId }), searchParams: Promise.resolve(connection ? { connection } : {}) }) as Promise<{ props: Record<string, unknown> }>;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONNECTORS_ENABLED", "true");
  state.screen = base();
  state.rootDomain = "acme.example";
  state.number = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("the picker page", () => {
  it("is not found while the screens or the connector are off", async () => {
    await expect(open("cloudflare", SIGNED_IN.id)).rejects.toThrow("not_found");
    vi.stubEnv("NEXT_PUBLIC_CONNECTORS_ENABLED", "false");
    await expect(open("search-console", SIGNED_IN.id)).rejects.toThrow("not_found");
  });

  it("gives the picker the connection, the manifest's note and the brand's root domain", async () => {
    const el = await open("search-console", SIGNED_IN.id);
    expect(el.props).toMatchObject({ connectionId: SIGNED_IN.id, method: "oauth_pkce", current: "", rootDomain: "acme.example", connectorName: "Google Search Console" });
    expect(el.props.listedNote).toContain("Sites you haven't verified are left out.");
    state.rootDomain = undefined;
    expect((await open("search-console", SIGNED_IN.id)).props.rootDomain).toBeNull();
  });

  it("tells the picker when the brand's one number is counted from this connection (BRAND_RESULT_ENABLED)", async () => {
    const from = async () => (await open("search-console", SIGNED_IN.id)).props.numberFrom;
    state.number = { kind: "action", connectionId: SIGNED_IN.id, action: "booking_completed" };
    expect(await from()).toBe(false);
    oneNumberOn();
    expect(await from()).toBe(true);
    state.number = { kind: "action", connectionId: "dcn_anotheranotheranothe", action: "booking_completed" };
    expect(await from()).toBe(false);
    state.number = { kind: "signups" };
    expect(await from()).toBe(false);
  });

  it("tells a member only admins choose, and anyone that a connection isn't waiting", async () => {
    state.screen = base({ isAdmin: false });
    expect(String((await open("search-console", SIGNED_IN.id)).props.children)).toContain("Only admins choose");
    state.screen = base();
    expect(String((await open("search-console", "dcn_nononononononononono")).props.children)).toContain("isn't waiting for a property");
    state.screen = base({ connections: [connectionView({ connectorId: "search-console" })] });
    expect(String((await open("search-console", "dcn_aaaaaaaaaaaaaaaaaaaa")).props.children)).toContain("isn't waiting for a property");
  });

  it("never opens on a Google Drive and Slides connection, whose account is a Google id it never shows", async () => {
    const drive = connectionView({ id: "dcn_drdrdrdrdrdrdrdrdrdr", connectorId: "google-drive", connectorName: "Google Drive and Slides", label: "Google Drive and Slides", gives: "files", details: { method: "oauth_pkce", account: "01234567890123456789" } });
    state.screen = base({ connectors: [listingFor("google-drive", ["oauth_pkce"])], connections: [drive] });
    const el = await open("google-drive", drive.id);
    expect(String(el.props.children)).toContain("isn't waiting for a property");
    expect(JSON.stringify(el.props)).not.toContain("01234567890123456789");
  });
});
