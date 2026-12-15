import { describe, expect, it } from "vitest";
import { canSendNow, isAllSaved, mayLoseChanges, shouldSave, startSave, stepSave, type SaveEvent, type SaveState } from "./autosave";

// Saving as you go: wait for typing to stop, save with the last updatedAt, save again straight after
// a change made mid save, and stop for good once the draft changed elsewhere.

const run = (events: SaveEvent[], from: SaveState = startSave("t0")) => events.reduce(stepSave, from);

describe("autosave", () => {
  it("waits after a change, saves, and is saved with the new updatedAt", () => {
    const waiting = run([{ type: "edit" }]);
    expect(shouldSave(waiting)).toBe(true);
    expect(isAllSaved(waiting)).toBe(false);
    const saving = stepSave(waiting, { type: "send" });
    expect(saving.status).toBe("saving");
    expect(shouldSave(saving)).toBe(false);
    const saved = stepSave(saving, { type: "saved", updatedAt: "t1" });
    expect(saved).toEqual({ status: "saved", pending: false, updatedAt: "t1" });
    expect(isAllSaved(saved)).toBe(true);
  });

  it("saves again straight after a change made while a save was on its way", () => {
    const s = run([{ type: "edit" }, { type: "send" }, { type: "edit" }, { type: "saved", updatedAt: "t1" }]);
    expect(s).toEqual({ status: "waiting", pending: false, updatedAt: "t1" });
    expect(shouldSave(s)).toBe(true);
  });

  it("keeps the updatedAt it had when a save fails, and tries again on the next change", () => {
    const failed = run([{ type: "edit" }, { type: "send" }, { type: "failed" }]);
    expect(failed).toEqual({ status: "failed", pending: false, updatedAt: "t0" });
    expect(shouldSave(failed)).toBe(false);
    expect(shouldSave(stepSave(failed, { type: "edit" }))).toBe(true);
  });

  it("waits for a fix when a field won't save", () => {
    const invalid = run([{ type: "edit" }, { type: "invalid" }]);
    expect(invalid.status).toBe("invalid");
    expect(shouldSave(invalid)).toBe(false);
    expect(shouldSave(stepSave(invalid, { type: "edit" }))).toBe(true);
  });

  it("stops saving for good once someone else changed the draft", () => {
    const conflict = run([{ type: "edit" }, { type: "send" }, { type: "conflict" }]);
    expect(conflict.status).toBe("conflict");
    const after = run([{ type: "edit" }, { type: "send" }, { type: "saved", updatedAt: "t9" }], conflict);
    expect(after).toEqual(conflict);
  });

  it("starts again from a draft replaced by a publish or a restore", () => {
    const s = run([{ type: "edit" }, { type: "send" }, { type: "conflict" }, { type: "reset", updatedAt: "t5" }]);
    expect(s).toEqual({ status: "saved", pending: false, updatedAt: "t5" });
  });

  it("sends only while waiting, or to try a failed save again", () => {
    expect(stepSave(startSave("t0"), { type: "send" })).toEqual(startSave("t0"));
    const saving = run([{ type: "edit" }, { type: "send" }]);
    expect(stepSave(saving, { type: "send" })).toBe(saving);
    const failed = run([{ type: "edit" }, { type: "send" }, { type: "failed" }]);
    expect(shouldSave(failed)).toBe(false);
    expect(canSendNow(failed)).toBe(true);
    expect(stepSave(failed, { type: "send" })).toEqual({ status: "saving", pending: false, updatedAt: "t0" });
    expect(canSendNow(run([{ type: "edit" }, { type: "send" }, { type: "invalid" }]))).toBe(false);
    expect(canSendNow(run([{ type: "edit" }, { type: "send" }, { type: "conflict" }]))).toBe(false);
  });

  it("warns before closing only when a change could be lost", () => {
    expect(mayLoseChanges(startSave("t0"))).toBe(false);
    expect(mayLoseChanges(run([{ type: "edit" }]))).toBe(false);
    expect(mayLoseChanges(run([{ type: "edit" }, { type: "send" }]))).toBe(true);
    expect(mayLoseChanges(run([{ type: "edit" }, { type: "send" }, { type: "failed" }]))).toBe(true);
    expect(mayLoseChanges(run([{ type: "edit" }, { type: "send" }, { type: "invalid" }]))).toBe(true);
    expect(mayLoseChanges(run([{ type: "edit" }, { type: "send" }, { type: "conflict" }]))).toBe(false);
  });
});
