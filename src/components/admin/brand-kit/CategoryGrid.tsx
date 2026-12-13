import Link from "next/link";
import {
  LayoutTemplate,
  Hexagon,
  Palette,
  Type,
  MessageSquareQuote,
  Images,
  Component,
  Shapes,
  Sparkles,
  BarChart3,
  Compass,
  FileText,
  Mail,
  Map as MapIcon,
  NotebookPen,
  Paintbrush,
  MonitorSmartphone,
  Plus,
  Binoculars,
  SwatchBook,
  type LucideIcon,
} from "lucide-react";
import {
  BRAND_KIT_IMAGES_ROUTE,
  BRAND_KIT_VOICE_ROUTE,
  BRAND_KIT_LOGOS_ROUTE,
  BRAND_KIT_STEERING_ROUTE,
  BRAND_KIT_FONTS_ROUTE,
  BRAND_KIT_COLOURS_ROUTE,
  BRAND_KIT_ICONS_ROUTE,
  BRAND_KIT_GRAPHICS_ROUTE,
  BRAND_KIT_EMAIL_STYLE_ROUTE,
  BRAND_KIT_IMAGE_STYLE_ROUTE,
  BRAND_KIT_SCREENSHOTS_ROUTE,
  BRAND_KIT_LOOK_ROUTE,
  BRAND_KIT_MAP_ROUTE,
  BRAND_KIT_NOTES_ROUTE,
  BRAND_KIT_COMPETITORS_ROUTE,
  isBrandVoiceUiEnabled,
  isBrandKitLogosUiEnabled,
  isContentSteeringUiEnabled,
  isBrandFontsUiEnabled,
  isBrandColorsUiEnabled,
  isBrandAssetsUiEnabled,
} from "@/lib/content/brandKit";
import { isEmailStyleUiEnabled } from "@/lib/email/flags";
import { isBrandMapUiEnabled } from "@/lib/brandMap/flags";
import { isBrandNotesUiEnabled } from "@/lib/brandNotes/flags";
import { isCompetitorsUiEnabled } from "@/lib/competitors/flags";
import { isBrandImageStyleUiEnabled } from "@/lib/content/imageStyle/flags";
import { isSitesLooksEnabled } from "@/lib/sites/flags";

export interface Category {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Set on the one active category ("Images"). Others are placeholders. */
  href?: string;
}

/**
 * The Canva-style Brand Kit category grid. v1: only "Images" is a live link; the rest
 * are non-functional "Coming soon" cards. "Photos" is renamed to "Images" (our library
 * is AI-generated image ASSETS, not stock photos).
 */
export const CATEGORIES: Category[] = [
  { key: "brand-templates", label: "Brand Templates", icon: LayoutTemplate },
  {
    key: "logos",
    label: "Logos",
    icon: Hexagon,
    href: isBrandKitLogosUiEnabled() ? BRAND_KIT_LOGOS_ROUTE : undefined,
  },
  {
    key: "colours",
    label: "Colours",
    icon: Palette,
    href: isBrandColorsUiEnabled() ? BRAND_KIT_COLOURS_ROUTE : undefined,
  },
  {
    key: "fonts",
    label: "Fonts",
    icon: Type,
    href: isBrandFontsUiEnabled() ? BRAND_KIT_FONTS_ROUTE : undefined,
  },
  {
    key: "brand-voice",
    label: "Brand voice",
    icon: MessageSquareQuote,
    href: isBrandVoiceUiEnabled() ? BRAND_KIT_VOICE_ROUTE : undefined,
  },
  // Hidden (not "Soon") while the Email style flag is off.
  ...(isEmailStyleUiEnabled()
    ? [{ key: "email-style", label: "Email style", icon: Mail, href: BRAND_KIT_EMAIL_STYLE_ROUTE }]
    : []),
  // Hidden (not "Soon") while the Image style switch is off.
  ...(isBrandImageStyleUiEnabled()
    ? [
        { key: "image-style", label: "Image style", icon: Paintbrush, href: BRAND_KIT_IMAGE_STYLE_ROUTE },
        { key: "screenshots", label: "Screenshots", icon: MonitorSmartphone, href: BRAND_KIT_SCREENSHOTS_ROUTE },
      ]
    : []),
  // Hidden (not "Soon") while the brand's look is off (SITES_LOOKS_ENABLED, a server switch).
  ...(isSitesLooksEnabled() ? [{ key: "look", label: "Look", icon: SwatchBook, href: BRAND_KIT_LOOK_ROUTE }] : []),
  // Hidden (not "Soon") while the Brand map flag is off.
  ...(isBrandMapUiEnabled() ? [{ key: "brand-map", label: "Brand map", icon: MapIcon, href: BRAND_KIT_MAP_ROUTE }] : []),
  ...(isBrandNotesUiEnabled() ? [{ key: "notes", label: "What we've seen", icon: NotebookPen, href: BRAND_KIT_NOTES_ROUTE }] : []),
  ...(isCompetitorsUiEnabled() ? [{ key: "competitors", label: "Competitors", icon: Binoculars, href: BRAND_KIT_COMPETITORS_ROUTE }] : []),
  { key: "images", label: "Images", icon: Images, href: BRAND_KIT_IMAGES_ROUTE },
  {
    key: "content-steering",
    label: "Content Steering",
    icon: Compass,
    href: isContentSteeringUiEnabled() ? BRAND_KIT_STEERING_ROUTE : undefined,
  },
  { key: "components", label: "Components", icon: Component },
  {
    key: "graphics",
    label: "Graphics",
    icon: Shapes,
    href: isBrandAssetsUiEnabled() ? BRAND_KIT_GRAPHICS_ROUTE : undefined,
  },
  {
    key: "icons",
    label: "Icons",
    icon: Sparkles,
    href: isBrandAssetsUiEnabled() ? BRAND_KIT_ICONS_ROUTE : undefined,
  },
  { key: "charts", label: "Charts", icon: BarChart3 },
];

