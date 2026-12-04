import { describe, expect, it } from "vitest";
import { stageRole, type StageRole as RaiseRole } from "@/lib/raise/pipeline/presets";
import { isStageRole, STAGE_ROLE_LABEL, STAGE_ROLES, staysOpen, type StageRole } from "./stages";

describe("stage roles", () => {
  it("are the four the investor board reads, shown in the board's words", () => {
    expect([...STAGE_ROLES]).toEqual(["open", "active", "won", "passed"]);
    expect(STAGE_ROLE_LABEL).toEqual({ open: "Not started", active: "In play", won: "Won", passed: "Out" });
    expect(isStageRole("won")).toBe(true);
    expect(isStageRole("lost")).toBe(false);
  });

  it("are the raise kit's own type, so its board reads its roles from here", () => {
    const fromRaise: RaiseRole = "passed";
    const here: StageRole = fromRaise;
    expect(here).toBe("passed");
    expect(stageRole("money_in")).toBe("won");
    expect(stageRole(null)).toBe("active");
  });

  it("count only stages still in play as somewhere a card can sit too long", () => {
    expect(STAGE_ROLES.filter(staysOpen)).toEqual(["open", "active"]);
  });
});
