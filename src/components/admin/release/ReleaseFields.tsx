"use client";

import { Fragment, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { IconButton } from "@/components/admin/saving/parts";
import { newId } from "@/lib/carousel/edit";
import { getMessage } from "@/lib/i18n/messages";
import { directionOf } from "@/lib/pressReleases/copy";
import { addBlock, changeBlock, emptyBlock, moveBlock, removeBlock, type WordsBlock, type WordsQuote } from "@/lib/pressReleases/edit";
import type { Missing } from "@/lib/pressReleases/missing";
import { around, dayWords, gapFor, unmarked } from "@/lib/pressReleases/text";
import { RELEASE_LIMITS as L, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { InPlace } from "./InPlace";
import { AT, goTo, once, useGoOn } from "./keyboard";

/** Every change to the words. `typing` names the field, so that Undo takes back a burst of typing in it. */
export type Change = (make: (words: ReleaseWords) => ReleaseWords, typing?: string) => void;

/** The field a missing part is written in, or the tick it needs. */
export const fieldId = ({ part, id, in: where }: Pick<Missing, "part" | "id" | "in">): string => ["release", id ?? part, where].filter(Boolean).join("-");
const inBlock = (id: string, where?: Missing["in"]) => fieldId({ part: "block", id, in: where });

/** What can be clicked into lights up under the pointer, and has a ring while it is being changed. */
const HOLD = "group/hold relative rounded-md focus-within:ring-2 focus-within:ring-blue-600";
const PLAIN = `${HOLD} -mx-2 px-2 py-1 hover:bg-neutral-100 focus-within:!bg-transparent dark:hover:bg-neutral-900`;
/** A few words inside a line that are a field of their own. */
const SMALL = "underline decoration-transparent decoration-dashed underline-offset-4 group-hover/hold:decoration-neutral-400 focus:!decoration-blue-600 focus-within:!decoration-blue-600";
const LABEL = "flex justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-400";

/** A click beside the words is for them. Words selected up to there stay selected. */
const beside = (id: string) => (e: MouseEvent) => {
  if (!(e.target as Element).closest("[role=textbox], input, button, label") && getSelection()?.isCollapsed !== false) goTo(id, e);
};

/** What each part of the first line is for, said while it is empty. */
const HINTS = { place: W.placeHint, date: W.dateHint, opening: W.openingHint } as const;
const hintId = (part: keyof typeof HINTS) => `release-${part}-hint`;

/** A line of the release, with each part drawn between the words its language puts round them. `bare` leaves those out. */
const drawn = (lang: string, line: Parameters<typeof around>[1], parts: Record<string, ReactNode>, bare = false): ReactNode =>
  around(lang, line).map((piece, i) => <Fragment key={i}>{i % 2 ? parts[piece] : bare ? "" : piece}</Fragment>);

/**
 * A release as it reads, with every word of it changed where it stands. What goes round the brand's
 * words, such as the quote marks, comes from the same place as in a copy of it (text.ts).
 */
export function ReleaseFields({ release, words, still, change }: { /** As it stands, for its language and its name. */ release: Release; words: ReleaseWords; /** Nothing can be changed just now. */ still: boolean; change: Change }) {
  const { language: lang, company } = release;
  const dir = directionOf(lang);
  const count = words.blocks.length;
  const long = [...release.headline].length;
  const hints = (["place", "date", "opening"] as const).filter((name) => !release[name]);
  const goOn = useGoOn();
  const then = (make: Parameters<Change>[0], ...to: string[]) => (goOn(...to), change(make));
  const add = (kind: WordsBlock["kind"]) => {
    const id = newId();
    then((now) => addBlock(now, emptyBlock(kind, id)), inBlock(id));
  };
  const part = (name: "headline" | "place" | "date" | "opening" | "about") => ({
    id: fieldId({ part: name }),
    value: words[name],
    lang,
    still,
    hint: hints.some((empty) => empty === name) ? hintId(name as keyof typeof HINTS) : undefined,
    onChange: (value: string) => change((now) => ({ ...now, [name]: value }), name),
  });

  return (
    <div aria-busy={still} className={`space-y-3 text-base leading-relaxed sm:text-[15px] ${still ? "opacity-60" : ""}`}>
      <div>
        <p className={LABEL}>
          <span>{W.headline}</span>
          <span className={long > L.headline ? "text-amber-800 dark:text-amber-300" : ""}>{W.characters(long)}</span>
        </p>
        <div dir={dir} className={PLAIN} onClick={beside(fieldId({ part: "headline" }))}>
          <InPlace {...part("headline")} label={W.headline} gap={gapFor("headline")} most={L.headlineMost} block className="text-[22px] font-semibold leading-tight" />
        </div>
      </div>

      <div className={PLAIN} onClick={beside(fieldId({ part: "opening" }))}>
        <p dir={dir}>
          <strong className="font-semibold">
            {drawn(lang, "release.lead", {
              // Its capitals are only how a first line shows it: what is kept is what was typed.
              place: <InPlace {...part("place")} label={W.place} gap={gapFor("place")} most={L.place} className={`${SMALL} ${release.place ? "uppercase" : ""}`} />,
              date: <Day {...part("date")} />,
            })}
          </strong>{" "}
          <InPlace {...part("opening")} label={W.opening} gap={gapFor("opening")} most={L.opening} lines />
        </p>
        {hints.length ? (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {hints.map((name) => (
              <span key={name} id={hintId(name)}>
                {HINTS[name]}{" "}
              </span>
            ))}
          </p>
        ) : null}
      </div>

      {count ? (
        <ol className="space-y-3">
          {words.blocks.map((block, i) => {
            const { id } = block;
            const near = words.blocks[i + 1] ?? words.blocks[i - 1];
            const [up, down] = [`${inBlock(id)}-up`, `${inBlock(id)}-down`];
            const quote = block.kind === "quote";
            const tools = (
              // Pressing one leaves the keyboard where it is, so these stay on screen until it is done. A quote's are inside its card, so where there is a touch screen they are always seen: a tap could find them otherwise.
              <span
                onMouseDown={(e) => e.preventDefault()}
                className={`flex shrink-0 opacity-0 transition-opacity group-focus-within/hold:opacity-100 group-hover/hold:opacity-100 ${quote ? "-my-1.5 -me-2 [@media(any-pointer:coarse)]:opacity-100" : "pointer-events-none absolute -top-7 end-0 z-10 rounded-md border border-neutral-200 bg-white shadow-sm group-focus-within/hold:pointer-events-auto group-hover/hold:pointer-events-auto dark:border-neutral-700 dark:bg-neutral-950"}`}
              >
                <IconButton id={up} of={ArrowUp} label={W.up} disabled={!i} onClick={() => then((now) => moveBlock(now, id, -1), up, down)} />
                <IconButton id={down} of={ArrowDown} label={W.down} disabled={i === count - 1} onClick={() => then((now) => moveBlock(now, id, 1), down, up)} />
                <IconButton of={Trash2} label={W.remove} onClick={once(() => then((now) => removeBlock(now, id), near ? inBlock(near.id) : AT.add))} />
              </span>
            );
            return (
              // A list sets its text to its own side in Safari, and these may run the other way.
              <li key={id} className="text-start">
                <div role="group" aria-label={W.at(block.kind === "quote" ? (block.agreed ? W.agreed : W.suggested) : W.paragraph, i + 1, count)}>
                  {block.kind === "quote" ? (
                    <Quote quote={block} lang={lang} still={still} tools={tools} change={change} />
                  ) : (
                    <div className={PLAIN} onClick={beside(inBlock(id))}>
                      <p dir={dir}>
                        <InPlace id={inBlock(id)} label={W.paragraph} gap={W.paragraphHint} optional value={block.text} most={L.words} lines block lang={lang} still={still} onChange={(text) => change((now) => changeBlock(now, id, { text }), id)} />
                      </p>
                      {tools}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button id={AT.add} disabled={count >= L.blocks} title={count >= L.blocks ? W.full : undefined} onClick={() => add("words")}>
          <Plus size={14} />
          {W.addParagraph}
        </Button>
        <Button disabled={count >= L.blocks} title={count >= L.blocks ? W.full : undefined} onClick={() => add("quote")}>
          <Plus size={14} />
          {W.addQuote}
        </Button>
      </div>

      <div>
        <p dir={dir} lang={lang} className={LABEL}>
          {getMessage(lang, "release.about", { name: company })}
        </p>
        <div dir={dir} className={PLAIN} onClick={beside(fieldId({ part: "about" }))}>
          <InPlace {...part("about")} label={W.about(company)} gap={W.aboutHint} optional most={L.about} lines block />
        </div>
      </div>
    </div>
  );
}

/** The day in the first line, as the release writes it. The browser's own date field lies over it, and shows itself while it has the keyboard. */
function Day({ id, value, lang, hint, onChange }: { id: string; value: string; lang: string; /** The id of what explains it. */ hint?: string; onChange: (value: string) => void }) {
  return (
    <span className={`relative inline-block whitespace-nowrap ${SMALL} ${value ? "" : "text-amber-800 dark:text-amber-300"}`}>
      <span aria-hidden>{value ? dayWords(value, lang) : <bdi dir="ltr">{gapFor("date")}</bdi>}</span>
      <input
        id={id}
        type="date"
        max="9999-12-31"
        aria-label={W.date}
        aria-describedby={hint}
        value={value}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus:z-20 focus:w-40 focus:rounded focus:border focus:border-neutral-300 focus:bg-white focus:px-1.5 focus:text-sm focus:font-normal focus:opacity-100 focus:outline-none dark:focus:border-neutral-700 dark:focus:bg-neutral-950"
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            // This browser has no calendar to open. The day can be typed all the same.
          }
        }}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}

const CARD = {
  suggested: { box: "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40", name: "text-amber-800 dark:text-amber-300" },
  agreed: { box: "border-green-300 bg-green-50 dark:border-green-900 dark:bg-green-950/40", name: "text-green-800 dark:text-green-300" },
} as const;

/** What somebody is quoted as saying. Until they have agreed to these very words, it is only a suggestion. */
function Quote({ quote, lang, still, tools, change }: { quote: WordsQuote; lang: string; still: boolean; tools: ReactNode; change: Change }) {
  const { id } = quote;
  const dir = directionOf(lang);
  const person = quote.person.trim();
  const said = quote.words.trim();
  const canAgree = Boolean(said && person);
  const look = CARD[quote.agreed ? "agreed" : "suggested"];
  const part = (name: "words" | "person" | "role") => ({ id: inBlock(id, name === "words" ? undefined : name), value: quote[name], lang, still, onChange: (value: string) => change((now) => changeBlock(now, id, { [name]: value }), `${id}.${name}`) });
  return (
    <div className={`${HOLD} space-y-1.5 border px-4 py-3 ${look.box}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-medium ${look.name}`}>{quote.agreed ? W.agreed : W.suggested}</span>
        {tools}
      </div>
      <p dir={dir} onClick={beside(inBlock(id))}>
        {/* Quote marks somebody typed themselves stand for the release's own. */}
        {drawn(lang, "release.quote", { words: <InPlace {...part("words")} label={W.said} gap={gapFor("quote")} most={L.quote} /> }, unmarked(said) !== said)}
      </p>
      <p dir={dir} className="text-neutral-700 dark:text-neutral-300" onClick={beside(inBlock(id, "person"))}>
        {drawn(lang, "release.said", {
          person: <InPlace {...part("person")} label={W.person} gap={gapFor("person")} most={L.person} className={SMALL} />,
          role: <InPlace {...part("role")} label={W.role} gap={W.roleHint} optional most={L.role} className={SMALL} />,
        })}
      </p>
      <label className="flex items-start gap-2 pt-0.5 text-sm font-medium">
        <input id={inBlock(id, "agreed")} type="checkbox" className="mt-0.5" checked={quote.agreed} disabled={!canAgree} onChange={(e) => change((now) => changeBlock(now, id, { agreed: e.target.checked }))} />
        <span className={canAgree ? "" : "text-neutral-500 dark:text-neutral-400"}>{W.hasAgreed(person)}</span>
      </label>
    </div>
  );
}
