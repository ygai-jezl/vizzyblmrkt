import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";
import { adminDoorNote, doorPathShape, mayNote } from "./adminDoor";

const ask = (method: string, pathname: string, headers: Record<string, string> = {}) => adminDoorNote({ method, pathname, header: (n) => headers[n] ?? null });
const from = (site: string, mode: string, dest: string) => ({ "sec-fetch-site": site, "sec-fetch-mode": mode, "sec-fetch-dest": dest });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the second lock on the admin", () => {
  it("lets the app's own pages, typed addresses and callers with no such header pass", () => {
    for (const path of ["/admin/people", "/api/admin/campaigns/c1/site-page", "/api/auth/session"]) {
      expect(ask("POST", path)).toBeNull();
      expect(ask("POST", path, from("same-origin", "cors", "empty"))).toBeNull();
      expect(ask("GET", path, from("none", "navigate", "document"))).toBeNull();
    }
  });

  it("lets a link followed in a tab pass from anywhere: an email, a brand's page, the way back from another service", () => {
    for (const site of ["same-site", "cross-site"]) {
      expect(ask("GET", "/admin/home", from(site, "navigate", "document"))).toBeNull();
      expect(ask("GET", "/api/admin/connectors/callback", from(site, "navigate", "document"))).toBeNull();
      expect(ask("GET", "/oauth/authorize", from(site, "navigate", "document"))).toBeNull();
    }
  });

  it("won't let another address start connecting an account, which one visit is enough for", () => {
    for (const path of ["/api/admin/integrations/linkedin/start", "/api/admin/integrations/github/start/", "/api/admin/integrations/x/start"]) {
      for (const site of ["same-site", "cross-site"]) expect(ask("GET", path, from(site, "navigate", "document")), path).not.toBeNull();
      expect(ask("GET", path, from("same-origin", "navigate", "document"))).toBeNull();
      expect(ask("GET", path, from("none", "navigate", "document"))).toBeNull();
    }
    // The way back from the other service still is one.
    expect(ask("GET", "/api/admin/integrations/linkedin/callback", from("cross-site", "navigate", "document"))).toBeNull();
  });

  it("names a read, a change or a frame asked for from another address, one under the same domain included", () => {
    for (const site of ["same-site", "cross-site"]) {
      expect(ask("GET", "/api/admin/signups", from(site, "cors", "empty"))).toMatchObject({ site, mode: "cors" });
      expect(ask("GET", "/api/admin/signups", from(site, "no-cors", "script"))).not.toBeNull();
      expect(ask("POST", "/api/admin/signups", from(site, "cors", "empty"))).not.toBeNull();
      // A form posted from a brand's page opens in the tab, and is still a change.
      expect(ask("POST", "/api/admin/signups", from(site, "navigate", "document"))).not.toBeNull();
      expect(ask("GET", "/admin/home", from(site, "navigate", "iframe"))).not.toBeNull();
      expect(ask("GET", "/waitlist/c1/preview", from(site, "navigate", "iframe"))).not.toBeNull();
      expect(ask("POST", "/oauth/consent", from(site, "navigate", "document"))).not.toBeNull();
    }
  });

  it("leaves the public parts alone, which other sites are meant to call", () => {
    for (const path of ["/", "/sites.js", "/api/waitlist/c1/signup", "/api/sites/form", "/waitlist/c1", "/embed/c1", "/oauth/token", "/administer", "/looks/ten_1/look.css"]) {
      expect(ask("POST", path, from("cross-site", "cors", "empty"))).toBeNull();
    }
  });

  it("keeps ids, addresses and names out of the note", () => {
    expect(doorPathShape("/admin/people/pu_a8Xk29/history")).toBe("/admin/people/:id/:id");
    expect(doorPathShape("/api/admin/people/jo@example.com")).toBe("/api/admin/people/:id");
    expect(doorPathShape("/api/admin/campaigns/spring-2026/site-page")).toBe("/api/admin/campaigns/:id/:id");
    // An idea's id reads like any word: it is its name.
    expect(doorPathShape("/waitlist/rare-plant-box/preview")).toBe("/waitlist/:id/:id");
    expect(doorPathShape("/admin/launches/rare-plant-box/widget")).toBe("/admin/launches/:id/:id");
    expect(doorPathShape("/admin-preview/rare-plant-box")).toBe("/admin-preview/:id");
    expect(["/admin", "/admin/", "/admin/home", "/api/auth/session", "/oauth/authorize", "/admin/Jo", "/admin/jo.smith"].map(doorPathShape)).toEqual(["/admin", "/admin", "/admin/home", "/api/auth/session", "/oauth/authorize", "/admin/:id", "/admin/:id"]);
    expect(ask("GET", "/api/admin/x", { "sec-fetch-site": "Someone's name", "sec-fetch-mode": "<b>" })).toMatchObject({ site: "other", mode: "other" });
  });

  it("refuses it before any route runs, with one line and no address in it", async () => {
    const line = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = middleware(new NextRequest("https://app.example.com/api/admin/people/pu_secret9?q=jo", { method: "POST", headers: from("same-site", "cors", "empty") }));
    expect(res.status).toBe(403);
    expect(res.headers.get("x-middleware-next")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "cross_site_forbidden" });
    expect(line).toHaveBeenCalledTimes(1);
    const said = String(line.mock.calls[0]![0]);
    expect(JSON.parse(said)).toMatchObject({ event: "admin_door_note", refused: true, path: "/api/admin/people/:id", method: "POST", site: "same-site" });
    expect(said).not.toMatch(/pu_secret9|q=jo/);
  });

  it("lets the app's own requests, links followed in a tab and the public parts through", () => {
    const line = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const passes = (path: string, method: string, headers: Record<string, string>) => middleware(new NextRequest(`https://app.example.com${path}`, { method, headers })).headers.get("x-middleware-next");
    expect(passes("/api/admin/people", "POST", from("same-origin", "cors", "empty"))).toBe("1");
    expect(passes("/api/auth/session", "POST", from("same-origin", "cors", "empty"))).toBe("1");
    expect(passes("/api/admin/connectors/callback?code=x", "GET", from("cross-site", "navigate", "document"))).toBe("1");
    expect(passes("/admin/home", "GET", from("same-site", "navigate", "document"))).toBe("1");
    expect(passes("/api/waitlist/c1/signup", "POST", from("same-site", "cors", "empty"))).toBe("1");
    expect(passes("/api/admin/people", "POST", {})).toBe("1");
    expect(line).not.toHaveBeenCalled();
  });

  it("goes back to notes with one setting, and only the exact word does it", () => {
    const line = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ask = () => middleware(new NextRequest("https://app.example.com/api/admin/people", { method: "POST", headers: from("same-site", "cors", "empty") }));
    vi.stubEnv("ADMIN_DOOR_MODE", "notes");
    expect(ask().headers.get("x-middleware-next")).toBe("1");
    expect(JSON.parse(String(line.mock.calls[0]![0]))).toMatchObject({ event: "admin_door_note", refused: false });
    for (const value of ["", "true", "Notes", "refuse"]) {
      vi.stubEnv("ADMIN_DOOR_MODE", value);
      expect(ask().status).toBe(403);
    }
  });

  it("stops writing after 30 notes in a minute, and starts again the next", () => {
    const at = Date.UTC(2030, 0, 1);
    expect(Array.from({ length: 40 }, () => mayNote(at)).filter(Boolean)).toHaveLength(30);
    expect(mayNote(at + 60_000)).toBe(true);
  });
});
