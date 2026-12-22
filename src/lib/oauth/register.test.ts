import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getOAuthClient } from "@/lib/tenant/oauthClients";
import type { FirestoreLike } from "@/lib/tenant/types";
import { registerApp } from "./register";
import { SIGN_IN_LIMITS } from "./types";

// Self registration (website builder 9), for apps that don't publish a page about themselves.
// Made up apps only.
const T0 = new Date("2026-12-22T10:00:00.000Z");
const never = vi.fn(async () => false);

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://app.example.test/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("self registration", () => {
  it("gives an id and no secret, with the return addresses YouGrow would use", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    const res = await registerApp(
      post({
        client_name: "Page helper",
        redirect_uris: ["http://localhost:8787/callback", "cursor://anysphere.cursor-mcp/oauth/callback"],
        token_endpoint_auth_method: "client_secret_post",
        grant_types: ["authorization_code", "refresh_token", "client_credentials"],
        scope: "sites work",
        logo_uri: "https://x.example.test/logo.png",
      }),
      { db, now: () => T0, limited: never },
    );
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.client_id).toMatch(/^ygc_[a-z2-7]{20}$/);
    expect(body).toMatchObject({
      client_id_issued_at: Math.floor(T0.getTime() / 1000),
      client_name: "Page helper",
      redirect_uris: ["http://localhost:8787/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(body).not.toHaveProperty("client_secret");
    const kept = await getOAuthClient(body.client_id as string, db);
    expect(kept).toMatchObject({ kind: "registered", name: "Page helper", host: null, usedAt: null });
  });

  it("keeps a name its own claim, cleaned, and none when it gives none", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    const res = await registerApp(post({ redirect_uris: ["https://x.example.test/cb"] }), { db, limited: never });
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("client_name");
    expect((await getOAuthClient(body.client_id as string, db))?.name).toBe("");
    const odd = await registerApp(post({ client_name: "Claude‮\nCode", redirect_uris: ["https://x.example.test/cb"] }), { db, limited: never });
    expect(((await odd.json()) as Record<string, unknown>).client_name).toBe("Claude Code");
  });

  it("refuses with no return address YouGrow would use", async () => {
    for (const redirect_uris of [undefined, [], ["cursor://x/cb"], ["http://x.example.test/cb"], "https://x.example.test/cb"]) {
      const res = await registerApp(post({ client_name: "x", redirect_uris }), { db: new FakeFirestore() as unknown as FirestoreLike, limited: never });
      expect(res.status).toBe(400);
      expect(((await res.json()) as Record<string, unknown>).error).toBe("invalid_redirect_uri");
    }
  });

  it("refuses what isn't a JSON object, and a body that's too big", async () => {
    for (const body of ["not json", "[1,2]", "null", JSON.stringify({ redirect_uris: ["https://x.example.test/cb"], pad: "x".repeat(20_000) })]) {
      const res = await registerApp(post(body), { db: new FakeFirestore() as unknown as FirestoreLike, limited: never });
      expect(res.status).toBe(400);
      expect(((await res.json()) as Record<string, unknown>).error).toBe("invalid_client_metadata");
    }
  });

  it("limits registrations from one address and from everyone, before reading the body", async () => {
    const seen: Array<[string, string, number]> = [];
    const limited = vi.fn(async (subject: string, prefix: string, perHour: number) => {
      seen.push([subject, prefix, perHour]);
      return prefix === "oauth_register";
    });
    const res = await registerApp(post("not json"), { db: new FakeFirestore() as unknown as FirestoreLike, limited });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect(seen).toEqual([["203.0.113.9", "oauth_register", SIGN_IN_LIMITS.registerHour]]);

    const everyone = vi.fn(async (_s: string, prefix: string) => prefix === "oauth_register_all");
    const res2 = await registerApp(post({ redirect_uris: ["https://x.example.test/cb"] }), { db: new FakeFirestore() as unknown as FirestoreLike, limited: everyone });
    expect(res2.status).toBe(429);
    expect(everyone).toHaveBeenCalledWith("everyone", "oauth_register_all", SIGN_IN_LIMITS.registerAllHour);
  });
});
