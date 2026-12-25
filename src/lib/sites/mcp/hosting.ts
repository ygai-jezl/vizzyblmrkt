import { z } from "zod";
import { workKeyAppLabel } from "@/lib/work/keys/types";
import { cannotSave, draftAnswer, draftNow, getBuiltPage, passForDraft } from "../built/drafts";
import { CHECKS_OLD_WORDS, HOSTING_TOOL_WORDS as W, LIMITS_LINE, SAVED_WORDS, UPLOAD_WORDS } from "../built/words";
import { isSitesMoreEditorsEnabled } from "../flags";
import { ideaOf } from "./reads";
import { sitesDone, sitesRefuse, sitesTool, type SitesCall, type SitesTool } from "./tools";
import { SITES_READ_WORDS } from "./words";

/**
 * The hosting tools (Work task 28, SITES_HOSTING_ENABLED): save_page_draft, which gives a one time
 * pass to send the built folder to YouGrow with, and check_page, which reads what the checks found.
 * Offered only for a brand this copy lets host (tools.ts, `needs: "hosting"`). Neither publishes:
 * an admin does that in YouGrow. The files never pass through the tools, whose calls are kept small:
 * the editor sends them itself, to PUT /api/sites/draft.
 */

const IdeaId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "an idea's id, from list_ideas");
const own = (call: SitesCall) => ({ ...call.deps, db: call.deps.regionDb?.(call.ctx.region) });

/** Where an editor sends the zip. */
export const DRAFT_PATH = "/api/sites/draft";

/** One line for a Mac, Linux or Git Bash terminal: zip the folder and send it, asking again when YouGrow is busy. */
export function sendCommand(origin: string, pass: string): string {
  return `zip -qr - dist | curl -sS --retry 3 -X PUT -H "Authorization: Bearer ${pass}" -H "Content-Type: application/zip" --data-binary @- "${origin}${DRAFT_PATH}"`;
}

const savePageDraft = sitesTool({
  name: "save_page_draft",
  title: "Save the page to YouGrow",
  description:
    "Save the page you built as the idea's draft in YouGrow, which can host it. Gives a one time pass and the line that sends the built folder as a zip; the answer to that says what the checks found. It never publishes: an admin does that in YouGrow.",
  kind: "write",
  needs: "hosting",
  input: z.object({ idea: IdeaId.describe("The idea's id, from list_ideas.") }).strict(),
  run: async (call, args) => {
    const c = await ideaOf(call, args.idea);
    if (!c) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
    const deps = own(call);
    const why = cannotSave(call.ctx, deps);
    if (why === "no_storage") return sitesRefuse(503, "no_storage", UPLOAD_WORDS.noStorage);
    const made = why ?? (await passForDraft(call.ctx, c, call.key, deps));
    if (made === "no_pass") return sitesRefuse(503, "no_pass", UPLOAD_WORDS.noPass);
    if (made === "idea_missing") return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
    return sitesDone({
      idea: c.id,
      name: c.waitlistName,
      send: { method: "PUT", address: `${call.origin}${DRAFT_PATH}`, headers: { Authorization: `Bearer ${made.pass}`, "Content-Type": "application/zip" } },
      command: sendCommand(call.origin, made.pass),
      folder: SAVED_WORDS.folder,
      how: SAVED_WORDS.send,
      build: W.build,
      limits: LIMITS_LINE,
      passStopsAt: made.expiresAt,
      ...(made.replaces ? { replaces: SAVED_WORDS.replaces } : {}),
    });
  },
});

const checkPageTool = sitesTool({
  name: "check_page",
  title: "Read the page's checks",
  description:
    "What YouGrow's checks find in the draft saved with save_page_draft: what stops it going live, advice, and what YouGrow can't check. They run on the saved files, so save the page again after you change it.",
  kind: "read",
  needs: "hosting",
  input: z.object({ idea: IdeaId.describe("The idea's id, from list_ideas.") }).strict(),
  run: async (call, args) => {
    const c = await ideaOf(call, args.idea);
    if (!c) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
    const deps = own(call);
    const { draft, old } = await draftNow(call.ctx, call.brand, await getBuiltPage(call.ctx, c.id, deps), call.origin, deps);
    if (!draft) return sitesDone({ idea: c.id, name: c.waitlistName, saved: false, says: W.noDraft });
    return sitesDone({
      idea: c.id,
      name: c.waitlistName,
      saved: true,
      savedAt: draft.savedAt,
      ...(draft.savedWith ? { savedWith: workKeyAppLabel(draft.savedWith, isSitesMoreEditorsEnabled()) } : {}),
      ...draftAnswer(draft),
      ...(old ? { old: CHECKS_OLD_WORDS[old] } : {}),
      next: draft.checks.some((x) => x.result === "stops") ? SAVED_WORDS.fixStops : SAVED_WORDS.lookItOver,
    });
  },
});

/** The hosting tools, in the order tools/list gives them. */
export const HOSTING_TOOLS: readonly SitesTool[] = [savePageDraft, checkPageTool];
