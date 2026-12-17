import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TenantSchema, type StoredEmailStyle, type Tenant } from "@/lib/types/tenant";
import { resolveEmailStyle, resolveJourneyEmailStyle, resolveTransactionalEmailStyle } from "./resolveEmailStyle";
import { themeTokens, tint } from "./emailThemes";

const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
const STYLE: StoredEmailStyle = {
  logo: { id: "logo_1", filename: FILE, width: 120, height: 40 },
  companyName: null,
  headerColor: "#0b1f3a",
  accentColor: "#ff6b35",
};

function tenant(over: Record<string, unknown> = {}): Tenant {
  return TenantSchema.parse({
    id: "ten_A",
    tenantName: "Example Co",
    rootDomain: "example.com",
    status: "active",
    region: "us",
    allowedOrigins: ["https://example.com"],
    billingTier: "mvp_free",
    ownerId: "usr_owner",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    emailStyle: STYLE,
    ...over,
  });
}

beforeEach(() => {
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://app.example.com");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("resolveEmailStyle", () => {
  it("resolves a saved style with this tenant's absolute logo URL", () => {
    expect(resolveEmailStyle(tenant())).toEqual({
      logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
      name: null,
      altName: "Example Co",
      headerColor: "#0b1f3a",
      accentColor: "#ff6b35",
      layouts: true,
    });
  });

  it("no style, no tenant or a malformed stored style → null", () => {
    expect(resolveEmailStyle(tenant({ emailStyle: undefined }))).toBeNull();
    expect(resolveEmailStyle(null)).toBeNull();
    // A tenant built outside the registry still can't smuggle a bad value through.
    const bad = { ...tenant(), emailStyle: { ...STYLE, headerColor: "red" } };
    expect(resolveEmailStyle(bad)).toBeNull();
  });

  it("no origin to build the logo URL from → a name band", () => {
    vi.stubEnv("EMAIL_LINK_ORIGIN", "");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    expect(resolveEmailStyle(tenant())).toMatchObject({ logo: null, headerColor: "#0b1f3a" });
  });

  it("an http origin never reaches an inbox as a logo URL", () => {
    vi.stubEnv("EMAIL_LINK_ORIGIN", "http://localhost:3000");
    expect(resolveEmailStyle(tenant())!.logo).toBeNull();
  });

  describe("header options", () => {
    const withOptions = () => tenant({ emailStyle: { ...STYLE, headerGradientColor: "#4f46e5", headerText: "white" } });

    it("they're drawn; a solid header with Auto text adds neither", () => {
      expect(resolveEmailStyle(withOptions())).toMatchObject({ headerGradientColor: "#4f46e5", headerText: "white" });
      expect(resolveEmailStyle(tenant())).toStrictEqual({
        logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
        name: null,
        altName: "Example Co",
        headerColor: "#0b1f3a",
        accentColor: "#ff6b35",
        layouts: true,
      });
    });

    // Pinned whole: a stored gradient and text colour resolve to exactly this.
    it("pins the style with a gradient and a forced text colour", () => {
      expect(resolveEmailStyle(withOptions())).toStrictEqual({
        logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
        name: null,
        altName: "Example Co",
        headerColor: "#0b1f3a",
        accentColor: "#ff6b35",
        headerGradientColor: "#4f46e5",
        headerText: "white",
        layouts: true,
      });
    });

    it("a damaged option drops alone and the rest of the style still resolves", () => {
      // Built outside the registry, so the resolver's own lenient read is what drops them.
      const damaged = { ...STYLE, headerGradientColor: "purple", headerText: "pink" } as unknown as StoredEmailStyle;
      const bad = { ...tenant(), emailStyle: damaged };
      expect(resolveEmailStyle(bad)).toStrictEqual(resolveEmailStyle(tenant()));
    });
  });

  describe("header image", () => {
    const IMAGE = { id: "hdr_1", filename: "3f2504e0-4f89-41d3-9a0c-0305e82c3301.jpg", width: 1200, height: 300 };
    const withImage = () => tenant({ emailStyle: { ...STYLE, headerImage: IMAGE } });
    const BANNER_URL = `https://app.example.com/api/brand-asset/header/ten_A/${IMAGE.filename}`;

    it("this tenant's absolute banner URL on the public brand-asset route, with the stored size", () => {
      expect(resolveEmailStyle(withImage())).toStrictEqual({
        logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
        name: null,
        altName: "Example Co",
        headerColor: "#0b1f3a",
        accentColor: "#ff6b35",
        headerImage: { url: BANNER_URL, width: 1200, height: 300 },
        layouts: true,
      });
    });

    it("no https origin → no banner, so the email shows the colour band", () => {
      vi.stubEnv("EMAIL_LINK_ORIGIN", "");
      vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
      expect(resolveEmailStyle(withImage())).not.toHaveProperty("headerImage");
      vi.stubEnv("EMAIL_LINK_ORIGIN", "http://localhost:3000");
      expect(resolveEmailStyle(withImage())).not.toHaveProperty("headerImage");
    });

    it("a damaged stored image reads as the colour header, and the rest still resolves", () => {
      const damaged = { ...STYLE, headerImage: { ...IMAGE, filename: "x.webp" } } as unknown as StoredEmailStyle;
      expect(resolveEmailStyle({ ...tenant(), emailStyle: damaged })).toStrictEqual(resolveEmailStyle(tenant()));
      expect(resolveEmailStyle(tenant({ emailStyle: damaged }))).toStrictEqual(resolveEmailStyle(tenant()));
    });
  });

  describe("theme", () => {
    const plain = {
      logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
      name: null,
      altName: "Example Co",
      headerColor: "#0b1f3a",
      accentColor: "#ff6b35",
      layouts: true,
    };
    const withTheme = (theme: unknown) => tenant({ emailStyle: { ...STYLE, theme } });

    it("drawn with its fonts, the web font files from the email link origin", () => {
      expect(resolveEmailStyle(withTheme({ preset: "modern", bodyFont: "lora" }))).toStrictEqual({
        ...plain,
        theme: { preset: "modern", headingFont: "inter", bodyFont: "lora", webFontOrigin: "https://app.example.com" },
      });
    });

    it("the font files come from the email link origin, https only", () => {
      expect(resolveEmailStyle(withTheme({ preset: "modern" }))!.theme).toStrictEqual({
        preset: "modern",
        headingFont: "inter",
        bodyFont: "inter",
        webFontOrigin: "https://app.example.com",
      });
      // A safe-only theme needs no files.
      expect(resolveEmailStyle(withTheme({ preset: "classic", bodyFont: "georgia" }))!.theme).not.toHaveProperty(
        "webFontOrigin",
      );
      vi.stubEnv("EMAIL_LINK_ORIGIN", "http://localhost:3000");
      expect(resolveEmailStyle(withTheme({ preset: "modern" }))!.theme).not.toHaveProperty("webFontOrigin");
      vi.stubEnv("EMAIL_LINK_ORIGIN", "");
      expect(resolveEmailStyle(withTheme({ preset: "modern" }))!.theme).not.toHaveProperty("webFontOrigin");
    });

    it("Classic with the system font, or a damaged theme, draws no theme", () => {
      expect(resolveEmailStyle(withTheme({ preset: "classic" }))).toStrictEqual(plain);
      expect(resolveEmailStyle(tenant())).toStrictEqual(plain);
      for (const damaged of [{ preset: "brutalist" }, "modern", null, { preset: "classic", headingFont: "comic-sans" }]) {
        const style = { ...STYLE, theme: damaged } as unknown as StoredEmailStyle;
        // Built outside the registry, so the resolver's own lenient read is what drops it.
        expect(resolveEmailStyle({ ...tenant(), emailStyle: style })).toStrictEqual(plain);
        expect(resolveEmailStyle(tenant({ emailStyle: style }))).toStrictEqual(plain);
      }
    });

    it("an unknown font reads as the preset's", () => {
      const style = { ...STYLE, theme: { preset: "editorial", headingFont: "comic-sans" } } as unknown as StoredEmailStyle;
      expect(resolveEmailStyle({ ...tenant(), emailStyle: style })!.theme).toStrictEqual({
        preset: "editorial",
        headingFont: "lora",
        bodyFont: "georgia",
        webFontOrigin: "https://app.example.com",
      });
    });
  });

  describe("layout buttons", () => {
    it("the bit is set on every saved style, and null with nothing saved", () => {
      expect(resolveEmailStyle(tenant())).toHaveProperty("layouts", true);
      expect(resolveEmailStyle(tenant({ emailStyle: undefined }))).toBeNull();
    });
  });

  it("altName is the company name when set, else the sender name, else the tenant name", () => {
    expect(resolveEmailStyle(tenant({ emailStyle: { ...STYLE, companyName: "Acme" } }))).toMatchObject({
      name: "Acme",
      altName: "Acme",
    });
    expect(resolveEmailStyle(tenant({ emailSenderConfig: { senderName: "Example Team" } }))!.altName).toBe(
      "Example Team",
    );
    expect(resolveEmailStyle(tenant())!.altName).toBe("Example Co");
  });
});

