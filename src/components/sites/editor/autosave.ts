/**
 * Where the editor's saving stands (SITES_EDITOR_ENABLED), as a pure state the hook steps through.
 * A change waits AUTOSAVE_DELAY_MS for typing to stop, then saves with the `updatedAt` of the last
 * save, so a draft someone else changed since is caught by the server (409) instead of replaced. A
 * change made while a save is on its way is saved straight after. A failed save is tried again by
 * the next change, by Done, or as the person leaves. Once a save, publish or restore finds the
 * draft changed elsewhere, saving stops until the person reloads.
 */

export const AUTOSAVE_DELAY_MS = 700;

export type SaveStatus =
  /** Everything is saved. */
  | "saved"
  /** A change waits for typing to stop. */
  | "waiting"
  /** A save is on its way. */
  | "saving"
  /** The last save failed; the next change, Done or leaving tries again. */
  | "failed"
  /** A field won't save as it is; the next change tries again. */
  | "invalid"
  /** Someone else changed the draft: saving has stopped. */
  | "conflict";

export interface SaveState {
  status: SaveStatus;
  /** A change came in while a save was on its way. */
  pending: boolean;
  /** The draft's `updatedAt` as of the last save or read: sent with the next save. */
  updatedAt: string;
}

export type SaveEvent =
  | { type: "edit" }
  | { type: "send" }
  | { type: "saved"; updatedAt: string }
  | { type: "failed" }
  | { type: "invalid" }
  | { type: "conflict" }
  /** The draft was replaced from the server (a publish or a restore): start again from it. */
  | { type: "reset"; updatedAt: string };

export function startSave(updatedAt: string): SaveState {
  return { status: "saved", pending: false, updatedAt };
}

export function stepSave(state: SaveState, event: SaveEvent): SaveState {
  if (event.type === "reset") return startSave(event.updatedAt);
  if (state.status === "conflict") return state;
  switch (event.type) {
    case "edit":
      return state.status === "saving" ? { ...state, pending: true } : { ...state, status: "waiting" };
    case "send":
      return canSendNow(state) ? { ...state, status: "saving", pending: false } : state;
    case "saved":
      return { status: state.pending ? "waiting" : "saved", pending: false, updatedAt: event.updatedAt };
    case "failed":
      return { ...state, status: state.pending ? "waiting" : "failed", pending: false };
    case "invalid":
      return { ...state, status: "invalid", pending: false };
    case "conflict":
      return { ...state, status: "conflict", pending: false };
  }
}

/** Whether a save should go once typing stops. */
export function shouldSave(state: SaveState): boolean {
  return state.status === "waiting";
}

/** Whether a save can go now, without waiting for typing to stop: Done, or the person leaving. */
export function canSendNow(state: SaveState): boolean {
  return state.status === "waiting" || state.status === "failed";
}

/**
 * Whether closing the page now could lose a change: a save on its way, one that failed, or a field
 * that won't save. A change still waiting is saved as the page goes, so it needs no warning.
 */
export function mayLoseChanges(state: SaveState): boolean {
  return state.status === "saving" || state.status === "failed" || state.status === "invalid";
}

/** Whether everything the person changed is saved, so Publish sends what they see. */
export function isAllSaved(state: SaveState): boolean {
  return state.status === "saved";
}

/**
 * Whether saving has come to rest, one way or the other: saved, failed, a field that won't save, or
 * someone else's change. Nothing is on its way and nothing waits to go.
 */
export function isSettled(status: SaveStatus): boolean {
  return status === "saved" || status === "failed" || status === "invalid" || status === "conflict";
}

/**
 * Where to start when something must wait for every change to save (asking Vizzy about a block):
 * saved, a field that won't save, or someone else's change answer at once; anything else saves now
 * (a failed save is tried again) and waits for it to settle.
 */
export function settledNow(status: SaveStatus): SaveStatus | null {
  return status === "saved" || status === "invalid" || status === "conflict" ? status : null;
}

/**
 * What someone waiting for saving to settle (whenSaved) does after each step: settled answers them;
 * a change still waiting is sent at once, since someone waits for it; a save on its way is waited on.
 */
export function waiterStep(status: SaveStatus): "answer" | "send" | "wait" {
  if (isSettled(status)) return "answer";
  return status === "waiting" ? "send" : "wait";
}
