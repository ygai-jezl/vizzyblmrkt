// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandMapSituationSchema } from "@/lib/types/brandMapRecords";

// Brand map › Buying situations in the browser: what each says backs it (Work task 81). A brand with no
// website has pages it made here, which are never called its site. Made up situations.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/admin/brand-kit/map", useSearchParams: () => new URLSearchParams() }));
const { BrandMapSituations } = await import("./BrandMapSituations");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const situation = (id: string, text: string, backedBy: unknown[]) =>
  BrandMapSituationSchema.parse({ id, tenantId: "ten_A", status: "proposed", from: "research", createdAt: "t", updatedAt: "t", text, textKey: id, w: "when", side: "business", backed: backedBy.length > 0, backedBy });
const FRIDAY = situation("sit_friday", "It's Friday and nobody feels like cooking", [
  { kind: "page", label: "Fern Lane Suppers" },
  { kind: "page", label: "Our suppers", url: "https://fernlane.example/suppers" },
  { kind: "knowledge", label: "The cook's notes" },
]);
const NEW_HERE = situation("sit_newhere", "I've just moved here and know nobody", []);

let root: Root | null = null;
const text = () => document.body.textContent ?? "";
const click = (words: string) => act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(words))!.click());
async function open(readsPagesHere?: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const one = [FRIDAY, NEW_HERE].find((s) => url.endsWith(`/situations/${s.id}`));
      const body = one ? { situation: one, questions: [] } : url.endsWith("/runs") ? { run: { id: "run_1" } } : url.endsWith("/find") ? { found: [NEW_HERE] } : init?.method ? {} : { situations: [FRIDAY, NEW_HERE] };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(BrandMapSituations, { canEdit: true, canFind: true, brandName: "Fern Lane Suppers", programmes: null, readsPagesHere })));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("what backs a buying situation", () => {
  it("calls a page made here your page, and one with an address your site", async () => {
    await open(true);
    await click(FRIDAY.text);
    const backed = [...document.querySelectorAll('[aria-label="Backed by your material"] li')].map((li) => li.textContent);
    expect(backed).toEqual(["Fern Lane Suppers · your page", "Our suppers · your site", "The cook's notes · your knowledge"]);
  });

  it.each([
    [true, "your pages"],
    [undefined, "your site"],
  ])("says what research reads, and what nothing backs one in (no website: %s)", async (readsPagesHere, yours) => {
    const other = yours === "your site" ? "your pages" : "your site";
    await open(readsPagesHere);
    await click(NEW_HERE.text);
    expect(text()).toContain(`Not backed by ${yours} or knowledge. Research found people in it`);
    await click("Find buying situations");
    expect(text()).toContain(`Research also reads ${yours}, your knowledge and your articles`);
    await click("Find them");
    expect(text()).toContain("Ticked ones go on your map.");
    expect(text().split(`Not backed by ${yours} or knowledge`)).toHaveLength(3);
    expect(text()).not.toContain(other);
  });
});
