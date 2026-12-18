import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { TEXT_CONTRAST, type PageTokens } from "@/lib/looks/tokens";
import { contrastBetween } from "@/lib/raise/docs/theme";
import type { PageCheck } from "@/lib/types/sitePage";
import { PAGE_WEIGHT_BUDGET, textPairs } from "../blocks/layouts";
import { PAGE_PICTURES_BUDGET, shownPicture, type PagePictures } from "../blocks/pictures";
import { blockOf, findBlock, isSafeLink, type Block, type PageDraft } from "../blocks/schema";
import { CHECK_WORDS, checkLine } from "../words";

/**
 * What stops Publish and what is advice (learning line page_checks): one fixed floor, the same for
 * every brand, run on every change to the draft and again on Publish and Restore. Pure: the runner
 * (checkRunner.ts) gathers what it reads.
 *
 * | Check                     | Stops Publish                                                |
 * | ------------------------- | ------------------------------------------------------------ |
 * | privacy policy link       | when there is none; advice when only the copy's default      |
 * | consent words on the form | when the copy shows them and the form has none; advice when the copy has them off |
 * | text readable (4.5 to 1)  | yes                                                          |
 * | the Hero's heading        | yes: it is the page's one main heading                       |
 * | house words               | advice (on a quote: edit or remove it yourself)              |
 * | page weight               | advice                                                       |
 * | links well formed         | yes                                                          |
 * | a Leaderboard to show     | advice, when the page has one and the idea has no leaderboard |
 * | a picture's description   | advice, for each picture shown with none                     |
 * | pictures' weight          | advice, past PAGE_PICTURES_BUDGET                            |
 *
 * The page's one main heading is the Hero's: no other block draws a level one heading, which the
 * blocks' tests hold for every block in every look.
 */

export interface CheckInput {
  draft: PageDraft;
  /** The look's tokens for the draft's look; null when this build doesn't know the look. */
  tokens: PageTokens | null;
  privacy: { own: boolean; fallback: boolean };
  consent: { copyShows: boolean; formHas: boolean };
  /** About how much the page weighs, in bytes. */
  weightBytes: number;
  /** Where the brand sets its privacy policy link. */
  privacyPlace: string;
  /** Whether the idea has a leaderboard for a Leaderboard block to show. */
  leaderboard: boolean;
  /** The brand's page pictures the draft holds, by id; none before pictures. */
  pictures?: PagePictures;
  /** Pictures the draft holds that were surely deleted (a read that failed isn't one). */
  gonePictures?: readonly string[];
}

export { PAGE_PICTURES_BUDGET };

/** Bytes as whole KB, as the checks say them. */
const kb = (bytes: number) => Math.max(1, Math.round(bytes / 1000)).toLocaleString("en-GB");

/** The pictures visitors see: the Hero's, and a shown Image band's, each once, where the page finds them. */
function shownPictures(draft: PageDraft, pictures: PagePictures | undefined): Array<{ blockId: string; blockName: string; field: string; description: string; id: string; byteSize: number }> {
  const out: Array<{ blockId: string; blockName: string; field: string; description: string; id: string; byteSize: number }> = [];
  for (const block of draft.blocks) {
    if (block.kind !== "hero" && block.kind !== "image_band") continue;
    if (block.kind === "image_band" && block.hidden) continue;
    const found = shownPicture(block.picture, pictures);
    if (!found || !block.picture) continue;
    out.push({ blockId: block.id, blockName: BLOCK_NAMES[block.kind], field: `The ${BLOCK_NAMES[block.kind]}'s picture`, description: block.picture.description, id: block.picture.id, byteSize: found.byteSize });
  }
  return out;
}

/** Each block's name as the editor shows it. */
const BLOCK_NAMES: Record<Block["kind"], string> = {
  hero: "Hero",
  waitlist: "Waitlist",
  count: "Count",
  proof: "Proof",
  faq: "FAQ",
  footer: "Footer",
  problem: "Problem",
  how_it_works: "How it works",
  benefits: "Benefits",
  leaderboard: "Leaderboard",
  status_check: "Status check",
  image_band: "Image band",
};

/** Each field's name, for the house words check. */
const FIELD_NAMES: Record<string, string> = {
  eyebrow: "The Hero's short line",
  heading: "The heading",
  lede: "The Hero's line",
  button: "The button",
  line: "The line",
  quote: "A quote",
  name: "A name",
  from: "Where a quote is from",
  question: "A question",
  answer: "An answer",
  body: "The paragraph",
  title: "A title",
  caption: "The caption",
  description: "A picture's description",
};

function fieldsOf(block: Block): Array<[string, string]> {
  switch (block.kind) {
    case "hero":
      return [["eyebrow", block.eyebrow], ["heading", block.heading], ["lede", block.lede], ["button", block.button]];
    case "waitlist":
      return [["heading", block.heading], ["line", block.line]];
    case "count":
      return [["line", block.line]];
    case "proof":
      return block.quotes.flatMap((q): Array<[string, string]> => [["quote", q.quote], ["name", q.name], ["from", q.from]]);
    case "faq":
      return block.items.flatMap((q): Array<[string, string]> => [["question", q.question], ["answer", q.answer]]);
    case "footer":
      return [["line", block.line]];
    case "problem":
      return [["heading", block.heading], ["body", block.body]];
    case "how_it_works":
      return [["heading", block.heading], ...block.steps.flatMap((s): Array<[string, string]> => [["title", s.title], ["line", s.line]])];
    case "benefits":
      return [["heading", block.heading], ...block.items.flatMap((i): Array<[string, string]> => [["title", i.title], ["line", i.line]])];
    case "leaderboard":
    case "status_check":
      return [["heading", block.heading], ["line", block.line]];
    case "image_band":
      return [["caption", block.caption]];
  }
}

