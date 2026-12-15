import { contactHref, type FooterBlock as Footer } from "@/lib/sites/blocks/schema";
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

/** The brand's line and contact, then what every page we host carries: privacy, Report this page, and the Free mark. */
export function FooterBlock({ block, links, t }: { block: Footer; links: FooterLinks; t: PageWords }) {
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
