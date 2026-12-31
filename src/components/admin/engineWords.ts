import type { EngineStatus, StillThere, Waiting } from "@/lib/lifecycle/waitlist/engineSwitch";
import type { IdeaWord } from "@/lib/nav/terms";

/**
 * What a launch's Email engine panel and its Emails tab say about moving between engines: who gets
 * which emails, and who is waiting for them. Pure, so each line can be tested by the state it is for.
 */

const count = (n: number) => n.toLocaleString("en-GB");

/** The people part way through its journey on the new engine once a launch has switched back, and what their page can do for them. */
export function stillThereWords({ people, waiting }: StillThere): { line: string; link: string } {
  const who = `${count(people)} ${people === 1 ? "person is" : "people are"}`;
  if (waiting === null) return { line: `${who} finishing on the new engine.`, link: "Open their journey to pause it" };
  if (waiting === "paused") return { line: `${who} waiting on the new engine, where the emails are paused.`, link: "Open their journey to turn it on" };
  if (waiting === "engine_off") return { line: `${who} waiting on the new engine, which is switched off in this environment.`, link: "Open their journey" };
  if (waiting === "test") return { line: `${who} waiting on the new engine, where their journey is in test mode.`, link: "Open their journey" };
  return { line: `${who} on the new engine in shadow mode: their emails go to your shadow inbox, not to them.`, link: "Open their journey" };
}

/** The same people in the Emails tab's one line. */
export function stillThereShort({ people, waiting }: StillThere): string {
  const doing = waiting === null ? "finishing on" : waiting === "shadow" ? "in shadow mode on" : "waiting on";
  return `${count(people)} ${people === 1 ? "person" : "people"} ${doing} the new engine`;
}

const THERE: Record<Waiting, string> = {
  paused: "People already on the new engine wait until you turn its emails on.",
  engine_off: "People already on the new engine wait while it is switched off in this environment.",
  test: "People already on the new engine wait while their journey is in test mode.",
  shadow: "People already on the new engine stay in shadow mode: their emails go to your shadow inbox, not to them.",
};

/** The question before switching back: what new signups get, by how the original journey comes back, and what happens to the people on the new engine. */
export function switchBackAsk({ comesBackAs: as, newer, originalClosed }: EngineStatus, w: IdeaWord): string {
  // Nobody has been in a journey that was never published.
  const theirs = !newer?.published ? "" : newer.waiting ? ` ${THERE[newer.waiting]}` : " People already on the new engine finish there.";
  const back = "Switch back? New signups go back to the original engine";
  if (as === "active") return `${back} and get its welcome emails.${theirs}`;
  // Turned on again, they go on for everybody, on both engines.
  if (as === "paused") return `${back}. The welcome emails stay off until you turn them on.${newer?.waiting === "paused" ? "" : theirs}`;
  if (as === "draft") return `${back}. Its welcome emails aren't published, so they get none until you ${firstOnOriginal(originalClosed)}.${theirs}`;
  return `${back}. It has no welcome emails for this ${w.one}, so they get none.${theirs}`;
}

/** What it says once it has, by how the original journey came back. */
export function switchedBackWords({ preview, originalClosed }: EngineStatus, w: IdeaWord): string {
  const { status } = preview.original;
  if (status === "active") return "Switched back. New signups get the original engine's emails again.";
  if (status === "paused") return "Switched back. The welcome emails are off: turn them on when you're ready.";
  if (status === "draft") return `Switched back. The original engine's welcome emails aren't published, so new signups get none until you ${firstOnOriginal(originalClosed)}.`;
  return `Switched back. The original engine has no welcome emails for this ${w.one}.`;
}

/** What it takes for emails nobody has published on the original engine to go out: once its editor is closed, the new engine. */
const firstOnOriginal = (isClosed: boolean) => (isClosed ? "switch to the new engine again" : "publish them");

/** The question before switching: what new signups get from then on. */
export function switchAsk({ preview, newer }: EngineStatus): string {
  const ask = "Switch to the new engine?";
  if (preview.original.exists && preview.original.status !== "draft") return `${ask} New signups get only the new engine's emails from now on. People part-way through finish on the original.`;
  if (!newer?.published) return `${ask} Its welcome emails aren't published, so new signups get none until you publish them there.`;
  return newer.waiting ? `${ask} ${NEW_SIGNUPS[newer.waiting]}` : `${ask} New signups get the emails published there from now on.`;
}

const NEW_SIGNUPS: Record<Waiting, string> = {
  paused: "The emails there are paused, so new signups wait until you turn them on.",
  engine_off: "It is switched off in this environment, so new signups wait until it is on.",
  test: "The journey there is in test mode, so new signups get no emails until you set it to live.",
  shadow: "The journey there is in shadow mode, so new signups' emails go to your shadow inbox until you set it to live.",
};

/** What it says once it has. */
export function switchedWords({ newer }: EngineStatus): string {
  if (!newer?.published) return "Switched. New signups get no emails until you publish them: open the welcome journey.";
  return newer.waiting ? `Switched. ${NEW_SIGNUPS[newer.waiting]}` : "Switched. New signups now get the new engine's emails.";
}

/** Which emails it would have on the new engine, or null when they can't move and none are there to go on with. */
export function bringsWords({ brings, newer, preview: p }: EngineStatus): string | null {
  const people = `People part-way through (${count(p.original.peopleInJourney)}) finish on the original engine; new signups get the new one.`;
  const isDraft = p.original.status === "draft";
  if (brings === "its_own") {
    const own = "Nothing here has changed since you switched back, so its emails on the new engine stay as you left them.";
    return p.original.exists && !isDraft ? `${own} ${people}` : own;
  }
  if (!p.conversion) return "It has no welcome journey yet: after the switch you build it in the new editor.";
  if (!p.conversion.ok) return null;
  const { emails = 0, abTests = 0 } = p.converted ?? {};
  const what = `${emails} ${emails === 1 ? "email" : "emails"}${abTests ? `, ${abTests} A/B ${abTests === 1 ? "test" : "tests"}` : ""}`;
  const isAgain = brings === "originals_again";
  if (!isDraft) return `Its welcome journey moves cleanly: ${what}.${isAgain ? " They replace the emails on the new engine." : ""} ${people}`;
  const replaces = !isAgain ? "" : newer?.published ? " It replaces the draft there; the emails published there go on until then." : " It replaces the draft there.";
  return `Its welcome journey moves as a draft: ${what}. Nobody gets them until you publish it there.${replaces}`;
}
