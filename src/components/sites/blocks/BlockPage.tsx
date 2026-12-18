import { Fragment, type ReactNode } from "react";
import type { PageTokens } from "@/lib/looks/tokens";
import { blockPageCss, type PageCssKey } from "@/lib/sites/blocks/layouts";
import { shownPicture, type PagePictures } from "@/lib/sites/blocks/pictures";
import { blockOf, isBlockShown, shownWhileEditing, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { BenefitsBlock } from "./BenefitsBlock";
import { CountBlock } from "./CountBlock";
import type { BlockEdit } from "./edit";
import { FaqBlock } from "./FaqBlock";
import { FooterBlock, type FooterLinks } from "./FooterBlock";
import { Hero } from "./Hero";
import { HowItWorksBlock } from "./HowItWorksBlock";
import { ImageBandBlock } from "./ImageBandBlock";
import { ProblemBlock } from "./ProblemBlock";
import { ProofBlock } from "./ProofBlock";
import { LeaderboardBlock } from "./LeaderboardBlock";
import { StatusCheckBlock } from "./StatusCheckBlock";
import type { LeaderboardRow, PageWords, StatusParts } from "./types";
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
  /**
   * Check your place, drawn by the caller: its link goes under the form, or the Status check block
   * shows it open. None when the visitor already sees their place (You're in).
   */
  status?: StatusParts | null;
  /** The idea's leaderboard rows, read when the page is drawn; null when the idea has no leaderboard. */
  leaderboard?: LeaderboardRow[] | null;
  /** The brand's page pictures the draft holds, by id: a picture not here isn't drawn. */
  pictures?: PagePictures;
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

/** What `drawBlock` needs besides the block: the parts of BlockPageProps every block may use. */
type DrawParts = Pick<BlockPageProps, "tokens" | "brandName" | "t" | "count" | "notes" | "form" | "footer" | "edit" | "status" | "leaderboard" | "pictures"> & {
  /** The Status check block is drawn, so the Waitlist leaves out its own link. */
  statusOnPage?: boolean;
};

/** One block as visitors see it, or null when there is nothing to draw (Count before anyone joined). */
export function drawBlock(block: Block, p: DrawParts): ReactNode {
  switch (block.kind) {
    case "hero":
      return <Hero block={block} logoUrl={p.tokens.logoUrl} brandName={p.brandName} picture={shownPicture(block.picture, p.pictures)} edit={p.edit} />;
    case "waitlist":
      return (
        <WaitlistBlock block={block} notes={p.notes} edit={p.edit}>
          {p.form}
          {p.statusOnPage ? null : p.status?.link}
        </WaitlistBlock>
      );
    case "count":
      return p.edit || p.count !== null ? <CountBlock block={block} count={p.count ?? ""} edit={p.edit} /> : null;
    case "proof":
      return <ProofBlock block={block} label={p.t("page.proof.label")} edit={p.edit} />;
    case "faq":
      return <FaqBlock block={block} heading={p.t("page.faq.heading")} edit={p.edit} />;
    case "footer":
      return <FooterBlock block={block} links={p.footer} t={p.t} edit={p.edit} />;
    case "problem":
      return <ProblemBlock block={block} edit={p.edit} />;
    case "how_it_works":
      return <HowItWorksBlock block={block} edit={p.edit} />;
    case "benefits":
      return <BenefitsBlock block={block} edit={p.edit} />;
    case "leaderboard":
      // The editor draws it even while the idea's leaderboard is off, so it can still be moved,
      // hidden or removed; visitors only see it once it has rows.
      if (p.edit) return <LeaderboardBlock block={block} rows={p.leaderboard ?? []} edit={p.edit} />;
      return p.leaderboard && p.leaderboard.length > 0 ? <LeaderboardBlock block={block} rows={p.leaderboard} edit={p.edit} /> : null;
    case "status_check":
      return p.status ? (
        <StatusCheckBlock block={block} edit={p.edit}>
          {p.status.open}
        </StatusCheckBlock>
      ) : null;
    case "image_band": {
      // A picture the brand has deleted since isn't drawn; while editing, the band says it has none.
      const picture = shownPicture(block.picture, p.pictures);
      return picture || p.edit ? <ImageBandBlock block={block} picture={picture} edit={p.edit} /> : null;
    }
  }
}

/** The style rules a page needs: its kinds of block, and the Hero's picture when it draws one. */
function cssKeys(draft: PageDraft, pictures: PagePictures | undefined): PageCssKey[] {
  const keys: PageCssKey[] = draft.blocks.map((b) => b.kind);
  if (shownPicture(blockOf(draft, "hero").picture, pictures)) keys.push("hero_picture");
  return keys;
}

/**
 * An idea's page drawn from its blocks in its look (SITES_BLOCKS_ENABLED): one `<style>` with the
 * look's variables and layout, then the blocks in the draft's order, then the footer. When the
 * Waitlist is drawn straight after the Hero the two go together (Showcase sets them side by side);
 * otherwise each takes the full width. Every word is drawn as text.
 *
 * While editing, a block the brand hid stays out, as visitors would see it, but Count shows before
 * anyone has joined, a Leaderboard shows with no rows, and Proof and FAQ show with their empty
 * quotes and questions, so each can be filled in place (shownWhileEditing).
 */
export function BlockPage(props: BlockPageProps) {
  const { draft, tokens, locale, dir, before, edit, frame } = props;
  const footerBlock = blockOf(draft, "footer");
  const framed = (block: Block, node: ReactNode) => (frame ? frame(block, node) : node);
  const shows = (block: Block) => (edit ? shownWhileEditing(block) : isBlockShown(block));
  const parts: DrawParts = { ...props, statusOnPage: !!props.status && draft.blocks.some((b) => b.kind === "status_check" && shows(b)) };
  const drawn: Array<{ block: Block; node: ReactNode }> = [];
  for (const block of draft.blocks) {
    if (block.kind === "footer" || !shows(block)) continue;
    const node = drawBlock(block, parts);
    if (node !== null) drawn.push({ block, node: framed(block, node) });
  }
  const main: ReactNode[] = [];
  for (let i = 0; i < drawn.length; i++) {
    const { block, node } = drawn[i]!;
    const next = drawn[i + 1];
    if (block.kind === "hero" && next?.block.kind === "waitlist") {
      main.push(
        <div className="ygp-top" key={`${block.id}+${next.block.id}`}>
          {node}
          {next.node}
        </div>,
      );
      i++;
    } else main.push(<Fragment key={block.id}>{node}</Fragment>);
  }
  return (
    <div className="ygp" data-look={tokens.key} lang={locale} dir={dir}>
      <style>{blockPageCss(tokens, cssKeys(draft, props.pictures))}</style>
      {before}
      <main className="ygp-main">{main}</main>
      {framed(footerBlock, drawBlock(footerBlock, parts))}
    </div>
  );
}
