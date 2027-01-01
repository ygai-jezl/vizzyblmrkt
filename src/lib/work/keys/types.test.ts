import { describe, expect, it } from "vitest";
import { builderOf } from "@/lib/connect/builders";
import { defaultPermissions, isBuilderKeyApp, keyOpens, keyPermissions, permissionsAllowed, WORK_KEY_APP_LABEL, WORK_KEY_APPS, WORK_KEY_PERMISSION_LABEL, WorkKeySchema } from "./types";

// What a key opens (slice 4): Work, Sites or both. A key made before slice 4 has nothing stored
// and opens Work only, so every key out there keeps working as it did.

const KEY = {
  id: "wk_aaaaaaaaaaaaaaaaaaaa",
  userId: "uid_nina",
  brandId: "ten_lumen",
  name: "Laptop",
  app: "claude_code",
  access: "read_write",
  hash: "a".repeat(64),
  hint: "abcd",
  createdAt: "2026-12-01T09:00:00.000Z",
  expiresAt: "2027-03-01T09:00:00.000Z",
  lastUsedAt: null,
  lastTool: null,
  today: null,
  revokedAt: null,
  revokedBy: null,
  revokedWhy: null,
  revokedMark: null,
  sessions: false,
  transcripts: false,
};

describe("what a key opens", () => {
  it("reads a key with nothing stored as Work only", () => {
    const old = WorkKeySchema.parse(KEY);
    expect(old.permissions).toBeUndefined();
    expect(keyPermissions(old)).toEqual(["work"]);
    expect(keyOpens(old, "work")).toBe(true);
    expect(keyOpens(old, "sites")).toBe(false);
  });

  it("keeps Work, Sites or both, and nothing else", () => {
    expect(keyPermissions(WorkKeySchema.parse({ ...KEY, permissions: ["sites"] }))).toEqual(["sites"]);
    expect(keyPermissions(WorkKeySchema.parse({ ...KEY, permissions: ["work", "sites"] }))).toEqual(["work", "sites"]);
    expect(keyPermissions({ permissions: ["sites", "sites"] })).toEqual(["sites"]);
    expect(WorkKeySchema.safeParse({ ...KEY, permissions: [] }).success).toBe(false);
    expect(WorkKeySchema.safeParse({ ...KEY, permissions: ["drive"] }).success).toBe(false);
  });

  it("names the Antigravity, Base44 and Lovable apps and every tick", () => {
    expect(WorkKeySchema.parse({ ...KEY, app: "antigravity" }).app).toBe("antigravity");
    expect(WORK_KEY_APP_LABEL.antigravity).toBe("Antigravity");
    expect(WorkKeySchema.parse({ ...KEY, app: "base44", permissions: ["sites", "products"] }).permissions).toEqual(["sites", "products"]);
    expect(WORK_KEY_APP_LABEL.base44).toBe("Base44");
    expect(WorkKeySchema.parse({ ...KEY, app: "lovable", permissions: ["sites", "products"] }).permissions).toEqual(["sites", "products"]);
    expect(WORK_KEY_APP_LABEL.lovable).toBe("Lovable");
    expect(WORK_KEY_PERMISSION_LABEL).toEqual({ work: "Work", sites: "Sites", products: "Products" });
  });

  it("lets only an app builder's key open Products, and never Work", () => {
    for (const app of WORK_KEY_APPS) {
      const builder = app === "base44" || app === "lovable";
      expect(isBuilderKeyApp(app), app).toBe(builder);
      expect(permissionsAllowed(app), app).toEqual(builder ? ["sites", "products"] : ["work", "sites"]);
      expect(defaultPermissions(app).every((p) => permissionsAllowed(app).includes(p)), app).toBe(true);
      // Each is an app builder YouGrow knows, by the builder's own id.
      if (builder) expect(builderOf(app)?.label).toBe(WORK_KEY_APP_LABEL[app]);
    }
  });
});
