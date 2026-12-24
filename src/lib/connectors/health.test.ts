import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CONNECTOR_ERRORS, connectorMessage, quotaUsedMessage, roleRefusedMessage, signInAgainMessage, tokenRefusedMessage } from "./messages";
import { FAILURES_BEFORE_PAUSE, acrossOutcome, healthAfterFailure, healthAfterSuccess, healthyAt, isCallPaused, shownState } from "./health";

const NOW = new Date("2026-11-21T10:00:00.000Z");
const ok = healthyAt(new Date("2026-11-21T09:00:00.000Z"));

describe("connection health", () => {
  it("starts ok and clears failures after a call that works", () => {
    expect(ok).toEqual({ state: "ok", lastOkAt: "2026-11-21T09:00:00.000Z", lastCheckedAt: "2026-11-21T09:00:00.000Z", lastErrorCode: null, failures: 0, pausedUntil: null });
    const failed = healthAfterFailure(ok, "provider_error", NOW)!.health;
    expect(healthAfterSuccess(failed, NOW)).toEqual(healthyAt(NOW));
  });

  it("marks a refused token, an account it can't read and a token that won't open as broken", () => {
    for (const code of ["token_refused", "account_refused", "secret_unopenable"] as const) {
      expect(healthAfterFailure(ok, code, NOW)).toEqual({
        health: { ...ok, state: "broken", lastCheckedAt: NOW.toISOString(), lastErrorCode: code, failures: 1, pausedUntil: null, since: NOW.toISOString() },
        pausedNow: false,
      });
    }
  });

  it("leaves health alone when one item asked for isn't there", () => {
    expect(healthAfterFailure(ok, "item_not_found", NOW)).toBeNull();
    expect(healthAfterFailure({ ...ok, failures: 4 }, "item_not_found", NOW)).toBeNull();
  });

  it("pauses after a provider's rate limit, for its Retry-After within 1 to 60 minutes", () => {
    expect(healthAfterFailure(ok, "rate_limited", NOW)!.health.pausedUntil).toBe("2026-11-21T10:15:00.000Z");
    expect(healthAfterFailure(ok, "rate_limited", NOW, 5)!.health.pausedUntil).toBe("2026-11-21T10:01:00.000Z");
    expect(healthAfterFailure(ok, "rate_limited", NOW, 7200)!.health.pausedUntil).toBe("2026-11-21T11:00:00.000Z");
    expect(healthAfterFailure(ok, "rate_limited", NOW)).toMatchObject({ pausedNow: true, health: { state: "paused" } });
  });

  it("sets check for a failure that may pass, and pauses for an hour after enough in a row", () => {
    let h = ok;
    for (let i = 1; i < FAILURES_BEFORE_PAUSE; i++) {
      const r = healthAfterFailure(h, "timeout", NOW)!;
      expect(r).toMatchObject({ pausedNow: false, health: { state: "check", failures: i } });
      h = r.health;
    }
    expect(healthAfterFailure(h, "provider_error", NOW)).toMatchObject({ pausedNow: true, health: { state: "paused", pausedUntil: "2026-11-21T11:00:00.000Z" } });
  });

  it("dates the failures in a row from the first, and a lost shared address is broken", () => {
    const first = healthAfterFailure(ok, "share_access_lost", NOW)!.health;
    expect(first).toMatchObject({ state: "broken", since: NOW.toISOString() });
    const later = healthAfterFailure(first, "share_access_lost", new Date("2026-11-22T10:00:00.000Z"))!.health;
    expect(later.since).toBe(NOW.toISOString());
    expect(healthAfterSuccess(later, NOW)).not.toHaveProperty("since");
    expect(connectorMessage("share_access_lost", { name: "Google Analytics 4", chat: true, since: "2026-11-19T09:12:00.000Z" })).toBe(
      "YouGrow lost access to this property on 19 Nov. Add the Google address again with the role shown, then press Check access.",
    );
    expect(connectorMessage("share_access_lost")).toBe(CONNECTOR_ERRORS.share_access_lost);
  });

  it("counts a listed host that leads to a private network as the network did: check, then paused after enough in a row", () => {
    let h = ok;
    for (let i = 1; i < FAILURES_BEFORE_PAUSE; i++) {
      const r = healthAfterFailure(h, "address_private", NOW)!;
      expect(r).toMatchObject({ pausedNow: false, health: { state: "check", failures: i, lastErrorCode: "address_private" } });
      expect(healthAfterFailure(h, "network", NOW)).toEqual({ ...r, health: { ...r.health, lastErrorCode: "network" } });
      h = r.health;
    }
    expect(healthAfterFailure(h, "address_private", NOW)).toMatchObject({ pausedNow: true, health: { state: "paused", pausedUntil: "2026-11-21T11:00:00.000Z" } });
    expect(connectorMessage("address_private")).toBe("This connector's address leads to a private network, so YouGrow won't call it. Ask whoever runs your copy of YouGrow.");
  });

  it("leaves health alone for YouGrow's own refusals", () => {
    for (const code of ["busy", "paused", "host_not_allowed", "vault_unconfigured", "disconnected"] as const) expect(healthAfterFailure(ok, code, NOW)).toBeNull();
  });

  it("says paused while an admin's pause or a timed pause lasts, then shows the last state", () => {
    const base = { pausedAt: null, health: ok, status: "connected" as const };
    expect(isCallPaused(base, NOW)).toBe(false);
    expect(shownState({ ...base, pausedAt: "2026-11-21T09:30:00.000Z" }, NOW)).toBe("paused");
    const timed = { ...base, health: { ...ok, state: "paused" as const, pausedUntil: "2026-11-21T10:30:00.000Z" } };
    expect(shownState(timed, NOW)).toBe("paused");
    expect(shownState(timed, new Date("2026-11-21T10:31:00.000Z"))).toBe("check");
    expect(shownState({ ...base, status: "disconnected" }, NOW)).toBe("disconnected");
  });

  it("has a plain message for every code, in house style", () => {
    for (const text of Object.values(CONNECTOR_ERRORS)) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
    expect(connectorMessage("token_refused")).toBe(CONNECTOR_ERRORS.token_refused);
    expect(connectorMessage("something_new")).toContain("Something went wrong");
  });

  it("names the tool that turned a token down, and says what to do, as the approved Connected screen", () => {
    expect(connectorMessage("token_refused", { name: "Cloudflare", chat: true })).toBe("Cloudflare turned the token down. Vizzy can't read it until you reconnect.");
    expect(connectorMessage("token_refused", { name: "Cloudflare", chat: false })).toBe("Cloudflare turned the token down. Nobody can read it until you reconnect.");
    expect(tokenRefusedMessage("Cloudflare", "connecting", true)).toBe(
      "Cloudflare turned the token down, so nothing was saved. Paste the whole token again, or make a new one with the permissions listed here.",
    );
    // Only a turned down token names its tool; every other code keeps its words.
    expect(connectorMessage("account_refused", { name: "Cloudflare", chat: true })).toBe(CONNECTOR_ERRORS.account_refused);
    for (const text of [true, false].flatMap((chat) => [tokenRefusedMessage("Cloudflare", "connected", chat), tokenRefusedMessage("Cloudflare", "connecting", chat)])) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });

  it("says why a kind of key isn't used, in the manifest's words where it has them, and asks for another", () => {
    const words = "This is a metered key, which charges for every fund. Create a basic key and paste that instead.";
    expect(connectorMessage("key_kind_refused", { name: "Acme Funds", chat: true, keyKind: words })).toBe(words);
    expect(connectorMessage("key_kind_refused", { name: "Acme Funds", chat: true })).toBe(CONNECTOR_ERRORS.key_kind_refused);
    expect(connectorMessage("key_kind_unknown", { name: "Acme Funds", chat: true, keyKind: words })).toBe(
      "YouGrow doesn't know this kind of Acme Funds key, so it wasn't used. Create a normal API key in your Acme Funds account and paste that instead.",
    );
    for (const code of ["key_kind_refused", "key_kind_unknown"] as const) {
      expect(healthAfterFailure(ok, code, NOW)?.health.state).toBe("broken");
      expect(dashesIn(connectorMessage(code, { name: "Acme Funds", chat: true }))).toEqual([]);
    }
  });

  it("says a plan's reads are used up, and leaves the connection's health alone, as its key still works", () => {
    expect(connectorMessage("quota_used", { name: "Ledgerly", chat: true })).toBe("You've used this month's reads at Ledgerly, so nothing was read. They start again by themselves.");
    expect(quotaUsedMessage("Ledgerly", "2027-01-01")).toBe("You've used this month's reads at Ledgerly, so nothing was read. They start again on 1 Jan.");
    expect(connectorMessage("quota_used")).toBe(CONNECTOR_ERRORS.quota_used);
    expect(healthAfterFailure(ok, "quota_used", NOW)).toBeNull();
    for (const text of [quotaUsedMessage("Ledgerly", "2027-01-01"), CONNECTOR_ERRORS.quota_used]) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });

  it("names the tool whose connected login can't see a read, and leaves the connection's health alone", () => {
    expect(connectorMessage("role_refused", { name: "Ledgerly", chat: true })).toBe("The Ledgerly login connected here can't see this. A Ledgerly admin can give it more access.");
    expect(roleRefusedMessage("Acme Ledger")).toBe("The Acme Ledger login connected here can't see this. An Acme Ledger admin can give it more access.");
    expect(roleRefusedMessage("Ledgerly")).toBe("The Ledgerly login connected here can't see this. A Ledgerly admin can give it more access.");
    expect(connectorMessage("role_refused")).toBe(CONNECTOR_ERRORS.role_refused);
    expect(healthAfterFailure(ok, "role_refused", NOW)).toBeNull();
    for (const text of [roleRefusedMessage("Ledgerly"), signInAgainMessage("Ledgerly")]) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });

  it("says an MCP sign in that ended, or whose token was turned down, needs signing in again, never the key words", () => {
    const signedIn = { name: "Ledgerly", chat: true, signedInAccount: "company" };
    expect(connectorMessage("signin_again", signedIn)).toBe("Ledgerly needs whoever connected it to sign in again.");
    expect(connectorMessage("token_refused", signedIn)).toBe("Ledgerly needs whoever connected it to sign in again.");
    // A pasted key keeps its own words, and no tool named keeps the general ones.
    expect(connectorMessage("token_refused", { name: "Ledgerly", chat: true })).toBe(tokenRefusedMessage("Ledgerly", "connected", true));
    expect(connectorMessage("signin_again")).toBe(CONNECTOR_ERRORS.signin_again);
  });
});

