import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChatMode } from "@/components/admin/chat/chatModes";
import type { TenantContext } from "@/lib/tenant/types";
import { contextEnvelope } from "./agentRuntime";

// Vizzy's test set builds the chat envelope itself (agents/evals/yg_eval/envelope.py), so a case
// runs Vizzy on the message the app would send. Both builders are held to one golden file: this
// test builds each example with the app's own contextEnvelope, and
// agents/evals/tests/test_envelope_golden.py builds the same with the runner's. A change to the
// envelope changes the golden file in the same pull request, which moves the scorecard's
// inputs.envelope hash.

interface Example {
  name: string;
  ctx: { tenantId: string; userId?: string; region: TenantContext["region"] };
  traceId: string;
  mode: ChatMode | null;
  extras: Parameters<typeof contextEnvelope>[3] | null;
  envelope: string;
}

const golden = JSON.parse(
  readFileSync(join(process.cwd(), "agents", "evals", "vizzy", "envelope.golden.json"), "utf8"),
) as { s: number; examples: Example[] };

describe("the chat envelope matches the test set's golden file", () => {
  it("has examples", () => {
    expect(golden.s).toBe(1);
    expect(golden.examples.length).toBeGreaterThanOrEqual(5);
  });

  for (const ex of golden.examples) {
    it(ex.name, () => {
      const ctx: TenantContext = { ...ex.ctx, source: "idtoken" };
      expect(contextEnvelope(ctx, ex.traceId, ex.mode ?? undefined, ex.extras ?? undefined)).toBe(ex.envelope);
    });
  }
});
