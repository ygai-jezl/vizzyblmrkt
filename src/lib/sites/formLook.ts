import type { CSSProperties } from "react";
import { lookVariables } from "@/lib/looks/css";
import type { PageLookKey } from "@/lib/looks/keys";
import type { PageTokens } from "@/lib/looks/tokens";
import type { ConfigurationStyle } from "@/lib/types/campaign";

/**
 * One design for the form (SITES_FORM_FOLLOWS_PAGE_ENABLED). Once an idea's page is live, its
 * embeds draw with the colours its Waitlist block has on the page: the ground behind the form, the
 * text, the fields and the button, from the same `--yg-*` variables and the same rules the page
 * uses (formColourRules), so the two can't drift apart. An idea whose colours a person changed
 * keeps them until someone turns own colours off. Pure and client safe.
 */

/** The button colour every new idea starts with: not a colour a person chose. */
export const STARTING_BUTTON = "#111827";

type Colours = Pick<ConfigurationStyle, "widgetBackgroundColor" | "widgetButtonColor" | "widgetFontColor" | "embedOwnColours">;

/** Whether a person changed the idea's colours on Embed & Design: a background, a font colour, or a button other than the starting one. */
export function hasOwnColours(style: Colours): boolean {
  const set = (v: string | undefined) => Boolean(v?.trim());
  const button = style.widgetButtonColor?.trim().toLowerCase();
  return set(style.widgetBackgroundColor) || set(style.widgetFontColor) || (Boolean(button) && button !== STARTING_BUTTON);
}

/**
 * Whether the embeds keep the idea's own colours: its setting once someone sets it, else whether
 * a person already changed them, so an embed styled before this came keeps looking as it did.
 */
export function usesOwnColours(style: Colours): boolean {
  return style.embedOwnColours ?? hasOwnColours(style);
}

/** The variables the form's colours read: only colours, never fonts or sizes, which the host page keeps. */
const FORM_VARIABLES = new Set(["--yg-ground", "--yg-ink", "--yg-muted", "--yg-border", "--yg-accent", "--yg-accent-text"]);

/** The class an embed's form sits in while it follows the page. */
export const FORM_LOOK_CLASS = "ygf";

export interface FormLook {
  key: PageLookKey;
  /** What the form sits on, as on the page: the look's card, or its page ground for Paper, which draws the form straight on the page. */
  ground: string;
  ink: string;
  button: string;
  /** The `--yg-*` variables, each value checked as six digit hex. */
  style: CSSProperties;
}

/** What an embed draws with to match the page's Waitlist block in this look. */
export function formLookOf(t: PageTokens): FormLook {
  const vars = Object.fromEntries(lookVariables(t).filter(([name]) => FORM_VARIABLES.has(name)));
  return {
    key: t.key,
    ground: t.key === "paper" ? t.ground : t.surface,
    ink: t.ink,
    button: t.button.fill,
    style: vars as CSSProperties,
  };
}

/**
 * The rules that repaint the form's own parts (src/components/waitlist), which carry colours of
 * their own, from the `--yg-*` variables inside `scope`. The page's Waitlist block and the embeds
 * that follow it both use these.
 */
export function formColourRules(scope: string): string {
  const within = (selectors: string) =>
    selectors
      .split(",")
      .map((s) => `${scope} ${s}`)
      .join(",");
  return [
    `${within("input,select,textarea")}{background:var(--yg-ground)!important;color:var(--yg-ink)!important;border-color:var(--yg-border)!important}`,
    `${within("label,.text-neutral-900")}{color:var(--yg-ink)!important}`,
    `${within(".text-neutral-500,.text-neutral-400")}{color:var(--yg-muted)!important}`,
    `${within(".border-neutral-200,.border-neutral-300")}{border-color:var(--yg-border)!important}`,
    `${within("button.text-white:not(.bg-neutral-900)")}{color:var(--yg-accent-text)!important}`,
  ].join("\n");
}