describe("one outcome for a read of several streams", () => {
  const fail = (code: "rate_limited" | "query_refused" | "provider_error" | "account_refused" | "busy") => ({ ok: false as const, code, retryAfterSec: code === "rate_limited" ? 120 : null });
  const read = { ok: true as const, read: true };
  const empty = { ok: true as const, read: false };

  it("pauses on a rate limit on any stream, even with others read, keeping its Retry-After", () => {
    expect(acrossOutcome([read, fail("rate_limited"), read])).toEqual(fail("rate_limited"));
    expect(acrossOutcome([read, fail("query_refused"), fail("rate_limited")])).toEqual(fail("rate_limited"));
  });

  it("counts a failure about the connection first, and one stream failing while others read never", () => {
    expect(acrossOutcome([fail("rate_limited"), fail("account_refused")])).toEqual(fail("account_refused"));
    expect(acrossOutcome([read, fail("query_refused")])).toEqual({ ok: true });
    expect(acrossOutcome([fail("provider_error"), fail("query_refused")])).toEqual(fail("provider_error"));
  });

  it("never takes a dated stream whose window held nothing as a stream read", () => {
    expect(acrossOutcome([empty, fail("provider_error")])).toEqual(fail("provider_error"));
    expect(acrossOutcome([empty, empty])).toEqual({ ok: true });
    expect(acrossOutcome([read, fail("busy")])).toEqual({ ok: true });
  });
});