describe("resolveTransactionalEmailStyle (the confirmation and offboarding emails)", () => {
  const IMAGE = { id: "hdr_1", filename: "3f2504e0-4f89-41d3-9a0c-0305e82c3301.jpg", width: 1200, height: 300 };
  const withImage = () => tenant({ emailStyle: { ...STYLE, headerImage: IMAGE } });

  it("the tenant's Email style", () => {
    expect(resolveTransactionalEmailStyle(tenant())).toStrictEqual(resolveEmailStyle(tenant()));
    const themed = tenant({ emailStyle: { ...STYLE, headerGradientColor: "#4f46e5", theme: { preset: "editorial" } } });
    expect(resolveTransactionalEmailStyle(themed)).toStrictEqual(resolveEmailStyle(themed));
    expect(resolveTransactionalEmailStyle(themed)).toMatchObject({ headerGradientColor: "#4f46e5", theme: { preset: "editorial" } });
  });

  it("never the banner: the colour header, with the logo and everything else as saved", () => {
    expect(resolveEmailStyle(withImage())).toHaveProperty("headerImage");
    expect(resolveTransactionalEmailStyle(withImage())).toStrictEqual({
      logo: { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 },
      name: null,
      altName: "Example Co",
      headerColor: "#0b1f3a",
      accentColor: "#ff6b35",
      layouts: true,
    });
  });

  it("null with nothing saved, a damaged style or no tenant", () => {
    expect(resolveTransactionalEmailStyle(tenant({ emailStyle: undefined }))).toBeNull();
    expect(resolveTransactionalEmailStyle({ ...tenant(), emailStyle: { ...STYLE, headerColor: "red" } })).toBeNull();
    expect(resolveTransactionalEmailStyle(null)).toBeNull();
  });
});

