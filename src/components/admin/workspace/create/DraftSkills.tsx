"use client";

import { SKILLS_USED_COPY, SKILLS_USED_LINE, UsedSkill } from "@/components/admin/chat/SkillsUsed";
import { withNotForPiece, type JourneySkills, type PieceSkills } from "@/lib/types/brandSkill";
import { DRAFT_SKILLS_COPY, inJourney, withoutFiles } from "./draftSkillsWords";

/**
 * Under a draft: the skills its writer followed, what it did without, and "Not for this", which keeps
 * a skill off the next one (BRAND_SKILLS_WRITERS_ENABLED). Nothing at all when no skill fitted.
 */

/**
 * For a piece in a content workflow: "Not for this" is kept on the piece, from its next Regenerate on.
 * A post's carousel has a line of its own (`part`), and `said` is how to have that written again.
 */
export function DraftSkills<S extends PieceSkills>({ skills, piece, said = { noted: DRAFT_SKILLS_COPY.noted(), unread: DRAFT_SKILLS_COPY.unread() }, onNoted }: { skills: S | null | undefined; piece: { workspaceId: string; planId: string; nodeId: string; part?: "carousel" }; said?: { noted: string; unread: string }; onNoted: (skills: S) => void }) {
  if (!skills || (!skills.used.length && !skills.unread)) return null;
  return (
    <div className={`mt-2 ${SKILLS_USED_LINE}`}>
      {skills.unread ? <p>{said.unread}</p> : <span>{SKILLS_USED_COPY.used}</span>}
      {skills.used.map((s) => (
        <UsedSkill
          key={`${piece.nodeId}:${piece.part ?? ""}:${s.useId ?? s.skillId}`}
          skill={s}
          tell={{ use: s.useId, piece }}
          noted={said.noted}
          already={skills.not.includes(s.skillId)}
          after={withoutFiles(skills.files, s.skillId)}
          onNoted={() => onNoted({ ...skills, ...withNotForPiece(skills, s.skillId) })}
        />
      ))}
      {skills.leftOut ? <p className="basis-full">{DRAFT_SKILLS_COPY.leftOut(skills.leftOut.name)}</p> : null}
    </div>
  );
}

/**
 * For a draft no workflow holds: an email, a journey or an intro. "Not for this" is told to `onNot`,
 * and the screen sends it with the next draft it asks for (`not`). `press` is that button's name.
 */
export function ScreenDraftSkills({ skills, not, press, onNot }: { skills: PieceSkills | JourneySkills | null | undefined; not: readonly string[]; press: string; onNot: (skillId: string) => void }) {
  if (!skills) return null;
  const journey = "of" in skills ? skills : null;
  // The draft written with these failed a check: the words above are plain ones, and the screen says so.
  const stopped = "stopped" in skills ? (skills.stopped ?? []) : [];
  if (!skills.used.length && !skills.unread && !stopped.length && !journey?.unreadIn) return null;
  return (
    <div className={SKILLS_USED_LINE}>
      {skills.unread ? <p>{DRAFT_SKILLS_COPY.unread(press)}</p> : skills.used.length ? <span>{SKILLS_USED_COPY.used}</span> : null}
      {skills.used.map((s) => (
        <UsedSkill
          key={s.useId ?? s.skillId}
          skill={s}
          tell={s.useId ? { use: s.useId } : "here"}
          noted={DRAFT_SKILLS_COPY.noted(press)}
          already={not.includes(s.skillId)}
          after={journey && "emails" in s ? inJourney(journey, s) : withoutFiles(skills.files, s.skillId)}
          onNoted={() => onNot(s.skillId)}
        />
      ))}
      {stopped.length ? <span>{DRAFT_SKILLS_COPY.tried}</span> : null}
      {stopped.map((s) => (
        <UsedSkill key={s.skillId} skill={{ ...s, useId: null }} tell="here" noted={DRAFT_SKILLS_COPY.noted(press)} already={not.includes(s.skillId)} onNoted={() => onNot(s.skillId)} />
      ))}
      {skills.leftOut ? <p className="basis-full">{DRAFT_SKILLS_COPY.leftOut(skills.leftOut.name)}</p> : null}
      {journey?.unreadIn ? <p className="basis-full">{DRAFT_SKILLS_COPY.unreadIn(journey.unreadIn, journey.of)}</p> : null}
    </div>
  );
}
