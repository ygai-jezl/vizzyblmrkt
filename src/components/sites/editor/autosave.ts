/**
 * Where the editor's saving stands (SITES_EDITOR_ENABLED), as a pure state the hook steps through.
 * A change waits AUTOSAVE_DELAY_MS for typing to stop, then saves with the `updatedAt` of the last
 * save, so a draft someone else changed since is caught by the server (409) instead of replaced. A
 * change made while a save is on its way is saved straight after. Once a save finds the draft
 * changed elsewhere, saving stops until the person reloads.
 */

export const AUTOSAVE_DELAY_MS = 700;

export type SaveStatus =
  /** Everything is saved. */
  | "saved"
  /** A change waits for typing to stop. */
  | "waiting"
  /** A save is on its way. */
  | "saving"
  /** The last save failed; the next change tries again. */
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
      return state.status === "waiting" ? { ...state, status: "saving", pending: false } : state;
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

/** Whether everything the person changed is saved, so Publish sends what they see. */
export function isAllSaved(state: SaveState): boolean {
  return state.status === "saved";
}