/** Every check that found something, stops first. An empty list means the page can go live with nothing to fix. */
export function pageChecks(input: CheckInput): PageCheck[] {
  const out: PageCheck[] = [];
  const on = (code: PageCheck["code"], blockId: string | null, stops: boolean, message: string) => out.push({ code, blockId, stops, message });
  const footer = blockOf(input.draft, "footer");
  const hero = blockOf(input.draft, "hero");

  if (!input.privacy.own && !input.privacy.fallback) on("privacy", footer.id, true, checkLine(CHECK_WORDS.privacyMissing, { place: input.privacyPlace }));
  else if (!input.privacy.own) on("privacy", footer.id, false, checkLine(CHECK_WORDS.privacyDefault, { place: input.privacyPlace }));

  const waitlist = blockOf(input.draft, "waitlist");
  if (input.consent.copyShows && !input.consent.formHas) on("consent", waitlist.id, true, CHECK_WORDS.consentMissing);
  else if (!input.consent.copyShows) on("consent", waitlist.id, false, CHECK_WORDS.consentOff);

  if (!input.tokens) on("contrast", null, true, checkLine(CHECK_WORDS.contrast, { what: "unknown look" }));
  else {
    const weak = textPairs(input.tokens).find((p) => contrastBetween(p.ink, p.ground) < TEXT_CONTRAST);
    if (weak) on("contrast", null, true, checkLine(CHECK_WORDS.contrast, { what: weak.what }));
  }

  if (!hero.heading) on("heading", hero.id, true, CHECK_WORDS.heading);

  if (footer.contact && !isSafeLink(footer.contact)) on("link", footer.id, true, CHECK_WORDS.link);

  for (const block of input.draft.blocks) {
    const found = fieldsOf(block).find(([, text]) => text && (dashesIn(text).length > 0 || aiTellsIn(text).length > 0));
    // Vizzy keeps quotes word for word, so a quote's advice says to edit or remove it yourself.
    const words = block.kind === "proof" ? CHECK_WORDS.houseWordsQuote : CHECK_WORDS.houseWords;
    if (found) on("house_words", block.id, false, checkLine(words, { field: `${FIELD_NAMES[found[0]] ?? "A field"} in ${BLOCK_NAMES[block.kind]}` }));
  }

  // Each picture the page shows: an empty description, or one with a dash or a phrase that reads as
  // AI. It's the person's own words, so the advice is about the picture and never offered to Fix
  // with Vizzy, which writes a block's words but never a description.
  // A picture deleted since it was put on a shown block: the page draws none there.
  const gone = new Set(input.gonePictures ?? []);
  for (const block of input.draft.blocks) {
    if ((block.kind !== "hero" && block.kind !== "image_band") || !block.picture || !gone.has(block.picture.id)) continue;
    if (block.kind === "image_band" && block.hidden) continue;
    on("picture_gone", block.id, false, checkLine(CHECK_WORDS.pictureGone, { field: `The ${BLOCK_NAMES[block.kind]}'s picture` }));
  }
  const pictures = shownPictures(input.draft, input.pictures);
  for (const p of pictures) {
    if (!p.description) on("picture_description", p.blockId, false, checkLine(CHECK_WORDS.pictureDescription, { field: p.field }));
    else if (dashesIn(p.description).length > 0 || aiTellsIn(p.description).length > 0) on("picture_description", p.blockId, false, checkLine(CHECK_WORDS.houseWords, { field: `${FIELD_NAMES.description} in ${p.blockName}` }));
  }
  const pictureBytes = [...new Map(pictures.map((p) => [p.id, p.byteSize])).values()].reduce((sum, n) => sum + n, 0);
  const sizes = { page: kb(input.weightBytes), pictures: kb(pictureBytes) };

  if (input.weightBytes > PAGE_WEIGHT_BUDGET) on("weight", null, false, pictureBytes > 0 ? checkLine(CHECK_WORDS.weightWithPictures, sizes) : CHECK_WORDS.weight);
  if (pictureBytes > PAGE_PICTURES_BUDGET) on("picture_weight", null, false, checkLine(CHECK_WORDS.pictureWeight, sizes));

  // A hidden Leaderboard draws nothing either way, so only a shown one needs the idea's leaderboard.
  const board = findBlock(input.draft, "leaderboard");
  if (board && !board.hidden && !input.leaderboard) on("leaderboard", board.id, false, CHECK_WORDS.leaderboardOff);

  return out.sort((a, b) => Number(b.stops) - Number(a.stops));
}

/** Whether any check stops Publish. */
export function stopsPublish(checks: readonly PageCheck[]): boolean {
  return checks.some((c) => c.stops);
}
