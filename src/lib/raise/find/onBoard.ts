/**
 * The firms no one on the board stands for. Someone there can name a firm in their Firm field and not
 * be linked to it in Companies (a list pasted before the firm was added), so that firm isn't asked for
 * again. Pure and client safe: the board already holds its cards, and Vizzy's tool compares the same way.
 */
export function withNobody<T extends { name: string }>(firms: readonly T[], onBoard: ReadonlyArray<string | null | undefined>): T[] {
  const key = (name: string) => name.trim().toLowerCase();
  const named = new Set(onBoard.flatMap((firm) => (firm ? [key(firm)] : [])));
  return firms.filter((f) => !named.has(key(f.name)));
}
