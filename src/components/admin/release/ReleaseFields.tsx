"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Field, inputClass } from "@/components/admin/connect/ui";
import { IconButton } from "@/components/admin/saving/parts";
import { newId } from "@/lib/carousel/edit";
import { addBlock, changeBlock, emptyBlock, moveBlock, removeBlock, type WordsBlock, type WordsQuote } from "@/lib/pressReleases/edit";
import type { Missing } from "@/lib/pressReleases/missing";
import { leadOf } from "@/lib/pressReleases/text";
import { RELEASE_LIMITS as L, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { Words } from "./Words";

/** Every change to the words. `typing` names the field, so that Undo takes back a burst of typing in it. */
export type Change = (make: (words: ReleaseWords) => ReleaseWords, typing?: string) => void;

/** The field a missing part is written in. */
export const fieldId = ({ part, id }: Pick<Missing, "part" | "id">): string => `release-${id ?? part}`;
const onOneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");

/** What a release says, part by part, in the order it is read. */
export function ReleaseFields({ release, words, change }: { /** As it stands, for its language, its name and its first line. */ release: Release; words: ReleaseWords; change: Change }) {
  const [added, setAdded] = useState<string>();
  const { language: lang, company } = release;
  const count = words.blocks.length;
  const set = (part: "headline" | "place" | "date" | "opening" | "about") => (value: string) => change((now) => ({ ...now, [part]: value }), part);
  function add(kind: WordsBlock["kind"]): void {
    const id = newId();
    setAdded(id);
    change((now) => addBlock(now, emptyBlock(kind, id)));
  }

  return (
    <div className="space-y-5">
      <Words
        id={fieldId({ part: "headline" })}
        label={W.headline}
        aside={<span className={words.headline.length > L.headline ? "text-amber-700 dark:text-amber-400" : ""}>{W.characters([...words.headline].length)}</span>}
        value={words.headline}
        most={L.headlineMost}
        lines={1}
        lang={lang}
        big
        onChange={(text) => set("headline")(onOneLine(text))}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Words id={fieldId({ part: "place" })} label={W.place} hint={W.placeHint} value={words.place} most={L.place} lang={lang} onChange={set("place")} />
        <Field label={W.date} hint={W.dateHint}>
          <input id={fieldId({ part: "date" })} type="date" max="9999-12-31" value={words.date} className={inputClass} onChange={(e) => set("date")(e.target.value)} />
        </Field>
      </div>
      <Words
        id={fieldId({ part: "opening" })}
        label={W.opening}
        above={
          <p lang={lang} className="text-sm font-semibold">
            {leadOf(release)}
          </p>
        }
        hint={W.openingHint}
        value={words.opening}
        most={L.opening}
        lines={3}
        lang={lang}
        onChange={set("opening")}
      />

      <ol className="space-y-5">
        {words.blocks.map((block, i) => (
          <li key={block.id}>
            <Block
              block={block}
              lang={lang}
              focused={block.id === added}
              at={W.at(block.kind === "quote" ? (block.agreed ? W.agreed : W.suggested) : W.paragraph, i + 1, count)}
              first={!i}
              last={i === count - 1}
              change={change}
            />
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button disabled={count >= L.blocks} title={count >= L.blocks ? W.full : undefined} onClick={() => add("words")}>
          <Plus size={14} />
          {W.addParagraph}
        </Button>
        <Button disabled={count >= L.blocks} title={count >= L.blocks ? W.full : undefined} onClick={() => add("quote")}>
          <Plus size={14} />
          {W.addQuote}
        </Button>
      </div>

      <Words id={fieldId({ part: "about" })} label={W.about(company)} hint={W.aboutHint} value={words.about} most={L.about} lines={2} lang={lang} onChange={set("about")} />
    </div>
  );
}

function Block({ block, lang, focused, at, first, last, change }: { block: WordsBlock; lang: string; focused: boolean; at: string; first: boolean; last: boolean; change: Change }) {
  const { id } = block;
  const buttons = (
    <span className="-my-1 flex shrink-0">
      <IconButton of={ArrowUp} label={W.up} disabled={first} onClick={() => change((now) => moveBlock(now, id, -1))} />
      <IconButton of={ArrowDown} label={W.down} disabled={last} onClick={() => change((now) => moveBlock(now, id, 1))} />
      <IconButton of={Trash2} label={W.remove} onClick={() => change((now) => removeBlock(now, id))} />
    </span>
  );
  return (
    <div role="group" aria-label={at}>
      {block.kind === "quote" ? (
        <Quote quote={block} lang={lang} focused={focused} buttons={buttons} change={change} />
      ) : (
        <Words
          id={fieldId({ part: "block", id })}
          label={W.paragraph}
          aside={buttons}
          value={block.text}
          most={L.words}
          lines={2}
          lang={lang}
          focused={focused}
          onChange={(text) => change((now) => changeBlock(now, id, { text }), id)}
        />
      )}
    </div>
  );
}

/** What somebody is quoted as saying. Until they have agreed to these very words, it is only a suggestion. */
function Quote({ quote, lang, focused, buttons, change }: { quote: WordsQuote; lang: string; focused: boolean; buttons: React.ReactNode; change: Change }) {
  const { id } = quote;
  const set = (part: "words" | "person" | "role") => (value: string) => change((now) => changeBlock(now, id, { [part]: value }), `${id}.${part}`);
  const person = quote.person.trim();
  const canAgree = Boolean(quote.words.trim() && person);
  return (
    <div className="space-y-3 rounded-md border-l-4 border-neutral-300 bg-neutral-50 py-3 pl-4 pr-3 dark:border-neutral-700 dark:bg-neutral-900">
      <Words
        id={fieldId({ part: "block", id })}
        label={W.said}
        aside={buttons}
        above={
          <p>
            <Badge tone={quote.agreed ? "green" : "amber"}>{quote.agreed ? W.agreed : W.suggested}</Badge>
          </p>
        }
        value={quote.words}
        most={L.quote}
        lines={2}
        lang={lang}
        focused={focused}
        onChange={set("words")}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Words id={`${fieldId({ part: "block", id })}-person`} label={W.person} value={quote.person} most={L.person} onChange={set("person")} />
        <Words id={`${fieldId({ part: "block", id })}-role`} label={W.role} placeholder={W.roleHint} value={quote.role} most={L.role} lang={lang} onChange={set("role")} />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={quote.agreed} disabled={!canAgree} onChange={(e) => change((now) => changeBlock(now, id, { agreed: e.target.checked }))} />
        <span className={canAgree ? "" : "text-neutral-400 dark:text-neutral-600"}>{W.hasAgreed(person)}</span>
      </label>
    </div>
  );
}
