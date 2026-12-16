import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The cap table stays with the team on purpose: decks, investor updates and Ask the room refuse
// valuation, terms and ownership, and nothing an investor opens may show a cap table figure, even
// with a cap table connected. The cap table is read live and never kept, so the only ways in would
// be code that reads it. This checks that only the team's own screens and application answers do.

const ROOT = join(__dirname, "..", "..", "..", "..");

/** Every .ts and .tsx file under a folder, tests left out. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...filesUnder(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** Code that touches the cap table at all: its module, the use by name, or the Room tab's call for it. */
const TOUCHES = /@\/lib\/raise\/capTable|from "\.\.?\/capTable|equity\.cap_table|ROOM_CAP_TABLE_API/;
/** Code that reads it: the read, its figures, or the Room tab's call for its lines. Switches and words only are not reads. */
const READS = /readCapTable|capTableFigureLines|applicationCapFigures|roomCapTableRead|ROOM_CAP_TABLE_API/;
/** Where the Room tab's call is named: the room's list of admin paths, a plain string. */
const PATHS = "src/lib/raise/room/paths.ts";

/** Decks, investor updates, Ask the room, the investor's room page and everything that reads the kept room. */
const KEPT_AWAY = [
  "src/lib/raise/docs",
  "src/lib/raise/updates",
  "src/lib/raise/room",
  "src/lib/raise/said",
  "src/lib/raise/pipeline",
  "src/lib/raise/shortlist",
  "src/app/room",
  "src/components/admin/raise-updates",
  "src/components/admin/raise-deck",
];

/** The only files outside the cap table's own folder that read it: the team's Room tab and application answers. */
const READERS = [
  "src/app/api/admin/raise/room/cap-table/route.ts",
  "src/components/admin/raise-room/RoomView.tsx",
  "src/lib/raise/applications/api.ts",
  "src/lib/canvas/kinds/raiseApplication.ts",
];

describe("where the cap table may go", () => {
  it("is never read by a deck, an update, Ask the room or anything an investor opens", () => {
    for (const dir of KEPT_AWAY) {
      let seen = 0;
      for (const f of filesUnder(dir)) {
        seen += 1;
        if (f === PATHS) continue;
        expect(TOUCHES.test(readFileSync(join(ROOT, f), "utf8")), f).toBe(false);
      }
      expect(seen, dir).toBeGreaterThan(0);
    }
  });

  it("is read only by the team's Room tab and application answers", () => {
    const readers = filesUnder("src")
      .filter((f) => !f.startsWith("src/lib/raise/capTable/") && f !== PATHS)
      .filter((f) => READS.test(readFileSync(join(ROOT, f), "utf8")))
      .sort();
    expect(readers).toEqual([...READERS].sort());
  });
});
