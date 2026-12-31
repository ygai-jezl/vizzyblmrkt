"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ideaWord } from "@/lib/nav/terms";
import { useWords } from "./nav/WordsProvider";
import {
  WIDGET_TYPE_META,
  type WidgetMode,
  type WidgetType,
} from "@/lib/widget/types";
import { buildEmbedSnippet, EMBED_ATTR } from "@/lib/widget/snippet";
import { appendTenantParam } from "@/lib/http/tenantParam";
import {
  buildPreviewUrl,
  type PreviewMode,
  type PreviewSurface,
} from "@/lib/widget/preview";
import type { CampaignSettings } from "@/lib/admin/campaignSettings";
import { resolveProductName, type ConfigurationStyle } from "@/lib/types/campaign";
import type { TextSize } from "@/lib/widget/textSize";
import {
  DEFAULT_SHARE_MESSAGE,
  SHARE_PLATFORMS,
  parseEnabledPlatforms,
  renderSampleShareMessage,
  type SharePlatformId,
} from "@/lib/waitlist/socialPlatforms";
import { SocialIcon } from "@/components/waitlist/socialIcons";
import { ShareSection } from "@/components/waitlist/ShareSection";
import { getWidgetMessages } from "@/lib/i18n/messages";
import { SiteFormPanel } from "./SiteFormPanel";
import { PageKeyPanel } from "./PageKeyPanel";
import { BuildInAntigravity, type EditorDoor } from "./BuildInAntigravity";
import { EDITOR_DOOR_WORDS, FORM_CODE_WORDS, FORM_LOOK_WORDS, MORE_EDITORS_WORDS, PANEL_WORDS, formCodeLine, formLookLine } from "@/lib/sites/words";
import { usesOwnColours } from "@/lib/sites/formLook";

interface CampaignOption {
  id: string;
  waitlistName: string;
  /** The campaign's current editable settings — drives the Design + Social tabs. */
  settings: CampaignSettings;
  /**
   * The look of the idea's live page (SITES_FORM_FOLLOWS_PAGE_ENABLED, read on the server): the
   * embeds take it unless own colours is on. Absent = no live page, or the switch is off.
   */
  formLook?: { label: string; button: string };
}

type Tab = "design" | "social";
type SaveStatus = "idle" | "saving" | "saved" | "error";

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
/** Under a sign-up form's code to copy: a friend's link opens the Waitlist URL, and needs nothing else set on the page. */
function ReferralLine({ own }: { own: string }) {
  return (
    <p className="text-xs text-neutral-500">
      Set your {own} Waitlist URL in Settings to the page with this form, and referral links work by themselves: the form reads the
      code after ?ref= in the address. To set the code yourself, add{" "}
      <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">{EMBED_ATTR.ref}</code>.
    </p>
  );
}
/** Stable per-row id so React keys survive add/remove (no focus loss). */
const uid = () => crypto.randomUUID();

/** Preview surfaces, Hosted first (to the left of the embeddable widget types). */
const SURFACES: { id: PreviewSurface; label: string }[] = [
  { id: "hosted", label: "Hosted" },
  { id: "WIDGET_1", label: "Full" },
  { id: "WIDGET_2", label: "Mini" },
  { id: "WIDGET_3", label: "Docked" },
];

/** Small/Medium/Large presets shared by the header text-size toggles. */
const SIZE_OPTIONS = [
  { id: "sm", label: "Small" },
  { id: "md", label: "Medium" },
  { id: "lg", label: "Large" },
] as const satisfies readonly { id: TextSize; label: string }[];

interface LinkRow {
  id: string;
  key: string;
  value: string;
}

/** Editable branding draft (configurationStyleJson + the header toggle). */
interface BrandingDraft {
  widgetBackgroundColor: string;
  widgetButtonColor: string;
  widgetFontColor: string;
  statusDescription: string;
  joinButtonLabel: string;
  joinButtonShape: "rounded" | "pill";
  waitlistNameSize: TextSize;
  signupCountSize: TextSize;
  removeWidgetHeaders: boolean;
  socialLinks: LinkRow[];
  /** Own colours in embeds once the idea's page is live (SITES_FORM_FOLLOWS_PAGE_ENABLED). */
  embedOwnColours: boolean;
}

