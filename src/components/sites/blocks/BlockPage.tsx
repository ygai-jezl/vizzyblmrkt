import type { ReactNode } from "react";
import type { PageTokens } from "@/lib/looks/tokens";
import { blockPageCss } from "@/lib/sites/blocks/layouts";
import { blockOf, isBlockShown, type PageDraft } from "@/lib/sites/blocks/schema";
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
}

/**
 * An idea's page drawn from its blocks in its look (SITES_BLOCKS_ENABLED): one `<style>` with the
 * look's variables and layout, the Hero and the Waitlist together (Showcase sets them side by
 * side), then Count, Proof and FAQ when shown, then the footer. Every word is drawn as text.
 *
 * While editing, a block the brand hid stays out, as visitors would see it, but Count shows before
 * anyone has joined, and Proof and FAQ show with their empty quotes and questions, so each can be
 * filled in place.
 */
export function BlockPage({ draft, tokens, locale, dir, brandName, t, count, notes, form, footer, before, edit }: BlockPageProps) {
  const countBlock = blockOf(draft, "count");
  const proof = blockOf(draft, "proof");
  const faq = blockOf(draft, "faq");
  const showCount = edit ? !countBlock.hidden : count !== null && isBlockShown(countBlock);
  const showProof = edit ? !proof.hidden && proof.quotes.length > 0 : isBlockShown(proof);
  const showFaq = edit ? !faq.hidden && faq.items.length > 0 : isBlockShown(faq);
  return (
    <div className="ygp" data-look={tokens.key} lang={locale} dir={dir}>
      <style>{blockPageCss(tokens)}</style>
      {before}
      <main className="ygp-main">
        <div className="ygp-top">
          <Hero block={blockOf(draft, "hero")} logoUrl={tokens.logoUrl} brandName={brandName} edit={edit} />
          <WaitlistBlock block={blockOf(draft, "waitlist")} notes={notes} edit={edit}>
            {form}
          </WaitlistBlock>
        </div>
        {showCount ? <CountBlock block={countBlock} count={count ?? ""} edit={edit} /> : null}
        {showProof ? <ProofBlock block={proof} label={t("page.proof.label")} edit={edit} /> : null}
        {showFaq ? <FaqBlock block={faq} heading={t("page.faq.heading")} edit={edit} /> : null}
      </main>
      <FooterBlock block={blockOf(draft, "footer")} links={footer} t={t} edit={edit} />
    </div>
  );
}