describe("resolveJourneyEmailStyle (a lifecycle journey's sends and previews)", () => {
  const LOGO = { url: `https://app.example.com/api/brand-logo/ten_A/${FILE}`, width: 120, height: 40 };
  const IMAGE = { id: "hdr_1", filename: "3f2504e0-4f89-41d3-9a0c-0305e82c3301.jpg", width: 1200, height: 300 };
  const CUSTOM = { headerColor: "#1e3a8a", accentColor: "#f97316" };
  const damaged: unknown[] = [
    null,
    "navy",
    42,
    { headerColor: "#1e3a8a" },
    { headerColor: "navy", accentColor: "#f97316" },
    { ...CUSTOM, headerColor: undefined },
  ];

  it("no style, or an unreadable one, is the brand's", () => {
    for (const override of [undefined, ...damaged]) {
      expect(resolveJourneyEmailStyle(tenant(), override)).toStrictEqual(resolveEmailStyle(tenant()));
    }
    expect(resolveJourneyEmailStyle(null, CUSTOM)).toBeNull();
  });

  it("the journey's colours on the colour header, with the brand's logo and never its banner", () => {
    const brand = tenant({ emailStyle: { ...STYLE, companyName: "Acme", headerGradientColor: "#4f46e5", headerImage: IMAGE } });
    expect(resolveEmailStyle(brand)).toHaveProperty("headerImage");
    expect(resolveJourneyEmailStyle(brand, CUSTOM)).toStrictEqual({
      logo: LOGO,
      name: "Acme",
      altName: "Acme",
      ...CUSTOM,
      layouts: true,
    });
  });

  it("the journey's gradient and header text are drawn too", () => {
    const options = { ...CUSTOM, headerGradientColor: "#4F46E5", headerText: "white" };
    expect(resolveJourneyEmailStyle(tenant(), options)).toStrictEqual({
      logo: LOGO,
      name: null,
      altName: "Example Co",
      ...CUSTOM,
      headerGradientColor: "#4f46e5",
      headerText: "white",
      layouts: true,
    });
    // A damaged gradient drops alone.
    expect(resolveJourneyEmailStyle(tenant(), { ...CUSTOM, headerGradientColor: "purple" })).toMatchObject(CUSTOM);
    expect(resolveJourneyEmailStyle(tenant(), { ...CUSTOM, headerGradientColor: "purple" })).not.toHaveProperty(
      "headerGradientColor",
    );
  });

  it("the brand's theme and layout bit carry over, and Friendly tints from the journey's button colour", () => {
    const friendly = tenant({ emailStyle: { ...STYLE, theme: { preset: "friendly" } } });
    const journey = resolveJourneyEmailStyle(friendly, CUSTOM)!;
    expect(journey).toStrictEqual({
      logo: LOGO,
      name: null,
      altName: "Example Co",
      ...CUSTOM,
      theme: { preset: "friendly", headingFont: "poppins", bodyFont: "nunito", webFontOrigin: "https://app.example.com" },
      layouts: true,
    });
    expect(themeTokens(journey)!.pageColor).toBe(tint(CUSTOM.accentColor, 0.94));
    expect(themeTokens(resolveEmailStyle(friendly))!.pageColor).toBe(tint(STYLE.accentColor, 0.94));
  });

  it("with no brand style saved, the journey's colours on a name band", () => {
    const bare = tenant({ emailStyle: undefined, emailSenderConfig: { senderName: "Example Team" } });
    expect(resolveJourneyEmailStyle(bare, CUSTOM)).toStrictEqual({
      logo: null,
      name: null,
      altName: "Example Team",
      ...CUSTOM,
    });
    expect(resolveJourneyEmailStyle(bare, undefined)).toBeNull();
  });
});
