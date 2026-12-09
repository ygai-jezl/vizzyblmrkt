import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { deckView } from "@/lib/raise/docs/adminApi";
import { agentRaiseDocs } from "@/lib/raise/docs/agentApi";
import { LOOK_WORDS } from "@/lib/raise/docs/words";
import { createRaiseDoc, readRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides, weeksOf, NOW } from "@/lib/raise/docs/testing/fixtures";
import { agentRaisePipeline } from "@/lib/raise/pipeline/agentApi";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { LookPanel } from "@/components/admin/raise-deck/LookPanel";
import { LookResultsCard } from "@/components/admin/raise-deck/LookResultsCard";
import { deckSentValue } from "./deckSent";
import { callLooks, type LookResults } from "./lookResults";
import { reasonsOn } from "./testing/env";
import { LOOK_RESULTS_WORDS } from "./words";

/** Which looks land on its screens and for Vizzy: the Raise kit card, the Look panel's lines, get_raise_doc and the board read. */

const ON = ["RAISE_DECK_LOOKS_ENABLED", "RAISE_LOOK_RESULTS_ENABLED", "VIZZY_RAISE_ENABLED"];
const theme = () => ({ loadTenant: async () => null, logos: async () => [], fonts: async () => [] });
const metrics = { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(2)), launches: async () => null };
let db: FakeFirestore;
let w: BoardWorld;
let docId: string;

beforeEach(async () => {
  db = new FakeFirestore();
  reasonsOn(ON);
  w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  docId = made.value.id;
  const value = deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId });
  for (const [i, stage] of ["contacted", "first_meeting", "replied"].entries()) await w.add({ email: `p${i}@fund.example.test`, first: `Pat${i}`, last: "Example", stage, deckSent: value });
});
afterEach(() => vi.unstubAllEnvs());

const open = async (withResults: boolean) => (await deckView(w.ctx, (await readRaiseDoc(w.ctx, docId, { db }))!, { db, theme: theme(), metrics, granted: async () => true }, undefined, { withMenu: true, withResults })).look!;

describe("the Look panel's lines", () => {
  it("say where the people sent each look are now, on opening the deck's page only", async () => {
    const look = await open(true);
    expect(look.choices.find((c) => c.key === "clean")!.result).toBe("Sent 3 times · 1 first meeting · Too few to tell: 7 more to send");
    expect(look.choices.find((c) => c.key === "bold")!.result).toBe("Not sent yet");
    // Making a deck, a save or a refresh reads no more.
    expect((await open(false)).choices.every((c) => c.result === undefined)).toBe(true);
  });

  it("are gone with the switch off", async () => {
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    expect((await open(true)).choices.every((c) => c.result === undefined)).toBe(true);
  });

  it("show under each look on the panel", () => {
    const html = renderToStaticMarkup(
      createElement(LookPanel, {
        look: { key: "clean", label: "Clean", defaultKey: "clean", choices: [{ key: "clean", ...LOOK_WORDS.clean, offered: true, result: "Sent 3 times · 1 first meeting" }] },
        brandHref: "/admin/brand",
        canEdit: true,
        dirty: false,
        busy: false,
        onApply: () => {},
      }),
    );
    expect(html).toContain("Sent 3 times · 1 first meeting");
  });
});

describe("for Vizzy", () => {
  it("get_raise_doc carries each look's numbers, never who", async () => {
    const r = (await agentRaiseDocs(w.ctx, docId, { db, metrics })).body as { doc: { lookResults?: { looks: Array<Record<string, unknown>> } } };
    expect(r.doc.lookResults!.looks.find((l) => l.look === "clean")).toMatchObject({ sent: 3, repliedOrFurther: 2, firstMeetingOrFurther: 1, call: "too_few", needMore: 7 });
    const text = JSON.stringify(r.doc.lookResults);
    for (const s of ["Pat0", "Pat1", "example.test", "Example"]) expect(text).not.toContain(s);
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    const off = (await agentRaiseDocs(w.ctx, docId, { db, metrics })).body as { doc: Record<string, unknown> };
    expect(off.doc).not.toHaveProperty("lookResults");
  });

  it("the board read carries a looks block with the switch on only", async () => {
    const loadTenant = async () => ({ id: w.ctx.tenantId, timeZone: "Europe/London" }) as never;
    const on = (await agentRaisePipeline(w.ctx, { db, loadTenant, now: () => NOW })).body as { looks?: { looks: Array<Record<string, unknown>> } };
    expect(on.looks!.looks.find((l) => l.look === "clean")).toMatchObject({ sent: 3 });
    expect(JSON.stringify(on.looks)).not.toContain("Pat");
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    const off = (await agentRaisePipeline(w.ctx, { db, loadTenant, now: () => NOW })).body as Record<string, unknown>;
    expect(off).not.toHaveProperty("looks");
  });
});

describe("the Raise kit card", () => {
  const results = (kind: LookResults["kind"], rows: Parameters<typeof callLooks>[0], notCounted = 0): LookResults => ({ setUp: true, kind, rows: callLooks(rows), counted: 1, beforeFirstSent: 0, handTyped: notCounted, gone: 0, unreadable: 0, capped: false, minSent: 10 });
  const t = (key: string, sent: number, meetings: number) => ({ key, label: key[0]!.toUpperCase() + key.slice(1), sent, replied: meetings, meetings, passed: 1, reasons: [{ reason: "too_early", label: "Too early", passes: 1 }] });
  const draw = (r: LookResults) => renderToStaticMarkup(createElement(LookResultsCard, { results: r })).replace(/&#x27;/g, "'");

  it("shows each look with its range once both are past 10, and the rule", () => {
    const html = draw(results("raising", [t("clean", 30, 2), t("bold", 30, 25)], 2));
    expect(html).toContain(LOOK_RESULTS_WORDS.title);
    expect(html).toContain("First meeting rate, with its range");
    expect(html).toContain("Does better than the others");
    expect(html).toContain("Behind Bold");
    expect(html).toContain("1 · Too early (1)");
    expect(html).toContain(LOOK_RESULTS_WORDS.rule);
    expect(html).toContain(LOOK_RESULTS_WORDS.notCounted(2));
  });

  it("says too few to tell below 10, uses a loan board's words, and says when nothing was sent", () => {
    const html = draw(results("funding", [t("clean", 4, 1)]));
    expect(html).toContain("Funds in rate, with its range");
    expect(html).toContain("Too few to tell: 6 more to send");
    expect(draw(results("raising", [{ ...t("clean", 0, 0), passed: 0, reasons: [] }]))).toContain(LOOK_RESULTS_WORDS.none);
  });
});
