import type { ReactNode } from "react";
import { C, H2, P, UL } from "@/components/developers/Doc";
import { Open, Steps } from "@/components/help/blocks";
import { publishesPages } from "@/lib/sites/built/hosts";
import { BUILT_CARD_WORDS as W, builtLine, CHECK_WORDS, CHECKS_OLD_WORDS, LIMITS_LINE, MINUTES, UNPACK_WORDS, UPLOAD_WORDS } from "@/lib/sites/built/words";

/**
 * Save the page to YouGrow (SITES_HOSTING_ENABLED, Work task 28): the section and the messages that
 * Build your page in your editor, and Build your page in Antigravity, show while hosting is on.
 * Quoted from src/lib/sites/built/words.ts. It renders in the browser too (the How to drawer), so it
 * imports only words.
 */

/** The hosting tools, as the help lists the others. */
export const HOSTING_TOOL_LINES: ReadonlyArray<{ name: string; kind: "read" | "write"; line: string }> = [
  { name: "save_page_draft", kind: "write", line: "gives a one time pass to send the built page to YouGrow with, as the idea's draft" },
  { name: "check_page", kind: "read", line: "what the checks find in the saved draft" },
];

export function SavePageSection({ one, own, name }: { one: string; own: string; name: string }) {
  return (
    <>
      <H2 id="save">Save the page to YouGrow</H2>
      <P>
        Where the people who run your copy of YouGrow have switched it on for your brand, your editor can save the page it built here, with
        its files and pictures. It&apos;s a draft: nothing is public, and people on your team see how it&apos;s doing on the {own} Page &amp;
        widget tab.
      </P>
      <Steps>
        <li>
          In your editor, ask: &quot;{builtLine(W.askSave, { one, name })}&quot;. Until something is saved, the line to copy is
          on the Page &amp; widget tab, under <strong>{W.title}</strong>.
        </li>
        <li>
          Its AI builds the page, gets a pass from <C>save_page_draft</C> and sends the built folder as one zip. The pass works once, for{" "}
          {MINUTES} minutes, and saves this {one}&apos;s draft only.
        </li>
        <li>
          Open <strong>{W.title}</strong>. It says which editor saved the page and when, how big it is, and what the checks found. Press{" "}
          <strong>{W.seeAll}</strong> for what passed.
        </li>
        <li>
          Something marked <strong>{W.results.stops}</strong>? Paste the line under <strong>{W.askLabel}</strong> into your editor. It reads the
          checks, fixes the page and saves it again. A new save replaces the draft.
        </li>
      </Steps>
      <P>{LIMITS_LINE}</P>
      <P>
        These are marked <strong>{W.results.stops}</strong>, because visitors would lose out or their details wouldn&apos;t be safe:
      </P>
      <UL>
        <li>The page has no title.</li>
        <li>It uses files that aren&apos;t in its folder, or asks for them from the top of the site.</li>
        <li>It has no YouGrow waitlist, or one that isn&apos;t this {one}&apos;s.</li>
        <li>It doesn&apos;t link to your privacy policy, or your brand has no privacy policy link yet.</li>
        <li>It asks for people&apos;s details with a form of its own.</li>
        <li>It loads scripts, fonts or styles from other sites.</li>
        <li>There&apos;s too much in it for YouGrow to finish checking.</li>
      </UL>
      <P>
        <strong>{W.results.advice}</strong> covers links to pages that aren&apos;t in the folder, a tab icon that won&apos;t load, text
        fields of the page&apos;s own, files and other sites that only a script&apos;s text names, pictures with no description, pictures
        and videos from other sites, and a page that isn&apos;t set up for phones. <strong>{W.results.unchecked}</strong> is what YouGrow can&apos;t see for itself, so a person has to look:
        whether the text is easy to read against its background, and pages a script draws.
      </P>
      <UL>
        <li>The checks catch mistakes. Look the page over yourself too.</li>
        <li>They run again when your privacy policy link or the {own} page key changes.</li>
        <li>Any key that may write back can save a draft, a member&apos;s too. Keys for Base44 can&apos;t: Base44 hosts its own pages.</li>
        <li>Deleting the {one} deletes the draft and its files.</li>
      </UL>
      {/* A server switch and address: the How to drawer reads them off and leaves the line out, and the card links there itself. */}
      {publishesPages() ? (
        <P>
          Ready to put it on the web? See <Open href="/help/publish-a-built-page">Publish a page you built</Open>.
        </P>
      ) : null}
    </>
  );
}

const operator = <>Whoever runs your copy of YouGrow sets this up.</>;

/** The messages people meet when they save a page, for the page's own table. */
export const SAVE_PAGE_MESSAGES: Array<[string, ReactNode]> = [
  [UPLOAD_WORDS.notAllowed, <>Ask whoever runs your copy of YouGrow to allow it for your brand.</>],
  [UPLOAD_WORDS.noStorage, operator],
  [UPLOAD_WORDS.noPass, operator],
  [UPLOAD_WORDS.passOver, <>Ask your editor to save the page again: it gets a new pass by itself.</>],
  [UPLOAD_WORDS.readOnly, <>Move the organisation to Pro, or connect with a key that may write back.</>],
  [UNPACK_WORDS.no_index, <>Ask your editor to send the folder its build makes, not one above it.</>],
  [CHECK_WORDS.ownForm.replace("{names}", "an email field in index.html"), <>Ask your editor to take its own form out and use the waitlist from get_page_kit.</>],
  [CHECKS_OLD_WORDS.not_now, <>Nothing is lost: the draft is still there.</>],
  [CHECKS_OLD_WORDS.files_gone, <>Ask your editor to save the page again.</>],
  [W.unreadable, <>Nothing is lost. If it keeps showing, tell whoever runs your copy of YouGrow.</>],
];
