import { PRESS_RELEASE } from "@/lib/pressReleases/kind";
import type { IndexKind } from "./types";

/** What the Search panel and the Search card call each kind. Client-safe. */
export const KIND_LABEL: Record<IndexKind, string> = {
  article: "Article",
  newsletter: "Newsletter",
  ebook: "Ebook",
  post: "Post",
  idea_board: "Clipping",
  template: "Template",
  journey_email: "Email",
  broadcast: "Broadcast",
  brand_kit: "Brand voice",
  subject: "Subject",
  situation: "Buying situation",
  question: "Question",
  note: "Note",
  research: "Research",
  knowledge: "Knowledge",
  competitor: "Competitor",
  repo_map: "Product map",
  image: "Image",
  learned: "Learned",
  raise_doc: "Deck",
  raise_application: "Application",
  list: "List",
  page: "Idea page",
  whats_new: "What's new",
  press_release: PRESS_RELEASE,
  // People's words (ADR-0032): admins only, while SEARCH_KIND_VOICE_CHAT_ENABLED is on.
  voice_chat: "Voice chat",
  // What the press wrote (PUBLISHER_ARTICLES_ENABLED): found only by a reader that names it, so in no group below.
  publisher: "Publisher article",
};

/** The groups the panel's filters and the card's counts use, in order. */
export const KIND_GROUPS: Array<{ key: string; label: string; kinds: IndexKind[] }> = [
  { key: "articles", label: "Articles and ebooks", kinds: ["article", "newsletter", "ebook"] },
  { key: "posts", label: "Posts", kinds: ["post"] },
  { key: "emails", label: "Emails", kinds: ["journey_email", "broadcast", "template"] },
  { key: "brand", label: "Brand map and notes", kinds: ["brand_kit", "subject", "situation", "question", "note", "research", "learned"] },
  { key: "knowledge", label: "Knowledge", kinds: ["knowledge", "repo_map"] },
  { key: "competitors", label: "Competitors", kinds: ["competitor"] },
  { key: "ideas", label: "Scrapbook and images", kinds: ["idea_board", "image"] },
  { key: "lists", label: "Lists", kinds: ["list"] },
  { key: "pages", label: "Idea pages", kinds: ["page"] },
  { key: "whats_new", label: "What's new", kinds: ["whats_new"] },
  { key: "press_releases", label: "Press releases", kinds: ["press_release"] },
  { key: "decks", label: "Decks", kinds: ["raise_doc"] },
  { key: "applications", label: "Applications", kinds: ["raise_application"] },
  { key: "voice_chats", label: "Voice chats", kinds: ["voice_chat"] },
];

/**
 * The groups the Search card lists: a group whose feature has its own switch shows only while that
 * switch is on, so the card looks as before with it off. The server passes what is on, and Voice
 * chats only for an admin (`voiceChats`). Applications only while RAISE_APPLICATIONS_ENABLED is on, and
 * Idea pages only while SITES_BLOCKS_ENABLED is, What's new only while NEWSLETTER_WHATS_NEW_ENABLED is,
 * and Press releases only while PRESS_RELEASES_ENABLED is.
 */
export function shownGroups(on: { decks: boolean; voiceChats?: boolean; lists?: boolean; applications?: boolean; pages?: boolean; whatsNew?: boolean; pressReleases?: boolean }): typeof KIND_GROUPS {
  return KIND_GROUPS.filter(
    (g) =>
      (g.key !== "decks" || on.decks) &&
      (g.key !== "voice_chats" || on.voiceChats === true) &&
      (g.key !== "lists" || on.lists !== false) &&
      (g.key !== "applications" || on.applications === true) &&
      (g.key !== "pages" || on.pages === true) &&
      (g.key !== "whats_new" || on.whatsNew === true) &&
      (g.key !== "press_releases" || on.pressReleases === true),
  );
}

export function groupOf(kind: IndexKind): string {
  return KIND_GROUPS.find((g) => g.kinds.includes(kind))?.key ?? "other";
}

/** Why a result matched, in a word. */
export const MATCH_LABEL = { words: "Words", meaning: "Meaning", both: "Both" } as const;
