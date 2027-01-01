import { ReleaseSchema, type Release } from "../types";

/** A finished press release to test with. Wrenfold Cycles, its van, its people and its numbers are made up. */
export const wrenfold = (over: Partial<Release> = {}): Release =>
  ReleaseSchema.parse({
    version: 1,
    language: "en",
    company: "Wrenfold Cycles",
    headline: "Wrenfold Cycles Sends a Repair Van to Villages With No Bike Shop",
    place: "Hexley",
    date: "2027-02-03",
    opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop. A service costs £35 and is done while you wait.",
    blocks: [
      { kind: "quote", id: "q1", words: "People told us they'd stopped riding because a puncture meant a day out. So we're coming to them.", person: "Ida Marsh", role: "founder", agreed: { by: "usr_owner", at: "2027-02-01T10:00:00.000Z" } },
      { kind: "words", id: "w1", text: "Riders can see when the van is near them at https://wrenfold.example." },
    ],
    about: "Wrenfold Cycles has mended bikes in Hexley since 2009.",
    approved: null,
    ...over,
  });
