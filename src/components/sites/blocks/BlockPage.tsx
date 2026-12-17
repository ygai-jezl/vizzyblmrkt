import type { ReactNode } from "react";
import type { PageTokens } from "@/lib/looks/tokens";
import { blockPageCss } from "@/lib/sites/blocks/layouts";
import { blockOf, isBlockShown, shownWhileEditing, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { CountBlock } from "./CountBlock";
import type { BlockEdit } from "./edit";
import { FaqBlock } from "./FaqBlock";
import { FooterBlock, type FooterLinks } from "./FooterBlock";
import { Hero } from "./Hero";
import { ProofBlock } from "./ProofBlock";
import type { PageWords } from "./types";
import { WaitlistBlock } from "./WaitlistBlock";

export interface BlockPageProps {
  draft: PageDraft;
  /** The look's tokens, for the draft's look. */
  tokens: PageTokens;
  locale: string;
  dir: "ltr" | "rtl";
  brandName: string;
  t: PageWords;
  /** How many have joined, formatted, or null when the idea hides counts or no one has joined yet. */
  count: string | null;
  /** Lines the idea's status adds under the Waitlist block's heading. */
  notes: string[];
  /** The form, You're in, the closed state or Get started, drawn by the caller. */
  form: ReactNode;
  footer: FooterLinks;
  /** Anything that goes first, such as the visit beacon. */
  before?: ReactNode;
  /** The editor's fields (SITES_EDITOR_ENABLED); none on the public page. */
  edit?: BlockEdit;
  /**
   * What the editor draws around each block it shows, to select it (VIZZY_SITES_ENABLED); none on
   * the public page, so its markup stays exactly as it is.
   */
  frame?: (block: Block, node: ReactNode) => ReactNode;
}

/**
 * An idea's page drawn from its blocks in its look (SITES_BLOCKS_ENABLED): one `<style>` with the
 * look's variables and layout, the Hero and the Waitlist together (Showcase sets them side by
 * side), then Count, Proof and FAQ when shown, then the footer. Every word is drawn as text.
 *
 * While editing, a block the brand hid stays out, as visitors would see it, but Count shows before
 * anyone has joined, and Proof and FAQ show with their empty quotes and questions, so each can be
 * filled in place (shownWhileEditing).
 */
export function BlockPage({ draft, tokens, locale, dir, brandName, t, count, notes, form, footer, before, edit, frame }: BlockPageProps) {
  const countBlock = blockOf(draft, "count");
  const proof = blockOf(draft, "proof");
  const faq = blockOf(draft, "faq");
  const hero = blockOf(draft, "hero");
  const waitlist = blockOf(draft, "waitlist");
  const footerBlock = blockOf(draft, "footer");
  const showCount = edit ? shownWhileEditing(countBlock) : count !== null && isBlockShown(countBlock);
  const showProof = edit ? shownWhileEditing(proof) : isBlockShown(proof);
  const showFaq = edit ? shownWhileEditing(faq) : isBlockShown(faq);
  const framed = (block: Block, node: ReactNode) => (frame ? frame(block, node) : node);
  return (
    <div className="ygp" data-look={tokens.key} lang={locale} dir={dir}>
      <style>{blockPageCss(tokens)}</style>
      {before}
      <main className="ygp-main">
        <div className="ygp-top">
          {framed(hero, <Hero block={hero} logoUrl={tokens.logoUrl} brandName={brandName} edit={edit} />)}
          {framed(
            waitlist,
            <WaitlistBlock block={waitlist} notes={notes} edit={edit}>
              {form}
            </WaitlistBlock>,
          )}
        </div>
        {showCount ? framed(countBlock, <CountBlock block={countBlock} count={count ?? ""} edit={edit} />) : null}
        {showProof ? framed(proof, <ProofBlock block={proof} label={t("page.proof.label")} edit={edit} />) : null}
        {showFaq ? framed(faq, <FaqBlock block={faq} heading={t("page.faq.heading")} edit={edit} />) : null}
      </main>
      {framed(footerBlock, <FooterBlock block={footerBlock} links={footer} t={t} edit={edit} />)}
    </div>
  );
}
