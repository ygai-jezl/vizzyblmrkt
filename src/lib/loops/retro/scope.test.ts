import { describe, expect, it } from "vitest";
import { seesTask, type WorkScope } from "@/lib/work/scope";
import { placeForNew } from "@/lib/work/validate";
import { RETRO_USER_ID, retroScope, type RetroScopeBrand } from "./scope";

/** The Work scope the weekly retro checks its cards with (learning loops step 6). Made up: Acme (US, the home) and Acme Europe. */

const HOME = { organisationId: "org_acme", brandId: "ten_acme" };
const ACME: RetroScopeBrand = { id: "ten_acme", name: "Acme", region: "us", timeZone: "Europe/London", suspended: false };
const ACME_EU: RetroScopeBrand = { id: "ten_acme-eu", name: "Acme Europe", region: "eu", timeZone: null, suspended: false };
const ORG = { name: "Acme", brandIds: ["ten_acme", "ten_acme-eu"] };

describe("the retro's scope", () => {
  it("is the home brand's system context in the organisation view, an operator, as the retro and never a person who deletes", () => {
    const scope = retroScope(HOME, ORG, [ACME_EU, ACME])!;
    expect(scope.ctx).toEqual({ tenantId: "ten_acme", region: "us", source: "system", userId: RETRO_USER_ID });
    expect(scope).toMatchObject({ userId: "retro", actor: { kind: "person" }, organisationId: "org_acme", organisationName: "Acme", standalone: false, owner: false, view: "organisation", oneBrand: false, operator: true, canDelete: false, canImport: false });
    expect(scope.session).toEqual({ id: "ten_acme", name: "Acme", region: "us", timeZone: "Europe/London", repos: [] });
    expect(scope.brands.map((b) => [b.id, b.timeZone])).toEqual([
      ["ten_acme", "Europe/London"],
      ["ten_acme-eu", "UTC"],
    ]);
    // A whole business card, or one for a brand, is placed as an owner's would be.
    expect(placeForNew(scope, null)).toEqual({ brandId: null, region: "us" });
    expect(placeForNew(scope, "ten_acme-eu")).toEqual({ brandId: "ten_acme-eu", region: "eu" });
  });

  it("is a brand on its own with no organisation record, and none when the home brand is gone, suspended or not the organisation's", () => {
    const own = retroScope({ organisationId: "org_ten_hearth", brandId: "ten_hearth" }, null, [{ id: "ten_hearth", name: "Hearth Bakery", region: "eu", timeZone: "Europe/Dublin", suspended: false }])!;
    expect(own).toMatchObject({ standalone: true, organisationName: null, oneBrand: true });
    expect(retroScope(HOME, ORG, [ACME_EU])).toBeNull();
    expect(retroScope(HOME, ORG, [{ ...ACME, suspended: true }, ACME_EU])).toBeNull();
    expect(retroScope(HOME, { name: "Acme", brandIds: ["ten_acme-eu"] }, [ACME, ACME_EU])).toBeNull();
    // A suspended brand, or one the organisation no longer lists, is left out.
    expect(retroScope(HOME, { name: "Acme", brandIds: ["ten_acme"] }, [ACME, ACME_EU])!.brands.map((b) => b.id)).toEqual(["ten_acme"]);
    expect(retroScope(HOME, ORG, [ACME, { ...ACME_EU, suspended: true }])!.brands.map((b) => b.id)).toEqual(["ten_acme"]);
  });

  it("sees nothing that is for a stopped brand, and all of the home organisation's otherwise", () => {
    const sees = (scope: WorkScope) => ["ten_acme", "ten_acme-eu", null].map((brandId) => seesTask(scope, { organisationId: "org_acme", brandId }));
    expect(sees(retroScope(HOME, ORG, [ACME, ACME_EU])!)).toEqual([true, true, true]);
    expect(sees(retroScope(HOME, ORG, [ACME, { ...ACME_EU, suspended: true }])!)).toEqual([true, false, true]);
  });
});
