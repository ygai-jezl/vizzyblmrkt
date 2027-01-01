import { describe, expect, it } from "vitest";
import "./find.js";

const { findPrivate, withoutPrivate } = (globalThis as unknown as { yougrowFind: { findPrivate: (text: string) => [number, number][]; withoutPrivate: (text: string) => string } }).yougrowFind;
const found = (text: string) => findPrivate(text).map(([start, end]) => text.slice(start, end));

describe("what is covered", () => {
  it.each([
    "maya@example.com",
    "maya.lopez+classes@mail.example.co.uk",
    "m***@example.com",
    "m•••z@exam…",
    "maya@example…",
    "josé@ejemplo.test",
    "@example.com",
    "maya%40example.com",
    "may\u00ada@exam\u200bple.com",
    "maya @ example.com",
    "maya (at) example (dot) com",
    "maya[at]example.com",
  ])("an email: %s", (email) => {
    for (const text of [email, `Ask ${email} about it`, `Maya <${email}>, teacher`]) expect(found(text), text).toEqual([email]);
  });

  it.each([
    "+44 7700 900123",
    "+44 (0)20 7946 0958",
    "(555) 010-0199",
    "555-010-0199",
    "555.010.0199",
    "555-0134",
    "07700 900123",
    "07700900123",
    "5550100199",
    "020 7946 0958",
    "06 12 34 56 78",
    "612 345 678",
    "612\u00a0345\u00a0678",
    "030/1234567",
    "0049 30 123456",
    "+1\u2011555\u2011010\u20110199",
    "(+61) 491 570 156",
    "+91 98765 43210",
    "٠٧٧٠٠ ٩٠٠١٢٣",
    "0 7 7 0 0 9 0 0 1 2 3",
    "555.0134",
    "07700.900123",
    "20 30 40 50",
    "4242 4242 4242 4242",
  ])("a phone number: %s", (phone) => {
    for (const text of [phone, `Call ${phone} before 9`.replace(" before 9", ", thanks"), `Phone: ${phone}`]) expect(found(text), text).toEqual([phone]);
  });

  it("each one of several, apart from the words between them", () => {
    expect(found("Maya Lopez maya@example.com, +44 7700 900123 or sam@example.com; 12 classes")).toEqual(["maya@example.com", "+44 7700 900123", "sam@example.com"]);
    expect(found("Next to a date: 15/12/2026 07700 900123")).toEqual(["07700 900123"]);
  });

  // The rest of the line never hides one: whatever it's beside, all of its digits are covered.
  it.each(["£45.00 {}", "{} £45.00", "{} 45 kr", "1,234 {}", "{} 1,234", "15/12/2026 {}", "{} 2026-12-15", "2025-2026 {}", "{} 2025/26", "18:30 {}", "{} 18:30", "Room 12 {}", "#12 {}", "{} {}", "{} / {} / {}", "98.6 {}", "{} 98.6", "1 2 3 {}", "T{}", "tel:{}", "Tel.{}", "{}x204", "{}."])("a phone number beside other digits: %s", (line) => {
    for (const phone of ["07700 900123", "5550100199", "612 345 678", "(555) 010-0199", "+44 7700 900123", "555-010-0199"]) {
      const text = line.replaceAll("{}", phone);
      const covered = new Set(findPrivate(text).flatMap(([start, end]) => Array.from({ length: end - start }, (_, i) => start + i)));
      for (let at = text.indexOf(phone); at >= 0; at = text.indexOf(phone, at + 1)) for (let i = at; i < at + phone.length; i++) if (/\d/.test(text[i]!)) expect(covered.has(i), `${text}, at ${i}`).toBe(true);
    }
  });
});

describe("what is left alone", () => {
  it.each([
    "Tuesday 15 December 2026, 18:30",
    "2026-12-15",
    "2026-12-15T18:30:12.000Z",
    "15/12/2026 to 19/12/2026",
    "15.12.26",
    "2025 – 2026",
    "2025/26",
    "18:30 – 19:45",
    "£1,234,567.00",
    "$1234567.89",
    "1 234 567 kr",
    "€ 1.234.567,89",
    "1,234,567 sign-ups",
    "1\u202f234\u202f567 visites",
    "1234567 visits",
    "192.0.2.10",
    "51.507351, -0.127758",
    "Order #1234567890",
    "INV20261215001",
    "1 2 3 4 5 6 7 8 9 10",
    "10 11 12 13 14 15 16",
    "0 25 50 75 100 125",
    "98.6% of 1,200",
    "Class 12, room 3, 45 minutes, 18 places",
    "@stillpoint",
    "2 @ £5 each",
    "v2.14.0",
    "Yoga for backs @ 6",
    "Sizes 36 38 40 42 44",
    "2026 2027 2028",
    "4.85 out of 5",
    "300-500 words, 2-3 minutes",
  ])("%s", (text) => expect(found(text)).toEqual([]));
});

it("takes both out of a page's title", () => {
  expect(withoutPrivate("maya@example.com | Stillpoint")).toBe("… | Stillpoint");
  expect(withoutPrivate("This week's classes")).toBe("This week's classes");
});
