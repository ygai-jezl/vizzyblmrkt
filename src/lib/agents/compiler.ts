import type { Campaign } from "@/lib/types/campaign";
import type { EmailContent } from "@/lib/types/email";
import {
  renderMergeVars,
  toMailchimpMergeTags,
  type MergeContext,
  type FooterMergeValues,
} from "@/lib/email/mergeVars";
import {
  wrap,
  looksHtml,
  paragraphize,
  bodyToHtml,
  htmlToText,
  escapeHtml,
  renderFooter,
  hasFooter,
  type EmailLanguage,
} from "@/lib/email/emailRender";
import type { ResolvedEmailStyle } from "@/lib/email/emailStyle";

/**
 * Agent 4 — deterministic compiler / QA gate. Turns authored EmailContent into a
 * ready-to-send payload for the right channel:
 *   - compileBroadcast    → MailChimp campaign HTML (merge TAGS, audience-wide)
 *   - compileJourneyEmail → fully-rendered HTML for ONE recipient (Mandrill)
 * and runs a light brand-safety check (strictest for ENTERPRISE_TRUST).
 *
 * An optional resolved Email style adds the header band (see wrap()) and, with a
 * theme, its page, card and fonts (the appended footer too); none = today's
 * output. Pure: the style arrives as data, never read from env here.
 */
export interface CompiledEmail {
  subject: string;
  html: string;
  text?: string;
  warnings: string[];
}

/** What a broadcast reads from where it goes: a launch, or the brand's newsletter standing in for one. */
export type BroadcastSource = Pick<Campaign, "productName" | "waitlistName" | "strategy">;

/** Broadcast: recipients come from the audience; personalise via merge tags. */
export function compileBroadcast(
  content: EmailContent,
  campaign: BroadcastSource,
  footer?: FooterMergeValues,
  style?: ResolvedEmailStyle | null,
  /** Tags the links to the brand's own pages in HTML (LINK_TAGS_ENABLED). Absent: links as they are. */
  tagLinks?: (html: string) => string,
): CompiledEmail {
  const subject = toMailchimpMergeTags(content.subject, campaign, footer);
  const bodyHasFooter = hasFooter(content.body); // check the RAW body (pre-translation)
  // Links in HTML are tagged as the author wrote them, before the merge tags go in. Plain text is
  // made into HTML first, as it always is: whole, with the names filled in escaped along with it.
  const tagFirst = tagLinks && looksHtml(content.body);
  const body = toMailchimpMergeTags(tagFirst ? tagLinks(content.body) : content.body, campaign, footer);
  let inner = bodyToHtml(body);
  if (tagLinks && !tagFirst) inner = tagLinks(inner);
  // Guarantee exactly one mandatory footer: the editor's locked Footer block
  // already renders one; otherwise append it here so even a raw-body broadcast
  // carries the consistent footer + unsubscribe.
  if (!bodyHasFooter) {
    inner += toMailchimpMergeTags(renderFooter(null, { style }), campaign, footer);
  }
  return {
    subject,
    // The band goes on after the merge-tag pass, so {{…}} in a company name stays literal.
    html: wrap(inner, content.heroImageUrl ?? null, { style }),
    warnings: qaWarnings(content, campaign),
  };
}

/**
 * Journey step: render every {{var}} for the specific recipient. A `preheader` (plain text)
 * sets the inbox preview; with a style and none, wrap() derives it from the body.
 */
export function compileJourneyEmail(
  content: EmailContent,
  mergeCtx: MergeContext,
  style?: ResolvedEmailStyle | null,
  preheader?: string | null,
  /** Sent in another language (ASSET_TRANSLATIONS_ENABLED): `content` holds its words. Absent: as today. */
  language?: EmailLanguage | null,
): CompiledEmail {
  // Subject is plain text (Mandrill's subject field) — render raw.
  const subject = renderMergeVars(content.subject, mergeCtx);
  // Body: escape the subscriber-controlled VALUES (firstName/metadata/…) to block
  // stored-XSS, but never the author's own markup. For an HTML template, escape
  // values at substitution and keep tags; for plain text, substitute raw then
  // escape the whole thing once (avoids double-escaping).
  //
  // Mandatory footer: the editor's locked Footer block already emits one (its
  // {{tokens}} resolve in the body pass); otherwise append our footer HTML and
  // resolve its tokens (single pass over each fragment — never double-render, so
  // a subscriber value that literally contains "{{...}}" can't be re-processed).
  let inner: string;
  if (looksHtml(content.body)) {
    const raw = hasFooter(content.body) ? content.body : content.body + renderFooter(null, { style, words: language?.footer });
    inner = renderMergeVars(raw, mergeCtx, escapeHtml);
  } else {
    const bodyHtml = paragraphize(escapeHtml(renderMergeVars(content.body, mergeCtx)));
    const footerHtml = renderMergeVars(renderFooter(null, { style, words: language?.footer }), mergeCtx, escapeHtml);
    inner = bodyHtml + footerHtml;
  }
  const hero = content.heroImageUrl ?? null;
  // text/plain comes from the plain document: the band and the preheader aren't copy.
  const unstyled = wrap(inner, hero);
  const lang = language ? { lang: language.lang, dir: language.dir } : {};
  return {
    subject,
    html: style || preheader || language ? wrap(inner, hero, { style, preheader, ...lang }) : unstyled,
    text: htmlToText(unstyled),
    warnings: qaWarnings(content, mergeCtx.campaign),
  };
}

// ---- QA gate --------------------------------------------------------------

function qaWarnings(content: EmailContent, campaign: Pick<Campaign, "strategy">): string[] {
  const w: string[] = [];
  if (!content.subject.trim()) w.push("empty_subject");
  if (!content.body.trim()) w.push("empty_body");
  // ENTERPRISE_TRUST pairs with the strictest brand-safety gate (see campaign.ts).
  if (campaign.strategy?.brandTone === "ENTERPRISE_TRUST") {
    // `\p{Lu}` (any Unicode uppercase letter) catches shouting in every cased
    // script — Latin-with-accents, Greek, Cyrillic — not just ASCII. Caseless
    // scripts (Arabic, CJK, Hebrew, Devanagari) have no uppercase, so shouting
    // isn't expressible via case there and correctly never trips this check.
    if (/\p{Lu}{6,}/u.test(content.subject)) w.push("subject_shouting");
    // Count ASCII and full-width (CJK) exclamation marks.
    if ((content.subject.match(/[!！]/g)?.length ?? 0) > 1) {
      w.push("subject_excess_exclamation");
    }
  }
  return w;
}

// ---- HTML assembly ---------------------------------------------------------
// wrap/looksHtml/paragraphize/bodyToHtml/htmlToText/escapeHtml now live in
// src/lib/email/emailRender.ts (shared with the visual layout editor's preview).
