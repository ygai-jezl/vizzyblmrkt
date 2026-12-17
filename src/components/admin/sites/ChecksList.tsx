import { blockToFix } from "@/components/sites/editor/askFlow";
import type { Block, PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_PAGE_WORDS } from "@/lib/sites/words";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import type { PageCheck } from "@/lib/types/sitePage";
import { Badge, Button, Section } from "../connect/ui";

/**
 * A finding's row: what it says, and whether it stops Publish. House words advice on a block Vizzy
 * can reword has Fix with Vizzy (VIZZY_SITES_ENABLED), which asks as Ask Vizzy about this block does.
 */
export function CheckRow({ check, fix, fixing = false }: { check: PageCheck; fix?: () => void; fixing?: boolean }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <Badge tone={check.stops ? "red" : "amber"}>{check.stops ? SITE_PAGE_WORDS.stops : SITE_PAGE_WORDS.advice}</Badge>
      <span className="min-w-0 flex-1">{check.message}</span>
      {fix ? (
        <Button onClick={fix} disabled={fixing} className="shrink-0">
          {fixing ? EDITOR_WORDS.asking : EDITOR_WORDS.fix}
        </Button>
      ) : null}
    </li>
  );
}

/**
 * The draft's checks: what stops Publish and what is advice. Where Vizzy can change the page
 * (`canFix`), a finding on a block it can reword has Fix with Vizzy; `fixing` holds the blocks an
 * ask is on its way for, each on its own.
 */
export function ChecksList({
  checks,
  draft,
  canFix,
  fixing,
  onFix,
}: {
  checks: PageCheck[];
  draft: PageDraft;
  canFix: boolean;
  fixing: ReadonlySet<string>;
  onFix: (check: PageCheck, block: Block) => void;
}) {
  return (
    <Section title={SITE_PAGE_WORDS.checks}>
      {checks.length === 0 ? (
        <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.checksNone}</p>
      ) : (
        <ul className="space-y-2">
          {checks.map((c, i) => {
            const block = canFix ? blockToFix(c, draft) : null;
            return <CheckRow key={`${c.code}-${i}`} check={c} fix={block ? () => onFix(c, block) : undefined} fixing={block !== null && fixing.has(block.id)} />;
          })}
        </ul>
      )}
    </Section>
  );
}
