/**
 * The words of the firm on a person's page (PERSON_FIRM_PANEL_ENABLED). Client safe. House style:
 * src/lib/content/writingRules.ts.
 */
export const FIRM_WORDS = {
  /** The card's title: the firm's name, else its web address. */
  title: (name: string) => `Firm · ${name}`,
  also: "Also at this firm:",
  /** After the names: the others not named. */
  andMore: (n: number) => `and ${n} more`,
  /** No one else there has a name on their record: only how many. */
  onlyCount: (n: number) => `${n} other ${n === 1 ? "person" : "people"} at this firm`,
  open: "Open the firm",
  /** In Companies, a person with no name, address or profile on their record. */
  unnamed: "Open their page",
} as const;

/** Every string above, filled in, for the house style test. */
export const ALL_FIRM_STRINGS: string[] = [FIRM_WORDS.title("Meadow Seed Fund"), FIRM_WORDS.also, FIRM_WORDS.andMore(3), FIRM_WORDS.onlyCount(1), FIRM_WORDS.onlyCount(2), FIRM_WORDS.open, FIRM_WORDS.unnamed];