function extractBranding(s: CampaignSettings | undefined): BrandingDraft {
  const c = s?.configurationStyleJson;
  return {
    widgetBackgroundColor: c?.widgetBackgroundColor ?? "",
    widgetButtonColor: c?.widgetButtonColor ?? "",
    widgetFontColor: c?.widgetFontColor ?? "",
    statusDescription: c?.statusDescription ?? "",
    joinButtonLabel: c?.joinButtonLabel ?? "",
    joinButtonShape: c?.joinButtonShape ?? "rounded",
    waitlistNameSize: c?.waitlistNameSize ?? "md",
    signupCountSize: c?.signupCountSize ?? "md",
    removeWidgetHeaders: s?.removeWidgetHeaders ?? false,
    embedOwnColours: usesOwnColours(c ?? {}),
    socialLinks: Object.entries(c?.socialLinks ?? {}).map(([key, value]) => ({
      id: uid(),
      key,
      value,
    })),
  };
}

/**
 * Founder-facing builder for a launch's waitlist surfaces. Two sub-tabs:
 *  - Design: pick a surface (Hosted page or one of the three embed widgets) and a
 *    mode, tweak the branding (colours + copy + social links + header), see a live
 *    preview of every change, and copy the embed snippet. Branding saves through
 *    the campaign settings endpoint.
 *  - Social: choose which platforms appear as post-signup share buttons + the
 *    share message; previewed with the same ShareSection the public widget renders.
 *
 * Questions stay in the launch's Settings tab — we don't duplicate that editor.
 */
