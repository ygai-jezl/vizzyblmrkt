import { BLOCK_LIMITS, contactHref, type FooterBlock as Footer } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import type { BlockEdit } from "./edit";
import type { PageWords } from "./types";

export interface FooterLinks {
  /** The brand's privacy policy, else the copy's default; null when there is none. */
  privacyUrl: string | null;
  privacyLabel: string;
  /** Report this page (SITES_PUBLISH_ENABLED), or null. */
  reportHref: string | null;
  /** Made with YouGrow, linking to YouGrow's own address: the Free plan only, else null. */
  madeWithHref: string | null;
}

/**
 * The brand's line and contact, then what every page we host carries: privacy, Report this page,
 * and the Free mark. While editing, the line and contact can be changed and the fixed links show as
 * words, so a click never leaves the editor.
 */
export function FooterBlock({ block, links, t, edit }: { block: Footer; links: FooterLinks; t: PageWords; edit?: BlockEdit }) {
  if (edit) {
    const F = SITE_EDITOR_WORDS.fields;
    return (
      <footer className="ygp-footer">
        <p>{edit({ blockId: block.id, path: "line", value: block.line, label: F.footerLine, max: BLOCK_LIMITS.footerLine, multiline: true })}</p>
        <span>
          {t("page.footer.contact")}: {edit({ blockId: block.id, path: "contact", value: block.contact, label: F.contact, max: BLOCK_LIMITS.contact, multiline: false })}
        </span>
        {links.privacyUrl ? <span>{links.privacyLabel}</span> : null}
        {links.reportHref ? <span>{t("page.footer.report")}</span> : null}
        {links.madeWithHref ? <span>{t("page.footer.madeWith")}</span> : null}
      </footer>
    );
  }
  return (
    <footer className="ygp-footer">
      {block.line ? <p>{block.line}</p> : null}
      {block.contact ? (
        <a href={contactHref(block.contact)} rel="noopener">
          {t("page.footer.contact")}: {block.contact}
        </a>
      ) : null}
      {links.privacyUrl ? (
        <a href={links.privacyUrl} rel="noopener">
          {links.privacyLabel}
        </a>
      ) : null}
      {links.reportHref ? (
        <a href={links.reportHref} rel="nofollow">
          {t("page.footer.report")}
        </a>
      ) : null}
      {links.madeWithHref ? <a href={links.madeWithHref}>{t("page.footer.madeWith")}</a> : null}
    </footer>
  );
}
