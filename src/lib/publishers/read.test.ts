import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { publisherArticleId } from "@/lib/types/publisher";
import { publisherDetail, publisherReadsMonth, publisherSummaries } from "./read";
import { articlesMonthOf } from "./view";

/** The screens' reads of publisher articles (PUBLISHER_ARTICLES_ENABLED): this month's per publisher, and What they wrote. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOW = Date.parse("2026-12-02T12:00:00Z");
const PUB = "pub_aaaaaaaaaaaa";
const OTHER = "pub_bbbbbbbbbbbb";

let db: FakeFirestore;
const deps = (extra: Record<string, unknown> = {}) => ({ db, nowMs: NOW, now: () => new Date(NOW), loadTenant: async () => ({ id: "ten_A" }) as Tenant, competitorNames: async () => ["Heel Clinic", "Knee Co"], ...extra });

function seedArticle(publisherId: string, hash: string, extra: Record<string, unknown>) {
  db.seed("publisher_articles", publisherArticleId(publisherId, hash), { tenantId: "ten_A", publisherId, hash, status: "read", readMonth: "2026-12", day: "2026-12-01", mentions: { you: [], others: [], products: [] }, ...extra });
}

beforeEach(() => {
  db = new FakeFirestore();
  for (const [id, name] of [
    [PUB, "The Health Desk"],
    [OTHER, "Stride Notes"],
  ] as const) {
    db.seed("publishers", id, { tenantId: "ten_A", name, address: "https://www.health-desk.example/", site: "health-desk.example", status: "watching", createdAt: id === PUB ? "2026-11-01T00:00:00Z" : "2026-11-02T00:00:00Z" });
  }
  seedArticle(PUB, "0000000000000001", {
    title: "Running after 50",
    url: "https://www.health-desk.example/running/knees",
    question: "Is running bad for my knees after 50?",
    points: ["Start slowly on soft ground"],
    stats: [
      { figure: "1 in 3", about: "runners over 50 with knee pain", quote: "q", theirOwn: true, source: null },
      { figure: "6 weeks", about: "back to running", quote: "q", theirOwn: false, source: { url: "https://uni-study.example.org/r", domain: "uni-study.example.org" } },
      { figure: "40%", about: "rest more", quote: "q", theirOwn: false, source: null },
    ],
    mentions: { you: ["Acme Physio"], others: ["Heel Clinic", "Some Gym"], products: [] },
    readAt: "2026-12-02T09:00:00Z",
  });
  seedArticle(PUB, "0000000000000002", { title: "Hill sprints", day: "2026-11-30", mentions: { you: [], others: ["heel clinic", "Knee Co"], products: [] } });
  seedArticle(PUB, "0000000000000003", { title: "Last month", readMonth: "2026-11", day: "2026-11-10" });
  seedArticle(PUB, "0000000000000004", { title: "A listing", status: "skipped", problem: "listing" });
  seedArticle(OTHER, "0000000000000005", { title: "Stride", mentions: { you: ["Acme Physio"], others: [], products: [] } });
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("publisher reads on the screens", () => {
  it("off, reads no article and shows none, exactly as before", async () => {
    const list = await publisherSummaries(A, deps());
    expect(list.map((p) => "articles" in p)).toEqual([false, false]);
    expect((await publisherDetail(A, PUB, deps()))).not.toHaveProperty("wrote");
    expect(db.collectionCalls("publisher_articles")).toBe(0);
  });

  it("on, counts each publisher's articles read this month, how many name you and the watched competitors they name most", async () => {
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    const [desk, stride] = await publisherSummaries(A, deps());
    expect(desk!.articles).toEqual({ read: 2, namesYou: 1, competitors: [{ name: "Heel Clinic", times: 2 }, { name: "Knee Co", times: 1 }] });
    expect(stride!.articles).toEqual({ read: 1, namesYou: 1, competitors: [] });
    // The reads this month count every model call (a listing page asked about too) against the cap.
    expect(await publisherReadsMonth(A, deps())).toEqual({ used: 4, limit: 80 });
    // A brand that may not use them reads none.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publisher_articles");
    expect((await publisherSummaries(A, deps())).map((p) => "articles" in p)).toEqual([false, false]);
  });

  it("on, a publisher's page shows What they wrote, newest first, with where each figure comes from", async () => {
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    const d = (await publisherDetail(A, PUB, deps()))!;
    expect(d.wrote!.map((a) => a.title)).toEqual(["Running after 50", "Hill sprints", "Last month"]);
    expect(d.wrote![0]).toEqual({
      id: publisherArticleId(PUB, "0000000000000001"),
      title: "Running after 50",
      url: "https://www.health-desk.example/running/knees",
      day: "2026-12-01",
      question: "Is running bad for my knees after 50?",
      points: ["Start slowly on soft ground"],
      figures: [
        { figure: "1 in 3", about: "runners over 50 with knee pain", from: "their own research" },
        { figure: "6 weeks", about: "back to running", from: "from uni-study.example.org" },
        { figure: "40%", about: "rest more", from: "no source named" },
      ],
      namesYou: true,
      names: ["Heel Clinic", "Some Gym"],
    });
    expect(d.articles).toEqual({ read: 2, namesYou: 1, competitors: [{ name: "Heel Clinic", times: 2 }, { name: "Knee Co", times: 1 }] });
  });

  it("counts a competitor once per article, whatever its case, and only watched ones", () => {
    const m = articlesMonthOf([{ publisherId: PUB, mentions: { you: [], others: ["Heel Clinic", "HEEL CLINIC", "Some Gym"] } }], ["Heel Clinic"]);
    expect(m[PUB]).toEqual({ read: 1, namesYou: 0, competitors: [{ name: "Heel Clinic", times: 1 }] });
  });
});
