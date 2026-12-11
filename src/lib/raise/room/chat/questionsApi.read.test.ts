import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// Vizzy's read of room questions when the store can't answer (an index still building): a clean 503
// Vizzy relays, never a 500 (review round 2, nit 8). Made-up brand.
vi.mock("./questions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./questions")>()),
  readPersonQuestions: async () => {
    throw new Error("FAILED_PRECONDITION: The query requires an index");
  },
  readRecentQuestions: async () => {
    throw new Error("FAILED_PRECONDITION: The query requires an index");
  },
}));

const { roomQuestionsAgentRead } = await import("./questionsApi");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "agent", userId: "usr_admin", role: "admin" };
const deps = () => ({ db: new FakeFirestore(), granted: async () => true, chatGranted: async () => true, loadTenant: async () => null });

describe("Vizzy's read of room questions", () => {
  it("answers 503 unreadable when the questions can't be read, for one person or the brand", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await roomQuestionsAgentRead(ACME, { personId: `ct_${"a".repeat(40)}` }, deps())).toEqual({ status: 503, body: { error: "unreadable" } });
    expect(await roomQuestionsAgentRead(ACME, {}, deps())).toEqual({ status: 503, body: { error: "unreadable" } });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
