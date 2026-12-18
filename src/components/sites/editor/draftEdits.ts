import type { PageLookKey } from "@/lib/looks/keys";
import { setHidden as setBlockHidden } from "@/lib/sites/blocks/order";
import { BLOCK_LIMITS, PageDraftSchema, PictureSchema, type Block, type HideableKind, type PageDraft, type Picture } from "@/lib/sites/blocks/schema";

/**
 * The editor's changes to a draft (SITES_EDITOR_ENABLED), each returning a new draft and leaving
 * the one it was given as it was, so Undo can keep every step. Words are kept as typed (spaces and
 * all, so typing never jumps); the server cleans them on save. Pure.
 */

function withBlock(draft: PageDraft, blockId: string, change: (b: Block) => Block): PageDraft {
  let found = false;
  const blocks = draft.blocks.map((b) => {
    if (b.id !== blockId) return b;
    found = true;
    return change(b);
  });
  return found ? { ...draft, blocks } : draft;
}

function withKind(draft: PageDraft, kind: Block["kind"], change: (b: Block) => Block): PageDraft {
  const block = draft.blocks.find((b) => b.kind === kind);
  return block ? withBlock(draft, block.id, change) : draft;
}

const INDEX = /^(0|[1-9]\d?)$/;

/** A copy of `value` with the field at `path` set; unchanged when the path isn't a text field there. */
function setIn(value: unknown, path: string[], text: string): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (Array.isArray(value)) {
    if (!INDEX.test(head)) return value;
    const i = Number(head);
    if (i >= value.length) return value;
    const next = [...value];
    next[i] = setIn(value[i], rest, text);
    return next;
  }
  if (value === null || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, head)) return value;
  const current = (value as Record<string, unknown>)[head];
  if (rest.length === 0) return typeof current === "string" ? { ...(value as object), [head]: text } : value;
  return { ...(value as object), [head]: setIn(current, rest, text) };
}

/** Set one field's words: `path` is the field inside its block, such as `heading` or `quotes.1.name`. */
export function setField(draft: PageDraft, blockId: string, path: string, text: string): PageDraft {
  // A picture's id is chosen in the picture picker, never typed.
  if (path === "id" || path === "kind" || path === "picture.id") return draft;
  return withBlock(draft, blockId, (b) => setIn(b, path.split("."), text) as Block);
}

/** Read one field's words, or "" when it isn't there. */
export function fieldValue(draft: PageDraft, blockId: string, path: string): string {
  let value: unknown = draft.blocks.find((b) => b.id === blockId);
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) return "";
    value = (value as Record<string, unknown>)[key];
  }
  return typeof value === "string" ? value : "";
}

/** Show or hide a block that can be hidden, keeping its words; the same draft when the page hasn't one. */
export function setHidden(draft: PageDraft, kind: HideableKind, hidden: boolean): PageDraft {
  const block = draft.blocks.find((b) => b.kind === kind);
  return block ? setBlockHidden(draft, block.id, hidden) : draft;
}

/**
 * Put a picture on the Hero or an Image band, chosen in the picture picker, or take it off (null).
 * The same draft for any other block, or for a picture that isn't a page picture's id.
 */
export function setPicture(draft: PageDraft, blockId: string, picture: Picture | null): PageDraft {
  const block = draft.blocks.find((b) => b.id === blockId);
  if (!block || (block.kind !== "hero" && block.kind !== "image_band")) return draft;
  const parsed = picture ? PictureSchema.safeParse(picture) : null;
  if (parsed && !parsed.success) return draft;
  const next = parsed ? parsed.data : null;
  const was = block.picture ?? null;
  if (was?.id === next?.id && was?.description === next?.description) return draft;
  if (block.kind === "image_band") return withBlock(draft, blockId, () => ({ ...block, picture: next }));
  if (!next) {
    if (!block.picture) return draft;
    const { picture: _gone, ...rest } = block;
    return withBlock(draft, blockId, () => rest);
  }
  return withBlock(draft, blockId, () => ({ ...block, picture: next }));
}