export function WidgetBuilder({
  origin,
  embedOrigin,
  tenantId,
  campaigns,
  initialCampaignId,
  siteForm,
  anyPage,
  languages,
  tidy,
}: {
  /** The admin's own request origin — used for the (authenticated) preview iframe. */
  origin: string;
  /** The platform host the public snippet/hosted page load from (PLATFORM_ORIGIN). */
  embedOrigin: string;
  /** Tenant id baked into the snippet so the shared platform host resolves it. */
  tenantId: string;
  campaigns: CampaignOption[];
  initialCampaignId: string;
  /**
   * Offer "Your own form" (LAUNCH_SITE_SIGNUPS_ENABLED, read on the server): the
   * launch's site key and the call its server makes. Absent = no such choice.
   */
  siteForm?: { canEdit: boolean };
  /**
   * Offer "Any page" (SITES_COMPONENTS_ENABLED and SITES_PAGE_KEYS_ENABLED, read on the server): the
   * launch's page key and the snippet for a page the brand hosts. Absent = no such choice.
   */
  anyPage?: { canEdit: boolean; domains: { label: string; href: string }; pages?: boolean; tagAddresses?: boolean; addressHosts?: readonly string[]; editor?: EditorDoor & { open?: boolean } };
  /** The launch's languages (PAGE_LANGUAGES_ENABLED): the snippet can say which its page is in. */
  languages?: Array<{ code: string; name: string }>;
  /**
   * The tidier tab (SITES_FORM_FOLLOWS_PAGE_ENABLED, read on the server, on an idea's own tab): no
   * Campaign picker for its one idea, no Hosted once its page shows at the address, and the code to
   * copy first. Absent = the builder as before.
   */
  tidy?: boolean;
}) {
  const router = useRouter();
  const [ownForm, setOwnForm] = useState(false);
  const [onAnyPage, setOnAnyPage] = useState(false);
  const [tab, setTab] = useState<Tab>("design");
  const [campaignId, setCampaignId] = useState(initialCampaignId);
  const [surface, setSurface] = useState<PreviewSurface>("WIDGET_1");
  const [mode, setMode] = useState<PreviewMode>("SIGNUP");
  const [pageLang, setPageLang] = useState("");

  // Per-campaign settings, kept in state so a save can re-seed from the server.
  const [settingsById, setSettingsById] = useState<Record<string, CampaignSettings>>(
    () => Object.fromEntries(campaigns.map((c) => [c.id, c.settings])),
  );
  const settings = settingsById[campaignId];
  const formLook = campaigns.find((c) => c.id === campaignId)?.formLook;
  // Once the idea's address shows its page, Hosted would preview a page nobody sees, so the tidier tab
  // drops it, and a surface left on Hosted (the page went live meanwhile) shows Full.
  const hideHosted = Boolean(tidy && formLook);
  const shownSurface: PreviewSurface = hideHosted && surface === "hosted" ? "WIDGET_1" : surface;

  // Design (branding) + Social form state, seeded from the selected campaign and
  // re-seeded only when the campaign actually changes (NOT when settingsById
  // updates after a save — that would clobber the "Saved." confirmation and the
  // user's edits).
  const initialSettings = settingsById[initialCampaignId];
  const [shareMessage, setShareMessage] = useState(
    initialSettings?.configurationStyleJson.shareMessage ?? "",
  );
  const [platforms, setPlatforms] = useState<SharePlatformId[]>(() =>
    parseEnabledPlatforms(initialSettings?.configurationStyleJson.enabledSharePlatforms),
  );
  const [branding, setBranding] = useState<BrandingDraft>(() => extractBranding(initialSettings));
  const [seededFor, setSeededFor] = useState(initialCampaignId);
  const [socialDirty, setSocialDirty] = useState(false);
  const [socialStatus, setSocialStatus] = useState<SaveStatus>("idle");
  const [socialError, setSocialError] = useState<string | null>(null);
  const [brandingDirty, setBrandingDirty] = useState(false);
  const [brandingStatus, setBrandingStatus] = useState<SaveStatus>("idle");
  const [brandingError, setBrandingError] = useState<string | null>(null);

  useEffect(() => {
    if (seededFor === campaignId) return;
    const s = settingsById[campaignId];
    setShareMessage(s?.configurationStyleJson.shareMessage ?? "");
    setPlatforms(parseEnabledPlatforms(s?.configurationStyleJson.enabledSharePlatforms));
    setBranding(extractBranding(s));
    setSocialDirty(false);
    setSocialStatus("idle");
    setSocialError(null);
    setBrandingDirty(false);
    setBrandingStatus("idle");
    setBrandingError(null);
    setSeededFor(campaignId);
  }, [campaignId, seededFor, settingsById]);

  // Live preview points at the admin-only preview route, carrying the unsaved
  // branding draft so every tweak shows instantly (see lib/widget/preview).
  const previewUrl = useMemo(
    () =>
      buildPreviewUrl({
        origin,
        campaignId,
        surface: shownSurface,
        mode,
        draft: {
          widgetBackgroundColor: branding.widgetBackgroundColor || undefined,
          widgetButtonColor: branding.widgetButtonColor || undefined,
          widgetFontColor: branding.widgetFontColor || undefined,
          ...(formLook ? { embedOwnColours: branding.embedOwnColours } : {}),
          statusDescription: branding.statusDescription || undefined,
          joinButtonLabel: branding.joinButtonLabel || undefined,
          joinButtonShape: branding.joinButtonShape,
          waitlistNameSize: branding.waitlistNameSize,
          signupCountSize: branding.signupCountSize,
          removeWidgetHeaders: branding.removeWidgetHeaders,
        },
      }),
    [origin, campaignId, shownSurface, mode, branding, formLook],
  );

  // The snippet is for the embed widgets only; Hosted isn't embeddable.
  const widgetType: WidgetType = shownSurface === "hosted" ? "WIDGET_1" : shownSurface;
  // The snippet embeds the sign-up widget; the post-signup screen is just that
  // widget's success state, so "Post sign-up" reuses the SIGNUP snippet.
  const snippetMode: WidgetMode = mode === "CHECK" ? "CHECK" : "SIGNUP";
  const snippet = useMemo(
    () =>
      buildEmbedSnippet({
        origin: embedOrigin,
        campaignId,
        tenantId,
        widgetType,
        mode: snippetMode,
        ...(pageLang ? { lang: pageLang } : {}),
      }),
    [embedOrigin, campaignId, tenantId, widgetType, snippetMode, pageLang],
  );
  const hostedUrl = appendTenantParam(
    `${embedOrigin.replace(/\/+$/, "")}/waitlist/${campaignId}`,
    tenantId,
  );

  async function putSettings(
    payload: CampaignSettings,
  ): Promise<{ ok: true; settings?: CampaignSettings } | { ok: false; error: string }> {
    try {
      const res = await fetch(`/api/admin/campaigns/${campaignId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const issues = Array.isArray(data.issues)
          ? data.issues
              .map((i: unknown) =>
                typeof i === "string" ? i : (i as { message?: string }).message,
              )
              .filter(Boolean)
              .join(", ")
          : null;
        return { ok: false, error: issues || data.error || "Save failed." };
      }
      return { ok: true, settings: data.settings as CampaignSettings | undefined };
    } catch {
      return { ok: false, error: "Network error — please try again." };
    }
  }

  function togglePlatform(id: SharePlatformId) {
    setSocialDirty(true);
    setSocialStatus("idle");
    setPlatforms((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  }

  function updateBranding(patch: Partial<BrandingDraft>) {
    setBranding((b) => ({ ...b, ...patch }));
    setBrandingDirty(true);
    setBrandingStatus("idle");
  }

  async function saveSocial() {
    if (!settings) return;
    setSocialStatus("saving");
    setSocialError(null);
    const trimmed = shareMessage.trim();
    const payload: CampaignSettings = {
      ...settings,
      configurationStyleJson: {
        ...settings.configurationStyleJson,
        shareMessage: trimmed ? trimmed : undefined,
        enabledSharePlatforms: parseEnabledPlatforms(platforms),
      },
    };
    const r = await putSettings(payload);
    if (!r.ok) {
      setSocialError(r.error);
      setSocialStatus("error");
      return;
    }
    if (r.settings) setSettingsById((m) => ({ ...m, [campaignId]: r.settings! }));
    setSocialDirty(false);
    setSocialStatus("saved");
    router.refresh();
  }

  async function saveBranding() {
    if (!settings) return;
    setBrandingStatus("saving");
    setBrandingError(null);
    const links: Record<string, string> = {};
    for (const { key, value } of branding.socialLinks) {
      const k = key.trim();
      if (k) links[k] = value.trim();
    }
    const trim = (v: string) => {
      const t = v.trim();
      return t ? t : undefined;
    };
    // Branding edits write disjoint keys from the Social tab (share message /
    // platforms), and both spread the freshest `settings`, so neither clobbers
    // the other. undefined values drop out of the JSON payload (= cleared).
    const style: ConfigurationStyle = {
      ...settings.configurationStyleJson,
      widgetBackgroundColor: trim(branding.widgetBackgroundColor),
      widgetButtonColor: trim(branding.widgetButtonColor),
      widgetFontColor: trim(branding.widgetFontColor),
      statusDescription: trim(branding.statusDescription),
      joinButtonLabel: trim(branding.joinButtonLabel),
      joinButtonShape: branding.joinButtonShape,
      waitlistNameSize: branding.waitlistNameSize,
      signupCountSize: branding.signupCountSize,
      socialLinks: Object.keys(links).length > 0 ? links : undefined,
      // Saved only where the choice is offered, so an idea with no live page keeps what it had.
      ...(formLook ? { embedOwnColours: branding.embedOwnColours } : {}),
    };
    const payload: CampaignSettings = {
      ...settings,
      removeWidgetHeaders: branding.removeWidgetHeaders,
      configurationStyleJson: style,
    };
    const r = await putSettings(payload);
    if (!r.ok) {
      setBrandingError(r.error);
      setBrandingStatus("error");
      return;
    }
    if (r.settings) setSettingsById((m) => ({ ...m, [campaignId]: r.settings! }));
    setBrandingDirty(false);
    setBrandingStatus("saved");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tidy && campaigns.length === 1 ? (
          <span />
        ) : (
          <label className="text-sm text-neutral-500">
            Campaign{" "}
            <select
              value={campaignId}
              onChange={(e) => setCampaignId(e.target.value)}
              className="ml-1 rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.waitlistName}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex gap-2">
          {(["design", "social"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md border px-3 py-1.5 text-sm capitalize ${
                t === tab
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                  : "border-neutral-300 dark:border-neutral-700"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === "design" ? (
        <DesignTab
          surface={shownSurface}
          setSurface={setSurface}
          ownForm={ownForm && Boolean(siteForm)}
          setOwnForm={setOwnForm}
          siteForm={siteForm ? { ...siteForm, campaignId } : undefined}
          onAnyPage={onAnyPage && Boolean(anyPage)}
          setOnAnyPage={setOnAnyPage}
          anyPage={anyPage ? { ...anyPage, campaignId } : undefined}
          mode={mode}
          setMode={setMode}
          branding={branding}
          updateBranding={updateBranding}
          brandingDirty={brandingDirty}
          brandingStatus={brandingStatus}
          brandingError={brandingError}
          onSaveBranding={saveBranding}
          previewUrl={previewUrl}
          snippet={snippet}
          hostedUrl={hostedUrl}
          languages={languages}
          pageLang={pageLang}
          setPageLang={setPageLang}
          formLook={formLook}
          tidy={tidy}
          hideHosted={hideHosted}
        />
      ) : (
        <SocialTab
          waitlistName={(() => {
            // Match the runtime share message — name the product, not the headline.
            const c = campaigns.find((c) => c.id === campaignId);
            return c
              ? resolveProductName({
                  productName: c.settings.productName,
                  waitlistName: c.waitlistName,
                })
              : "your waitlist";
          })()}
          shareMessage={shareMessage}
          setShareMessage={(v) => {
            setShareMessage(v);
            setSocialDirty(true);
            setSocialStatus("idle");
          }}
          platforms={platforms}
          togglePlatform={togglePlatform}
          buttonColor={formLook && !branding.embedOwnColours ? formLook.button : branding.widgetButtonColor || "#111827"}
          dirty={socialDirty}
          saveStatus={socialStatus}
          saveError={socialError}
          onSave={saveSocial}
        />
      )}
    </div>
  );
}

function DesignTab({
  surface,
  setSurface,
  ownForm,
  setOwnForm,
  siteForm,
  onAnyPage,
  setOnAnyPage,
  anyPage,
  mode,
  setMode,
  branding,
  updateBranding,
  brandingDirty,
  brandingStatus,
  brandingError,
  onSaveBranding,
  previewUrl,
  snippet,
  hostedUrl,
  languages,
  pageLang,
  setPageLang,
  formLook,
  tidy,
  hideHosted,
}: {
  surface: PreviewSurface;
  setSurface: (s: PreviewSurface) => void;
  ownForm: boolean;
  setOwnForm: (on: boolean) => void;
  siteForm?: { canEdit: boolean; campaignId: string };
  onAnyPage: boolean;
  setOnAnyPage: (on: boolean) => void;
  anyPage?: { canEdit: boolean; campaignId: string; domains: { label: string; href: string }; pages?: boolean; tagAddresses?: boolean; addressHosts?: readonly string[]; editor?: EditorDoor & { open?: boolean } };
  mode: PreviewMode;
  setMode: (m: PreviewMode) => void;
  branding: BrandingDraft;
  updateBranding: (patch: Partial<BrandingDraft>) => void;
  brandingDirty: boolean;
  brandingStatus: SaveStatus;
  brandingError: string | null;
  onSaveBranding: () => void;
  previewUrl: string;
  snippet: string;
  hostedUrl: string;
  /** The launch's languages for the snippet's picker (PAGE_LANGUAGES_ENABLED); absent = no picker. */
  languages?: Array<{ code: string; name: string }>;
  pageLang: string;
  setPageLang: (code: string) => void;
  formLook?: { label: string };
  tidy?: boolean;
  hideHosted?: boolean;
}) {
  const w = ideaWord(useWords().ideas);
  // The colour pickers show unless the embeds take the live page's look.
  const ownColours = !formLook || branding.embedOwnColours;
  const [copied, setCopied] = useState<"snippet" | "link" | null>(null);
  // Build in Antigravity (SITES_EDITOR_DOOR_ENABLED): open at once when a fresh sign in came back to it.
  const [editorOpen, setEditorOpen] = useState(anyPage?.editor?.open === true);
  const isHosted = surface === "hosted";
  const description = isHosted
    ? "Your standalone YouGrow.ai waitlist page — the full experience hosted at /waitlist."
    : WIDGET_TYPE_META[surface].description;
  const links = branding.socialLinks;

  async function copy(text: string, which: "snippet" | "link") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* selectable as a fallback */
    }
  }

  const pillClass = (active: boolean) =>
    `rounded-md border px-3 py-1.5 text-sm ${
      active
        ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
        : "border-neutral-300 dark:border-neutral-700"
    }`;
  const pills = (
    <div className="flex flex-wrap gap-2">
      {SURFACES.filter((s) => !(hideHosted && s.id === "hosted")).map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => {
            setSurface(s.id);
            setOwnForm(false);
            setOnAnyPage(false);
          }}
          className={pillClass(!ownForm && !onAnyPage && s.id === surface)}
        >
          {s.label}
        </button>
      ))}
      {siteForm ? (
        <button
          type="button"
          onClick={() => {
            setOwnForm(true);
            setOnAnyPage(false);
          }}
          className={pillClass(ownForm)}
        >
          Your own form
        </button>
      ) : null}
      {anyPage ? (
        <button
          type="button"
          onClick={() => {
            setOnAnyPage(true);
            setOwnForm(false);
          }}
          className={pillClass(onAnyPage)}
        >
          {PANEL_WORDS.pill}
        </button>
      ) : null}
      {anyPage?.editor ? (
        <button type="button" onClick={() => setEditorOpen(true)} className="rounded-md border border-dashed border-neutral-400 px-3 py-1.5 text-sm dark:border-neutral-600">
          {anyPage.editor.urls.pluginRepo ? MORE_EDITORS_WORDS.button : EDITOR_DOOR_WORDS.button}
        </button>
      ) : null}
      {anyPage?.editor && editorOpen ? <BuildInAntigravity open={editorOpen} onClose={() => setEditorOpen(false)} door={anyPage.editor} ideaWord={w.one} /> : null}
    </div>
  );

  // The code to copy, or Hosted's link: first on the tidier tab, at the bottom as before otherwise.
  const languagePicker = languages && languages.length > 1 ? (
    <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
      The page it goes on is in
      <select value={pageLang} onChange={(e) => setPageLang(e.target.value)} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900">
        <option value="">the visitor&apos;s language</option>
        {languages.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  ) : null;
  const pasteLine = [
    mode === "CHECK" ? FORM_CODE_WORDS.pasteCheck : formCodeLine(FORM_CODE_WORDS.paste, isHosted ? "" : WIDGET_TYPE_META[surface].label),
    formLook && !branding.embedOwnColours ? FORM_CODE_WORDS.look : null,
  ]
    .filter(Boolean)
    .join(" ");
  const codeSection = isHosted ? (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Hosted page</h2>
        <div className="flex gap-2">
          <a
            href={hostedUrl}
            target="_blank"
            rel="noreferrer"
            className="rounded-md border border-neutral-300 px-3 py-1 text-xs dark:border-neutral-700"
          >
            Open ↗
          </a>
          <button
            type="button"
            onClick={() => copy(hostedUrl, "link")}
            className="rounded-md border border-neutral-300 px-3 py-1 text-xs dark:border-neutral-700"
          >
            {copied === "link" ? "Copied" : "Copy link"}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-neutral-900/40">
        <code>{hostedUrl}</code>
      </pre>
      <p className="text-xs text-neutral-500">
        Your standalone waitlist page. Share the link directly, or set it as your
        {` ${w.own} `}Waitlist URL in Settings.
      </p>
    </section>
  ) : tidy ? (
    <section data-yge-form-code="" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{FORM_CODE_WORDS.code}</h2>
        <button
          type="button"
          onClick={() => copy(snippet, "snippet")}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-neutral-900"
        >
          {copied === "snippet" ? FORM_CODE_WORDS.copied : FORM_CODE_WORDS.copy}
        </button>
      </div>
      {languagePicker}
      <pre className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-neutral-900/40">
        <code>{snippet}</code>
      </pre>
      <p className="text-xs text-neutral-500">{pasteLine}</p>
      {mode === "CHECK" ? null : <ReferralLine own={w.own} />}
    </section>
  ) : (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Embed snippet</h2>
        <button
          type="button"
          onClick={() => copy(snippet, "snippet")}
          className="rounded-md border border-neutral-300 px-3 py-1 text-xs dark:border-neutral-700"
        >
          {copied === "snippet" ? "Copied" : "Copy"}
        </button>
      </div>
      {languagePicker}
      <pre className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-neutral-900/40">
        <code>{snippet}</code>
      </pre>
      <p className="text-xs text-neutral-500">
        Paste this where you want the widget to appear. The loader turns the div
        into a self-resizing iframe.
      </p>
      {mode === "CHECK" ? null : <ReferralLine own={w.own} />}
    </section>
  );

  if (onAnyPage && anyPage) {
    return (
      <div className="space-y-6">
        {pills}
        <h3 className="text-sm font-semibold">{PANEL_WORDS.title}</h3>
        <PageKeyPanel campaignId={anyPage.campaignId} canEdit={anyPage.canEdit} domains={anyPage.domains} pages={anyPage.pages} tagAddresses={anyPage.tagAddresses} addressHosts={anyPage.addressHosts} />
      </div>
    );
  }

  if (ownForm && siteForm) {
    return (
      <div className="space-y-6">
        {pills}
        <p className="text-xs text-neutral-500">
          Keep your own sign-up box. Your server sends each email to YouGrow with this {w.own} site key.
          YouGrow sends the confirmation email, and people join once they confirm.
        </p>
        <SiteFormPanel campaignId={siteForm.campaignId} canEdit={siteForm.canEdit} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {pills}
      <p className="text-xs text-neutral-500">{description}</p>

      {!isHosted ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-neutral-500">Mode</span>
            {(
              [
                ["SIGNUP", "Sign-up"],
                ["CHECK", "Check status"],
                ["SUCCESS", "Post sign-up"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={`rounded-md border px-3 py-1 text-xs ${
                  mode === value
                    ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                    : "border-neutral-300 dark:border-neutral-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === "SUCCESS" && tidy ? (
            <p className="text-xs text-neutral-500">
              The screen people see right after joining, with a sample place and referrals. Share buttons come from
              the Social tab. The code to copy stays the sign-up form.
            </p>
          ) : mode === "SUCCESS" ? (
            <p className="text-xs text-neutral-500">
              The payoff screen visitors see right after joining — shown with
              sample position and referral data. Share buttons come from the
              Social tab. The embed snippet below stays the sign-up widget.
            </p>
          ) : null}
        </div>
      ) : null}

      {tidy ? codeSection : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Branding controls */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold">Branding</h2>
          {formLook ? (
            <div data-yge-form-look="" className="space-y-2 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <p>{formLookLine(branding.embedOwnColours ? FORM_LOOK_WORDS.own : FORM_LOOK_WORDS.follows, formLook.label)}</p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0"
                  checked={branding.embedOwnColours}
                  onChange={(e) => updateBranding({ embedOwnColours: e.target.checked })}
                />
                <span>
                  <span className="font-medium">{FORM_LOOK_WORDS.ownLabel}</span>
                  <span className="block text-xs text-neutral-500">{FORM_LOOK_WORDS.ownHint}</span>
                </span>
              </label>
              <p className="text-xs text-neutral-500">{FORM_LOOK_WORDS.shared}</p>
            </div>
          ) : null}
          {ownColours ? (
            <>
              <ColorField
                label="Background colour"
                value={branding.widgetBackgroundColor}
                onChange={(v) => updateBranding({ widgetBackgroundColor: v })}
              />
              <ColorField
                label="Button colour"
                value={branding.widgetButtonColor}
                onChange={(v) => updateBranding({ widgetButtonColor: v })}
              />
              <ColorField
                label="Font colour"
                value={branding.widgetFontColor}
                onChange={(v) => updateBranding({ widgetFontColor: v })}
              />
            </>
          ) : (
            <p className="text-xs text-neutral-500">{FORM_LOOK_WORDS.hidden}</p>
          )}
          <Field
            label="Success message"
            value={branding.statusDescription}
            onChange={(v) => updateBranding({ statusDescription: v })}
            placeholder="You're on the list!"
          />
          <Field
            label="Join button text"
            value={branding.joinButtonLabel}
            onChange={(v) => updateBranding({ joinButtonLabel: v })}
            placeholder="Join the waitlist"
          />
          <SegmentedToggle
            label="Join button shape"
            options={[
              { id: "rounded", label: "Rounded" },
              { id: "pill", label: "Pill" },
            ]}
            value={branding.joinButtonShape}
            onChange={(joinButtonShape) => updateBranding({ joinButtonShape })}
            hint="The docked widget always uses a pill button."
          />
          <SegmentedToggle
            label="Waitlist name size"
            options={SIZE_OPTIONS}
            value={branding.waitlistNameSize}
            onChange={(waitlistNameSize) => updateBranding({ waitlistNameSize })}
          />
          <SegmentedToggle
            label="People count size"
            options={SIZE_OPTIONS}
            value={branding.signupCountSize}
            onChange={(signupCountSize) => updateBranding({ signupCountSize })}
            hint="The line that shows how many people have joined."
          />
          <div className="space-y-2">
            <label className="block text-sm font-medium">Social links</label>
            {links.length === 0 ? (
              <p className="text-sm text-neutral-500">No social links.</p>
            ) : null}
            {links.map((l, i) => (
              <div key={l.id} className="flex items-center gap-2">
                <input
                  value={l.key}
                  onChange={(e) =>
                    updateBranding({
                      socialLinks: links.map((s, idx) =>
                        idx === i ? { ...s, key: e.target.value } : s,
                      ),
                    })
                  }
                  placeholder="Label (e.g. twitter)"
                  aria-label="Social link label"
                  className="w-36 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                />
                <input
                  value={l.value}
                  onChange={(e) =>
                    updateBranding({
                      socialLinks: links.map((s, idx) =>
                        idx === i ? { ...s, value: e.target.value } : s,
                      ),
                    })
                  }
                  placeholder="https://…"
                  aria-label="Social link URL"
                  className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateBranding({ socialLinks: links.filter((_, idx) => idx !== i) })
                  }
                  className="rounded-md border border-red-300 px-2.5 py-2 text-xs text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                updateBranding({ socialLinks: [...links, { id: uid(), key: "", value: "" }] })
              }
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            >
              + Add link
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={branding.removeWidgetHeaders}
              onChange={(e) => updateBranding({ removeWidgetHeaders: e.target.checked })}
              className="h-4 w-4 rounded border-neutral-300"
            />
            <span>Remove widget header (title)</span>
            {isHosted ? (
              <span className="text-xs text-neutral-400">(hosted page always shows it)</span>
            ) : null}
          </label>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onSaveBranding}
              disabled={!brandingDirty || brandingStatus === "saving"}
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              {brandingStatus === "saving" ? "Saving…" : "Save branding"}
            </button>
            {brandingStatus === "saved" && !brandingDirty ? (
              <span className="text-xs text-green-600">Saved.</span>
            ) : brandingDirty ? (
              <span className="text-xs text-neutral-500">Unsaved changes.</span>
            ) : null}
            {brandingStatus === "error" ? (
              <span className="text-xs text-red-600">{brandingError}</span>
            ) : null}
          </div>
        </section>

        {/* Live preview */}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Live preview</h2>
          <div className="sticky top-16 rounded-lg border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900/40">
            <iframe
              key={previewUrl}
              src={previewUrl}
              title="Live preview"
              className="w-full"
              style={{ height: 420, border: 0 }}
            />
          </div>
        </section>
      </div>

      {tidy ? null : codeSection}
    </div>
  );
}

