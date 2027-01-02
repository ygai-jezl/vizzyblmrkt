import type { ReactNode } from "react";
import Link from "next/link";
import { Note, OL, P, Pairs, UL } from "@/components/developers/Doc";
import { nextHelpPage } from "@/lib/help/pages";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { SHOW_WORDS } from "@/lib/productScreens/words";

/**
 * The building blocks every how-to page uses, in this order: Meta, Before and
 * Unlocks, a Warning where the order matters, Steps, Checks, Messages, NextPage.
 * Built from the Doc blocks and plain elements, so each page's Markdown copy
 * comes from the same tree (src/lib/developers/markdown.ts).
 */

/** Time, who can do it and how often: "About 10 minutes · Admins · Once per brand". */
export function Meta({ items }: { items: string[] }) {
  return <p className="mt-3 text-sm text-neutral-500 dark:text-neutral-400">{items.join(" · ")}</p>;
}

function Box({ title, tone, children }: { title: string; tone: "plain" | "accent"; children: ReactNode }) {
  const cls =
    tone === "accent"
      ? "border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40"
      : "border-neutral-200 dark:border-neutral-800";
  return (
    <div className={`rounded-lg border px-4 py-3 ${cls}`}>
      {/* On the accent box's sky, neutral-500 reads 4.45:1, under AA for small text: neutral-600 does. */}
      <p className={`text-xs font-semibold uppercase tracking-wider ${tone === "accent" ? "text-neutral-600" : "text-neutral-500"} dark:text-neutral-400`}>{title}</p>
      <UL>{children}</UL>
    </div>
  );
}

/** "Before you start" and "This unlocks", side by side. Children are <li>s. */
export function BeforeAndUnlocks({ before, unlocks }: { before: ReactNode; unlocks: ReactNode }) {
  return (
    <div className="mt-6 grid gap-3 sm:grid-cols-2">
      <Box title="Before you start" tone="plain">
        {before}
      </Box>
      <Box title="This unlocks" tone="accent">
        {unlocks}
      </Box>
    </div>
  );
}

/** Where the order matters: what goes wrong if this is done late or skipped. */
export function Warning({ children }: { children: ReactNode }) {
  return <Note tone="warn">{children}</Note>;
}

/** The numbered steps. Children are <li>s. */
export function Steps({ children }: { children: ReactNode }) {
  return <OL>{children}</OL>;
}

/** A link into the app, e.g. <Open href="/admin/account">Settings › Sending</Open>. */
export function Open({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-400">
      {children}
    </Link>
  );
}

/** How to tell it worked. Children are <li>s. */
export function Checks({ children }: { children: ReactNode }) {
  return <UL>{children}</UL>;
}

/**
 * Messages the app shows, and what to do about each. The first column is the
 * app's own words, quoted exactly: help.test.ts checks each one still appears in src.
 */
export function Messages({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <Pairs head={["If you see", "What to do"]} rows={rows.map(([m, fix]) => [`"${m}"`, fix])} />;
}

/**
 * The link to the next page in reading order. A body the How to drawer renders passes `ideaWords`,
 * since the browser reads server switches off.
 */
export function NextPage({ slug, ideaWords }: { slug: string; ideaWords?: boolean }) {
  const next = nextHelpPage(slug, { ideaWords });
  if (!next) return null;
  return (
    <p className="mt-12 border-t border-neutral-200 pt-4 text-sm dark:border-neutral-800">
      Next:{" "}
      <Link href={next.path} className="font-medium text-sky-700 hover:underline dark:text-sky-400">
        {next.label}
      </Link>
    </p>
  );
}

/** What a product's set up offers last, on the app builders' guides (isShowProductOn() unless told). */
export function ThenShowProduct({ on = isShowProductOn() }: { on?: boolean }) {
  if (!on) return null;
  return (
    <P>
      YouGrow then offers to <Open href="/help/show-vizzy-your-product">take pictures of your app</Open>, so your posts can show it. Press{" "}
      <strong>{SHOW_WORDS.skip}</strong> to leave it for later.
    </P>
  );
}

/**
 * Who gets which emails, by how they got into YouGrow. The one answer every page about
 * newsletters, launches and connected products points to (LAUNCH_SITE_SIGNUPS_ENABLED). With
 * `ideaWords` (isIdeaWordsEnabled() unless told) a launch is an idea.
 */
export function WhoGetsWhichEmails({ ideaWords = isIdeaWordsEnabled() }: { ideaWords?: boolean } = {}) {
  const own = ideaWord(ideaWords).own;
  return (
    <Pairs
      head={["How they got in", "What they get"]}
      rows={[
        ["YouGrow's page or widget", `The ${own} journey and its broadcasts. The weekly newsletter once they reach its weekly step.`],
        ["Your own form, with a site key", `The same: the ${own} journey, its broadcasts, and the weekly newsletter once they reach its weekly step.`],
        ["Your app, through the API (users.update)", "Onboarding journeys only. Never broadcasts or the weekly newsletter."],
      ]}
    />
  );
}