/** Change the look. */
export function setLook(draft: PageDraft, look: PageLookKey): PageDraft {
  return draft.look === look ? draft : { ...draft, look };
}

/** Add an empty quote to Proof, up to the limit. */
export function addQuote(draft: PageDraft): PageDraft {
  return withKind(draft, "proof", (b) => (b.kind === "proof" && b.quotes.length < BLOCK_LIMITS.quotes ? { ...b, quotes: [...b.quotes, { quote: "", name: "", from: "" }] } : b));
}

export function removeQuote(draft: PageDraft, index: number): PageDraft {
  return withKind(draft, "proof", (b) => (b.kind === "proof" ? { ...b, quotes: b.quotes.filter((_, i) => i !== index) } : b));
}

/** Add an empty question to FAQ, up to the limit. */
export function addQuestion(draft: PageDraft): PageDraft {
  return withKind(draft, "faq", (b) => (b.kind === "faq" && b.items.length < BLOCK_LIMITS.questions ? { ...b, items: [...b.items, { question: "", answer: "" }] } : b));
}

export function removeQuestion(draft: PageDraft, index: number): PageDraft {
  return withKind(draft, "faq", (b) => (b.kind === "faq" ? { ...b, items: b.items.filter((_, i) => i !== index) } : b));
}

/** How it works's steps and Benefits' items: the list a block holds, and how short and long it may be. */
const ENTRY_LISTS = {
  how_it_works: { list: "steps", min: BLOCK_LIMITS.stepsMin, max: BLOCK_LIMITS.steps },
  benefits: { list: "items", min: BLOCK_LIMITS.benefitsMin, max: BLOCK_LIMITS.benefits },
} as const;

type Entry = { title: string; line: string };

/** A copy of How it works or Benefits with its list changed; any other block as it was, and the same draft when nothing changes. */
function withEntries(draft: PageDraft, blockId: string, change: (entries: Entry[], limits: { min: number; max: number }) => Entry[] | null): PageDraft {
  const block = draft.blocks.find((b) => b.id === blockId);
  if (!block || (block.kind !== "how_it_works" && block.kind !== "benefits")) return draft;
  const { list, min, max } = ENTRY_LISTS[block.kind];
  const entries = block.kind === "how_it_works" ? block.steps : block.items;
  const next = change(entries, { min, max });
  return next ? withBlock(draft, blockId, (b) => ({ ...b, [list]: next }) as Block) : draft;
}

/** Add an empty step or benefit at the end, up to four. */
export function addEntry(draft: PageDraft, blockId: string): PageDraft {
  return withEntries(draft, blockId, (entries, { max }) => (entries.length < max ? [...entries, { title: "", line: "" }] : null));
}

/** Remove a step or benefit, never below two. */
export function removeEntry(draft: PageDraft, blockId: string, index: number): PageDraft {
  return withEntries(draft, blockId, (entries, { min }) => (entries.length > min && index >= 0 && index < entries.length ? entries.filter((_, i) => i !== index) : null));
}

/** Move a step or benefit one place up. */
export function moveEntryUp(draft: PageDraft, blockId: string, index: number): PageDraft {
  return withEntries(draft, blockId, (entries) => {
    if (index < 1 || index >= entries.length) return null;
    const next = [...entries];
    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
    return next;
  });
}

/** A field that won't save as it is: which block and field, and what is wrong. */
export interface DraftProblem {
  blockId: string;
  path: string;
  /** link_not_safe, count_missing, too_big, or another schema code. */
  problem: string;
}

/** What would stop the draft saving, by field: the same schema the server holds it to. */
export function draftProblems(draft: PageDraft): DraftProblem[] {
  const parsed = PageDraftSchema.safeParse(draft);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const [top, index, ...rest] = issue.path.map(String);
    const block = top === "blocks" && index !== undefined ? draft.blocks[Number(index)] : undefined;
    return { blockId: block?.id ?? "", path: rest.join("."), problem: issue.code === "custom" ? issue.message : issue.code };
  });
}
