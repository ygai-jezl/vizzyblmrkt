"use client";

import { SKILLS_USED_COPY, SKILLS_USED_LINE, UsedSkill } from "@/components/admin/chat/SkillsUsed";
import { withNotForPiece, type PieceSkills } from "@/lib/types/brandSkill";
import { DRAFT_SKILLS_COPY, withoutFiles } from "./draftSkillsWords";

/**
 * Under a piece's copy: the skills its writer followed, what it did without, and "Not for this",
 * which keeps a skill off the piece from its next Regenerate on (BRAND_SKILLS_WRITERS_ENABLED).
 * Nothing at all when no skill fitted.
 */

export function DraftSkills({ skills, piece, onNoted }: { skills: PieceSkills | null | undefined; piece: { workspaceId: string; planId: string; nodeId: string }; onNoted: (skills: PieceSkills) => void }) {
  if (!skills || (!skills.used.length && !skills.unread)) return null;
  return (
    <div className={`mt-2 ${SKILLS_USED_LINE}`}>
      {skills.unread ? <p>{DRAFT_SKILLS_COPY.unread}</p> : <span>{SKILLS_USED_COPY.used}</span>}
      {skills.used.map((s) => (
        <UsedSkill
          key={`${piece.nodeId}:${s.useId ?? s.skillId}`}
          skill={s}
          tell={{ use: s.useId, piece }}
          noted={DRAFT_SKILLS_COPY.noted}
          already={skills.not.includes(s.skillId)}
          after={withoutFiles(skills.files, s.skillId)}
          onNoted={() => onNoted(withNotForPiece(skills, s.skillId))}
        />
      ))}
      {skills.leftOut ? <p className="basis-full">{DRAFT_SKILLS_COPY.leftOut(skills.leftOut.name)}</p> : null}
    </div>
  );
}