function CategoryCard({ category }: { category: Category }) {
  const Icon = category.icon;
  const inner = (
    <>
      <div className="mb-3 grid h-24 place-items-center rounded-lg bg-neutral-50 dark:bg-neutral-900">
        <Icon
          size={30}
          className={
            category.href
              ? "text-neutral-500 transition-colors group-hover:text-neutral-900 dark:group-hover:text-neutral-100"
              : "text-neutral-300 dark:text-neutral-600"
          }
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{category.label}</span>
        {category.href ? null : (
          <span className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
            Soon
          </span>
        )}
      </div>
    </>
  );

  if (category.href) {
    return (
      <Link
        href={category.href}
        className="group flex flex-col rounded-xl border border-neutral-200 p-3 transition-colors hover:border-neutral-300 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:border-neutral-700 dark:hover:bg-neutral-900/50"
      >
        {inner}
      </Link>
    );
  }
  return (
    <div
      aria-disabled
      className="flex cursor-not-allowed flex-col rounded-xl border border-neutral-200 p-3 opacity-60 dark:border-neutral-800"
    >
      {inner}
    </div>
  );
}

/** Nav v2 phase 3: the guidelines PDF (was Account → Brand) is a Brand category. */
const GUIDELINES: Category = { key: "guidelines", label: "Guidelines", icon: FileText, href: "/admin/brand-kit/guidelines" };
/** Outputs, not brand inputs: phase 3 files them under Content (Library) and Insights. */
const MOVED = new Set(["images", "content-steering"]);

/** The Competitors card is Who we watch while Publishers are on (its tabs hold both lists). Pure. */
export function withWatchName(categories: readonly Category[], whoWeWatch: boolean): Category[] {
  return categories.map((c) => (whoWeWatch && c.key === "competitors" ? { ...c, label: "Who we watch" } : c));
}

/**
 * `whoWeWatch` is isPublishersEnabled(), a server switch worked out by the page: the Competitors
 * card reads Who we watch, with the same route and icon. Off: Competitors, as before.
 */
export function CategoryGrid({ phase3 = false, whoWeWatch = false }: { phase3?: boolean; whoWeWatch?: boolean }) {
  const categories = withWatchName(CATEGORIES, whoWeWatch);
  if (phase3) {
    // Only what works: no "Soon" tiles, no placeholder "New category".
    const live = [GUIDELINES, ...categories.filter((c) => c.href && !MOVED.has(c.key))];
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {live.map((c) => (
          <CategoryCard key={c.key} category={c} />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {categories.map((c) => (
        <CategoryCard key={c.key} category={c} />
      ))}
      {/* "New category" — dashed empty-state affordance (non-functional in v1). */}
      <div
        aria-disabled
        className="flex cursor-not-allowed flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-neutral-300 p-3 text-neutral-400 opacity-70 dark:border-neutral-700"
      >
        <Plus size={24} />
        <span className="text-sm">New category</span>
      </div>
    </div>
  );
}
