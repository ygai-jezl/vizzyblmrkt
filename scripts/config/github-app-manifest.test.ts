import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The GitHub App npm run selfhost registers (infra/github-app/create-app.mjs). Importing the script
 * runs its argument checks, so this runs its dry run, which prints the manifest before any gcloud call.
 */
function manifest(): Record<string, unknown> {
  const r = spawnSync(
    process.execPath,
    [join(process.cwd(), "infra", "github-app", "create-app.mjs"), "--project", "example-project", "--origin", "https://app.example.com", "--dry-run"],
    { encoding: "utf8", timeout: 20_000 },
  );
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

describe("the GitHub App manifest", () => {
  const m = manifest();

  it("asks for exactly five permissions, every one read", () => {
    expect(m.default_permissions).toEqual({ contents: "read", metadata: "read", pull_requests: "read", checks: "read", statuses: "read" });
    for (const level of Object.values(m.default_permissions as Record<string, string>)) {
      expect(level).toBe("read");
      expect(["write", "admin"]).not.toContain(level);
    }
  });

  it("has no webhook and listens for no events", () => {
    expect(m.hook_attributes).toMatchObject({ active: false });
    expect(m.default_events).toEqual([]);
  });

  it("says it only reads and never changes code", () => {
    expect(m.description).toMatch(/Read-only/);
    expect(m.description).toMatch(/never changes your code/);
    expect(m.description).toMatch(/pull requests/);
  });

  it("calls back to this copy only", () => {
    expect(m.callback_urls).toEqual(["https://app.example.com/api/admin/integrations/github/callback"]);
    expect(m.request_oauth_on_install).toBe(true);
  });
});
