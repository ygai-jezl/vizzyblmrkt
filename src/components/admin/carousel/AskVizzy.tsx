"use client";

import { useState } from "react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { ASK_WORDS as W } from "@/lib/carousel/words";
import { CURRENT_CREDIT_TABLE } from "@/lib/plans/credits";
import type { Asked, AskFor } from "./asking";
import { Choice } from "./fields";

/** What one change costs, from the price table. */
export const ASK_CREDITS = CURRENT_CREDIT_TABLE.carousel_change;

/** A box under the slide to say what should change on it. Only Vizzy's answer changes the slide, and Undo takes it back. */
export function AskVizzy({
  slide,
  pictures,
  text,
  onText,
  asked,
  askedAt,
  onAsk,
}: {
  /** The slide on screen, by its id. */
  slide: string;
  /** It shows a picture Vizzy can choose another part of. */
  pictures: boolean;
  text: string;
  onText: (make: (now: string) => string) => void;
  asked: Asked | null;
  /** The number of the slide that was asked about, this one or another. 0 for one taken away meanwhile. */
  askedAt: number;
  /** Yes once the slide has changed. */
  onAsk: (what: AskFor, text: string) => Promise<boolean>;
}) {
  const [chosen, setChosen] = useState<AskFor>("words");
  const what = pictures ? chosen : "words";
  const working = !!asked?.working;
  // What came of another slide is there on that one. That nothing came of it is said wherever they are.
  const said = asked?.slide === slide ? asked.say : asked?.failed && asked.say && askedAt ? W.ofSlide(askedAt, asked.say) : undefined;
  return (
    <form
      aria-labelledby="ask-vizzy"
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        // What they typed stays when nothing came of it, and when they have typed on meanwhile.
        if (text.trim() && !working && (await onAsk(what, text.trim()))) onText((now) => (now === text ? "" : now));
      }}
    >
      <h2 id="ask-vizzy" className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
        {W.title}
      </h2>
      {pictures ? <Choice hidden label={W.title} options={(["words", "picture"] as const).map((id) => ({ id, name: W.what[id] }))} value={what} onChange={setChosen} /> : null}
      <div className="flex gap-2">
        {/* Its own Undo while there is something in it, and the editor's once it's empty. */}
        <input data-own-undo={text ? "" : undefined} aria-label={`${W.title}: ${W.what[what]}`} aria-describedby="ask-vizzy-note" placeholder={W.placeholder[what]} value={text} maxLength={500} onChange={({ target }) => onText(() => target.value)} className={inputClass} />
        <Button type="submit" disabled={working || !text.trim()}>
          {W.ask}
        </Button>
      </div>
      <p role={asked?.failed && said ? "alert" : "status"} className={`text-xs ${asked?.failed && said ? "text-amber-800 dark:text-amber-300" : "text-neutral-600 dark:text-neutral-300"}`}>
        {working && askedAt ? W.working(askedAt) : said}
      </p>
      <p id="ask-vizzy-note" className="text-xs text-neutral-500">
        {W.note(ASK_CREDITS)}
      </p>
    </form>
  );
}