function SocialTab({
  waitlistName,
  shareMessage,
  setShareMessage,
  platforms,
  togglePlatform,
  buttonColor,
  dirty,
  saveStatus,
  saveError,
  onSave,
}: {
  waitlistName: string;
  shareMessage: string;
  setShareMessage: (v: string) => void;
  platforms: SharePlatformId[];
  togglePlatform: (id: SharePlatformId) => void;
  buttonColor: string;
  dirty: boolean;
  saveStatus: SaveStatus;
  saveError: string | null;
  onSave: () => void;
}) {
  const resolved = renderSampleShareMessage(shareMessage || DEFAULT_SHARE_MESSAGE, waitlistName);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-5">
        <div className="space-y-1">
          <label className="text-sm font-medium">Share message</label>
          <textarea
            value={shareMessage}
            onChange={(e) => setShareMessage(e.target.value)}
            rows={3}
            maxLength={280}
            placeholder={DEFAULT_SHARE_MESSAGE}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
          <p className="text-xs text-neutral-500">
            Tokens:{" "}
            <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">
              {"{{first_name}}"}
            </code>{" "}
            <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">
              {"{{current_rank}}"}
            </code>{" "}
            <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">
              {"{{referral_count}}"}
            </code>{" "}
            <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">
              {"{{waitlist_name}}"}
            </code>
            . The referral link is added automatically.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Show these share buttons after signup</p>
          <div className="space-y-1.5">
            {SHARE_PLATFORMS.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={platforms.includes(p.id)}
                  onChange={() => togglePlatform(p.id)}
                />
                <SocialIcon id={p.id} size={16} className="text-neutral-500" />
                <span>{p.label}</span>
                {!p.supportsText ? (
                  <span className="text-xs text-neutral-400">(posts the link only)</span>
                ) : null}
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onSave}
            disabled={!dirty || saveStatus === "saving"}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {saveStatus === "saving" ? "Saving…" : "Save"}
          </button>
          {saveStatus === "saved" ? (
            <span className="text-xs text-green-600">Saved.</span>
          ) : null}
          {saveStatus === "error" ? (
            <span className="text-xs text-red-600">{saveError}</span>
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Post-signup preview</h2>
        <div className="rounded-xl border border-neutral-200 p-5 text-center dark:border-neutral-800">
          <h3 className="mb-4 text-lg font-semibold">You&apos;re on the list!</h3>
          <ShareSection
            referralLink="https://example.com/waitlist?ref=DEMO1234"
            shareMessage={resolved}
            enabledPlatforms={platforms}
            rank={42}
            amountReferred={3}
            hideCounts={false}
            buttonColor={buttonColor}
            messages={getWidgetMessages("en")}
            locale="en"
          />
        </div>
        <p className="text-xs text-neutral-500">
          Sample data — the real widget shows each visitor&apos;s own position and
          link.
        </p>
      </section>
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={HEX_RE.test(value) ? value : "#000000"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} swatch`}
          className="h-9 w-12 cursor-pointer rounded border border-neutral-300 bg-transparent dark:border-neutral-700"
        />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#000000"
          className="w-32 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        />
      </div>
    </div>
  );
}

/** A compact segmented control for a small set of string-literal options. */
function SegmentedToggle<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  hint?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <div className="inline-flex rounded-md border border-neutral-300 p-0.5 dark:border-neutral-700">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`rounded px-3 py-1 text-sm ${
              value === opt.id
                ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                : "text-neutral-600 dark:text-neutral-300"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {hint ? <p className="text-xs text-neutral-400">{hint}</p> : null}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      />
    </div>
  );
}
