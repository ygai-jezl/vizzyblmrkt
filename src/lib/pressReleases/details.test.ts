import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE_PLAN } from "@/lib/brands/deletePlan";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { PressContactSchema } from "@/lib/types/pressDetails";
import { pressAbout, pressDetails, rememberAbout, savePressContact } from "./details";

/** The press contact and the About, kept once for each brand. Wrenfold Cycles and its people are made up. */

const admin: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_owner", role: "admin" };
const member: TenantContext = { ...admin, userId: "usr_member", role: "member" };
const ida = { name: "Ida Marsh", email: "press@wrenfold.example", phone: "01632 960145" };
const ABOUT = "Wrenfold Cycles has mended bikes in Hexley since 2009.";

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});

describe("what every release of a brand ends with", () => {
  it("is nothing until somebody says, then the About and the contact, each kept on its own", async () => {
    expect(await pressDetails(admin, db)).toEqual({ about: "", contact: null });
    await rememberAbout(admin, ABOUT, db);
    await savePressContact(admin, ida, db);
    expect(await pressDetails(member, db)).toEqual({ about: ABOUT, contact: ida });
    await rememberAbout(admin, "Wrenfold Cycles mends bikes.", db);
    expect(await pressDetails(member, db)).toEqual({ about: "Wrenfold Cycles mends bikes.", contact: ida });
    // A release that ends with no About doesn't lose the brand its own.
    await rememberAbout(admin, "", db);
    await savePressContact(admin, null, db);
    expect(await pressDetails(member, db)).toEqual({ about: "Wrenfold Cycles mends bikes.", contact: null });
    expect(JSON.stringify(db.raw("press_details", "prd_ten_wrenfold"))).not.toMatch(/Ida|press@|01632/);
  });

  it("names the contact to somebody signed in, and to nothing else that asks", async () => {
    await rememberAbout(admin, ABOUT, db);
    await savePressContact(admin, ida, db);
    for (const source of ["agent", "system"] as const) expect(await pressDetails({ ...admin, source } as TenantContext, db), source).toEqual({ about: ABOUT, contact: null });
    expect(await pressAbout({ ...admin, source: "agent" }, db)).toBe(ABOUT);
  });

  it("is changed by an admin alone", async () => {
    await expect(savePressContact(member, ida, db)).rejects.toThrow();
    await expect(savePressContact({ ...admin, source: "agent" }, ida, db)).rejects.toThrow();
    expect(await pressDetails(admin, db)).toEqual({ about: "", contact: null });
  });

  it("is the brand's own, and goes with it", async () => {
    await rememberAbout(admin, ABOUT, db);
    await savePressContact(admin, ida, db);
    const other = { ...admin, tenantId: "ten_other" };
    expect(await pressDetails(other, db)).toEqual({ about: "", contact: null });
    await savePressContact(other, { ...ida, name: "Tom Reyes" }, db);
    expect((await pressDetails(admin, db)).contact).toEqual(ida);
    expect(DELETE_PLAN["regional:press_details"]).toEqual({ goes: "rows" });
  });

  it("is read past what this copy of the app can't make out, and a lost About never stops an approval", async () => {
    db.seed("press_details", "prd_ten_wrenfold", { tenantId: "ten_wrenfold", about: ABOUT, contact: { name: "" }, updatedAt: "2027-02-01" });
    expect(await pressDetails(admin, db)).toEqual({ about: ABOUT, contact: null });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    db.seed("press_details", "prd_ten_wrenfold", { tenantId: "ten_other", about: "Theirs.", contact: null, updatedAt: "2027-02-01" });
    await expect(rememberAbout(admin, ABOUT, db)).resolves.toBeUndefined();
    expect(said).toHaveBeenCalledOnce();
    said.mockRestore();
  });
});

describe("a press contact", () => {
  const read = (contact: object) => PressContactSchema.safeParse(contact);
  it("needs a name, and an email address or a phone number", () => {
    expect(read({ name: " Ida  Marsh ", phone: "01632\n960145" }).data).toEqual({ name: "Ida Marsh", email: "", phone: "01632 960145" });
    expect(read({ name: "Ida Marsh", email: " press@wrenfold.example " }).data).toEqual({ name: "Ida Marsh", email: "press@wrenfold.example", phone: "" });
    for (const not of [{ name: "Ida Marsh" }, { name: " ", email: ida.email }, { ...ida, email: "press" }, { ...ida, phone: "1".repeat(41) }, { ...ida, name: "x".repeat(121) }]) expect(read(not).success, JSON.stringify(not)).toBe(false);
  });
});
