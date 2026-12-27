// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, block } from "@/lib/raise/docs/testing/fixtures";
import type { UpdateView } from "@/lib/raise/updates/adminApi";
import { NUMBER_NOTES, UPDATE_WORDS } from "@/lib/raise/updates/words";

// What the update page says under its numbers after a refresh or a save. Acme is made up.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
const { UpdateEditor } = await import("./UpdateEditor");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const churn = block({ id: "mb_churn001", meaning: "customerChurn", grain: "total", weeks: undefined, name: "Monthly customer churn", value: 3.1, unit: "share", display: "3.1%", periodWords: "of 72 customers, Oct 2026", source: { kind: "connected", connector: "ChartMogul" } });
const view = (version: number): UpdateView => ({
  update: { id: "ru_aaaaaaaaaaaa", tenantId: "ten_acme", kind: "update", status: "draft", month: "2026-11", title: "Acme, November 2026", intro: "Sharing shipped.", numbers: [{ block: churn }], wins: [], hard: [], help: [], version, createdAt: NOW.toISOString(), createdBy: "usr_admin", updatedAt: NOW.toISOString(), updatedBy: "usr_admin" },
  comparisonsStale: false,
  sendHash: "a".repeat(64),
  labels: { mb_churn001: "Seen by YouGrow, from ChartMogul, 26 Nov" },
  checks: { blocks: [], warnings: [], passes: [] },
  from: { line: "Acme <hello@acme.example>", verified: true },
  privacyUrl: true,
  recipients: 4,
  waiting: 0,
  listSetUp: true,
  canAdmin: true,
  addable: [],
  typedAbout: [],
  currencies: ["GBP", "USD", "EUR"],
  moreCurrencies: false,
});

let host: HTMLDivElement;
let root: Root;
const answers: Array<{ status: number; body: unknown }> = [];
beforeEach(() => {
  answers.length = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    const a = answers.shift()!;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(UpdateEditor, { initial: view(2), now: NOW })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const press = async (text: string) => {
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent === text)!;
  await act(async () => b.click());
};
const notes = () => [...host.querySelectorAll('[role="status"].text-amber-700 p')].map((p) => p.textContent);

describe("the update page's numbers", () => {
  const kept = NUMBER_NOTES.kept("ChartMogul", "monthly customer churn", "26 Nov");

  it("say why one kept its figure after a refresh, until the next one that has nothing to say", async () => {
    expect(notes()).toEqual([]);
    answers.push({ status: 200, body: { ...view(3), saved: true, warnings: [kept] } });
    await press(UPDATE_WORDS.refresh);
    expect(notes()).toEqual([kept]);
    answers.push({ status: 200, body: { ...view(4), saved: true } });
    await press(UPDATE_WORDS.refresh);
    expect(notes()).toEqual([]);
  });

  it("say nothing old when a refresh fails", async () => {
    answers.push({ status: 200, body: { ...view(3), saved: true, warnings: [kept] } });
    await press(UPDATE_WORDS.refresh);
    answers.push({ status: 429, body: { error: "rate_limited" } });
    await press(UPDATE_WORDS.refresh);
    expect(notes()).toEqual([]);
    expect(host.textContent).toContain("3.1%");
  });
});
